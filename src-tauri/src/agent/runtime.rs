use crate::agent::model::ModelProfile;
use crate::agent::store::{AgentBrainStore, AgentMessageRecord, AgentSessionRecord};
use crate::agent::sub_agent::SubAgentMemory;
use crate::agent::types::{ApprovalDecision, RunCancel};
use crate::core::{AiModelItem, AppSettings};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tokio::sync::{oneshot, Mutex as TokioMutex, Semaphore};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatusInfo {
    pub enabled: bool,
    pub orchestration_mode: String,
    pub active_model_id: String,
    pub active_model_name: String,
    pub active_model: String,
    pub sub_agent_model_id: String,
    pub has_api_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDetail {
    pub session: AgentSessionRecord,
    pub messages: Vec<AgentMessageRecord>,
}

pub(crate) struct PendingApproval {
    pub(crate) conversation_id: String,
    pub(crate) run_id: String,
    pub(crate) agent_id: String,
    pub(crate) tx: oneshot::Sender<ApprovalDecision>,
}

pub(crate) struct PendingAsk {
    pub(crate) conversation_id: String,
    pub(crate) run_id: String,
    pub(crate) tx: oneshot::Sender<Value>,
}

pub struct AgentRuntime {
    pub(crate) settings: RwLock<AppSettings>,
    pub(crate) store: RwLock<Result<Arc<AgentBrainStore>, String>>,
    pub(crate) enabled_agents: RwLock<HashSet<String>>,
    pub(crate) running_convs: Mutex<HashMap<String, (String, Arc<RunCancel>)>>,
    pub(crate) running_agent_cancels: Mutex<HashMap<String, Vec<(u64, Arc<RunCancel>)>>>,
    pub(crate) awaiting_approval_counts: Mutex<HashMap<String, usize>>,
    pub(crate) pending_approvals: Mutex<HashMap<String, PendingApproval>>,
    pub(crate) pending_asks: Mutex<HashMap<String, PendingAsk>>,
    pub(crate) always_allow: RwLock<HashSet<(String, String, String)>>,
    pub(crate) subagent_memories: TokioMutex<HashMap<(String, String), SubAgentMemory>>,
    pub(crate) probed_os: RwLock<HashMap<String, String>>,
    pub(crate) dispatch_sem: Mutex<(usize, Arc<Semaphore>)>,
    pub(crate) next_token: AtomicU64,
}

impl AgentRuntime {
    pub fn new(initial_settings: AppSettings) -> Self {
        let store_res = match AgentBrainStore::open_default() {
            Ok(store) => Ok(Arc::new(store)),
            Err(err) => {
                crate::core::storage::log_error(format!(
                    "[Agent] 初始化 Agent SQLite 存储失败（已降级运行）: {}",
                    err
                ));
                Err(err)
            }
        };
        let max_par = initial_settings.ai_max_parallel.clamp(1, 16) as usize;
        Self {
            settings: RwLock::new(initial_settings),
            store: RwLock::new(store_res),
            enabled_agents: RwLock::new(HashSet::new()),
            running_convs: Mutex::new(HashMap::new()),
            running_agent_cancels: Mutex::new(HashMap::new()),
            awaiting_approval_counts: Mutex::new(HashMap::new()),
            pending_approvals: Mutex::new(HashMap::new()),
            pending_asks: Mutex::new(HashMap::new()),
            always_allow: RwLock::new(HashSet::new()),
            subagent_memories: TokioMutex::new(HashMap::new()),
            probed_os: RwLock::new(HashMap::new()),
            dispatch_sem: Mutex::new((max_par, Arc::new(Semaphore::new(max_par)))),
            next_token: AtomicU64::new(1),
        }
    }

    pub fn require_store(&self) -> Result<Arc<AgentBrainStore>, String> {
        if let Ok(guard) = self.store.read() {
            if let Ok(ref s) = *guard {
                return Ok(s.clone());
            }
        }
        let mut guard = self
            .store
            .write()
            .map_err(|_| "Agent 数据库状态锁异常".to_string())?;
        if let Ok(ref s) = *guard {
            return Ok(s.clone());
        }
        match AgentBrainStore::open_default() {
            Ok(store) => {
                let arc = Arc::new(store);
                *guard = Ok(arc.clone());
                crate::core::storage::log_info("[Agent] Agent SQLite 存储重连成功");
                Ok(arc)
            }
            Err(err) => {
                let msg = format!("Agent 本地数据库不可用: {}", err);
                *guard = Err(err);
                Err(msg)
            }
        }
    }

    pub fn store_init_error(&self) -> Option<String> {
        self.store
            .read()
            .ok()
            .and_then(|g| g.as_ref().err().cloned())
    }

    pub fn update_settings(&self, new_settings: AppSettings) {
        let is_enabled = new_settings.ai_enabled;
        let max_par = new_settings.ai_max_parallel.clamp(1, 16) as usize;
        if let Ok(mut guard) = self.settings.write() {
            *guard = new_settings;
        }
        if let Ok(mut sem_guard) = self.dispatch_sem.lock() {
            if sem_guard.0 != max_par {
                *sem_guard = (max_par, Arc::new(Semaphore::new(max_par)));
            }
        }
        if !is_enabled {
            self.stop_all();
        }
    }

    pub fn get_settings(&self) -> AppSettings {
        self.settings
            .read()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn dispatch_semaphore(&self) -> Arc<Semaphore> {
        self.dispatch_sem
            .lock()
            .map(|g| g.1.clone())
            .unwrap_or_else(|_| Arc::new(Semaphore::new(4)))
    }

    pub fn status(&self) -> AgentStatusInfo {
        let cfg = self.get_settings();
        let active_item = cfg
            .ai_models
            .iter()
            .find(|m| m.id == cfg.active_model_id)
            .or_else(|| cfg.ai_models.first());

        let (model_id, model_name, model_ident, api_key) = match active_item {
            Some(item) => (
                item.id.clone(),
                item.name.clone(),
                item.model.clone(),
                if item.api_key.trim().is_empty() {
                    cfg.ai_api_key.clone()
                } else {
                    item.api_key.clone()
                },
            ),
            None => (
                cfg.active_model_id.clone(),
                cfg.ai_model.clone(),
                cfg.ai_model.clone(),
                cfg.ai_api_key.clone(),
            ),
        };

        AgentStatusInfo {
            enabled: cfg.ai_enabled,
            orchestration_mode: "MultiLayer".to_string(),
            active_model_id: model_id,
            active_model_name: model_name,
            active_model: model_ident,
            sub_agent_model_id: cfg.ai_sub_agent_model_id,
            has_api_key: !api_key.trim().is_empty(),
        }
    }

    fn build_profile(cfg: &AppSettings, item_opt: Option<&AiModelItem>) -> ModelProfile {
        if let Some(item) = item_opt {
            ModelProfile {
                id: item.id.clone(),
                name: item.name.clone(),
                base_url: if item.base_url.trim().is_empty() {
                    cfg.ai_base_url.clone()
                } else {
                    item.base_url.clone()
                },
                api_key: if item.api_key.trim().is_empty() {
                    cfg.ai_api_key.clone()
                } else {
                    item.api_key.clone()
                },
                model: if item.model.trim().is_empty() {
                    cfg.ai_model.clone()
                } else {
                    item.model.clone()
                },
                temperature: if item.temperature.is_finite() && item.temperature >= 0.0 {
                    item.temperature
                } else {
                    cfg.ai_temperature
                },
                context_tokens: if item.context_tokens > 0 {
                    item.context_tokens
                } else {
                    cfg.ai_model_context_tokens
                },
                enable_multimodal: item.enable_multimodal || cfg.ai_enable_multimodal,
                enable_thinking: cfg.ai_enable_thinking,
                reasoning_effort: cfg.ai_reasoning_effort.clone(),
            }
        } else {
            ModelProfile {
                id: "default".to_string(),
                name: cfg.ai_model.clone(),
                base_url: cfg.ai_base_url.clone(),
                api_key: cfg.ai_api_key.clone(),
                model: cfg.ai_model.clone(),
                temperature: cfg.ai_temperature,
                context_tokens: cfg.ai_model_context_tokens,
                enable_multimodal: cfg.ai_enable_multimodal,
                enable_thinking: cfg.ai_enable_thinking,
                reasoning_effort: cfg.ai_reasoning_effort.clone(),
            }
        }
    }

    pub fn resolve_model_by_id(
        &self,
        model_id: Option<&str>,
    ) -> Result<(ModelProfile, String), String> {
        let cfg = self.get_settings();
        if !cfg.ai_enabled {
            return Err("AI 智能体全局开关未开启，请先在「设置 -> AI 智能体」中启用".to_string());
        }

        let target_id = model_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&cfg.active_model_id);

        let item_opt = cfg
            .ai_models
            .iter()
            .find(|m| m.id == target_id)
            .or_else(|| cfg.ai_models.iter().find(|m| m.id == cfg.active_model_id))
            .or_else(|| cfg.ai_models.first());

        let profile = Self::build_profile(&cfg, item_opt);
        if profile.base_url.trim().is_empty() {
            return Err("未配置大模型 API 服务地址 (Base URL)".to_string());
        }
        if profile.model.trim().is_empty() {
            return Err("未配置大模型标识 (Model)".to_string());
        }
        Ok((profile, cfg.ai_system_prompt))
    }

    pub fn resolve_sub_agent_model(&self, main_profile: &ModelProfile) -> Result<ModelProfile, String> {
        let cfg = self.get_settings();
        let sub_id = cfg.ai_sub_agent_model_id.trim();
        if sub_id.is_empty() {
            return Ok(main_profile.clone());
        }
        if let Some(item) = cfg.ai_models.iter().find(|m| m.id == sub_id) {
            let p = Self::build_profile(&cfg, Some(item));
            if !p.base_url.trim().is_empty() && !p.model.trim().is_empty() {
                return Ok(p);
            }
        }
        Ok(main_profile.clone())
    }

    // ===================== Cancellation Management =====================

    pub fn register_conv_cancel(&self, conversation_id: &str) -> Arc<RunCancel> {
        self.register_conv_cancel_for_run(conversation_id, "")
    }

    pub fn register_conv_cancel_for_run(
        &self,
        conversation_id: &str,
        run_id: &str,
    ) -> Arc<RunCancel> {
        let cancel = Arc::new(RunCancel::new());
        if let Ok(mut guard) = self.running_convs.lock() {
            if let Some((_, prev)) =
                guard.insert(conversation_id.to_string(), (run_id.to_string(), cancel.clone()))
            {
                prev.cancel();
            }
        }
        cancel
    }

    pub fn try_register_conv_cancel_for_run(
        &self,
        conversation_id: &str,
        run_id: &str,
    ) -> Result<Arc<RunCancel>, String> {
        let cancel = Arc::new(RunCancel::new());
        let mut guard = self
            .running_convs
            .lock()
            .map_err(|_| "Agent 运行状态锁异常".to_string())?;
        if guard.contains_key(conversation_id) {
            return Err("该对话仍有正在执行的任务，请先停止当前任务后再发送新消息".to_string());
        }
        guard.insert(conversation_id.to_string(), (run_id.to_string(), cancel.clone()));
        Ok(cancel)
    }

    pub fn clear_conv_cancel(&self, conversation_id: &str, run_id: &str) {
        if let Ok(mut guard) = self.running_convs.lock() {
            let matches = guard
                .get(conversation_id)
                .map(|(rid, _)| rid == run_id)
                .unwrap_or(false);
            if matches {
                guard.remove(conversation_id);
            }
        }
    }

    pub fn stop_conversation(&self, conversation_id: &str) {
        if let Ok(mut guard) = self.running_convs.lock() {
            if let Some((_, cancel)) = guard.remove(conversation_id) {
                cancel.cancel();
            }
        }
        self.release_pending_for_conv(conversation_id);
    }

    pub fn stop_all(&self) {
        if let Ok(mut guard) = self.running_convs.lock() {
            for (_, (_, cancel)) in guard.drain() {
                cancel.cancel();
            }
        }
        if let Ok(mut guard) = self.pending_approvals.lock() {
            for (_, item) in guard.drain() {
                let _ = item.tx.send(ApprovalDecision::Deny);
            }
        }
        if let Ok(mut guard) = self.pending_asks.lock() {
            guard.clear();
        }
    }

    pub fn register_agent_cancel(&self, agent_id: &str, cancel: Arc<RunCancel>) -> u64 {
        let tok = self.next_token.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut guard) = self.running_agent_cancels.lock() {
            guard
                .entry(agent_id.to_string())
                .or_default()
                .push((tok, cancel));
        }
        tok
    }

    pub fn unregister_agent_cancel(&self, agent_id: &str, token: u64) {
        if let Ok(mut guard) = self.running_agent_cancels.lock() {
            if let Some(list) = guard.get_mut(agent_id) {
                list.retain(|(t, _)| *t != token);
                if list.is_empty() {
                    guard.remove(agent_id);
                }
            }
        }
    }

    pub(crate) fn cancel_agent_tasks(&self, agent_id: &str) {
        if let Ok(mut guard) = self.running_agent_cancels.lock() {
            if let Some(list) = guard.remove(agent_id) {
                for (_, cancel) in list {
                    cancel.cancel();
                }
            }
        }
        if let Ok(mut guard) = self.pending_approvals.lock() {
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, p)| p.agent_id == agent_id)
                .map(|(k, _)| k.clone())
                .collect();
            for k in keys {
                if let Some(item) = guard.remove(&k) {
                    let _ = item.tx.send(ApprovalDecision::Deny);
                }
            }
        }
    }
}
