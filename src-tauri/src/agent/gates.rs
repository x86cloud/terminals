use crate::agent::runtime::{AgentRuntime, PendingApproval, PendingAsk};
use crate::agent::sub_agent::SubAgentMemory;
use crate::agent::types::ApprovalDecision;
use serde_json::Value;
use tokio::sync::oneshot;

impl AgentRuntime {
    // ===================== Approval & AskUser Gates =====================

    pub fn is_always_allowed(
        &self,
        conversation_id: &str,
        session_id: &str,
        prefix: &str,
    ) -> bool {
        self.always_allow
            .read()
            .map(|g| {
                g.contains(&(
                    conversation_id.to_string(),
                    session_id.to_string(),
                    prefix.to_string(),
                ))
            })
            .unwrap_or(false)
    }

    pub fn add_always_allow(&self, conversation_id: &str, session_id: &str, prefix: &str) {
        if let Ok(mut guard) = self.always_allow.write() {
            guard.insert((
                conversation_id.to_string(),
                session_id.to_string(),
                prefix.to_string(),
            ));
        }
    }

    fn current_run_id_for_conv(&self, conversation_id: &str) -> String {
        self.running_convs
            .lock()
            .ok()
            .and_then(|g| g.get(conversation_id).map(|(rid, _)| rid.clone()))
            .unwrap_or_default()
    }

    pub fn register_pending_approval(
        &self,
        approval_id: &str,
        conversation_id: &str,
        agent_id: &str,
    ) -> oneshot::Receiver<ApprovalDecision> {
        let run_id = self.current_run_id_for_conv(conversation_id);
        self.register_pending_approval_for_run(approval_id, conversation_id, &run_id, agent_id)
    }

    pub fn register_pending_approval_for_run(
        &self,
        approval_id: &str,
        conversation_id: &str,
        run_id: &str,
        agent_id: &str,
    ) -> oneshot::Receiver<ApprovalDecision> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut guard) = self.pending_approvals.lock() {
            guard.insert(
                approval_id.to_string(),
                PendingApproval {
                    conversation_id: conversation_id.to_string(),
                    run_id: run_id.to_string(),
                    agent_id: agent_id.to_string(),
                    tx,
                },
            );
        }
        rx
    }

    pub fn remove_pending_approval(&self, approval_id: &str) {
        if let Ok(mut guard) = self.pending_approvals.lock() {
            guard.remove(approval_id);
        }
    }

    pub fn respond_approval(
        &self,
        approval_id: &str,
        decision: ApprovalDecision,
    ) -> Result<(), String> {
        let item = if let Ok(mut guard) = self.pending_approvals.lock() {
            guard.remove(approval_id)
        } else {
            None
        };
        let Some(pending) = item else {
            return Err("该审批请求已失效或已处理".to_string());
        };
        let _ = pending.tx.send(decision);
        Ok(())
    }

    pub fn register_pending_ask(
        &self,
        ask_id: &str,
        conversation_id: &str,
    ) -> oneshot::Receiver<Value> {
        let run_id = self.current_run_id_for_conv(conversation_id);
        self.register_pending_ask_for_run(ask_id, conversation_id, &run_id)
    }

    pub fn register_pending_ask_for_run(
        &self,
        ask_id: &str,
        conversation_id: &str,
        run_id: &str,
    ) -> oneshot::Receiver<Value> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut guard) = self.pending_asks.lock() {
            guard.insert(
                ask_id.to_string(),
                PendingAsk {
                    conversation_id: conversation_id.to_string(),
                    run_id: run_id.to_string(),
                    tx,
                },
            );
        }
        rx
    }

    pub fn remove_pending_ask(&self, ask_id: &str) {
        if let Ok(mut guard) = self.pending_asks.lock() {
            guard.remove(ask_id);
        }
    }

    pub fn respond_ask_user(&self, ask_id: &str, answers: Value) -> Result<(), String> {
        let item = if let Ok(mut guard) = self.pending_asks.lock() {
            guard.remove(ask_id)
        } else {
            None
        };
        let Some(pending) = item else {
            return Err("该提问已失效或已回答".to_string());
        };
        let _ = pending.tx.send(answers);
        Ok(())
    }

    pub fn release_pending_for_run(&self, conversation_id: &str, run_id: &str) {
        if let Ok(mut guard) = self.pending_approvals.lock() {
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, p)| p.conversation_id == conversation_id && p.run_id == run_id)
                .map(|(k, _)| k.clone())
                .collect();
            for k in keys {
                if let Some(item) = guard.remove(&k) {
                    let _ = item.tx.send(ApprovalDecision::Deny);
                }
            }
        }
        if let Ok(mut guard) = self.pending_asks.lock() {
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, p)| p.conversation_id == conversation_id && p.run_id == run_id)
                .map(|(k, _)| k.clone())
                .collect();
            for k in keys {
                guard.remove(&k);
            }
        }
    }

    pub fn release_pending_for_conv(&self, conversation_id: &str) {
        if let Ok(mut guard) = self.pending_approvals.lock() {
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, p)| p.conversation_id == conversation_id)
                .map(|(k, _)| k.clone())
                .collect();
            for k in keys {
                if let Some(item) = guard.remove(&k) {
                    let _ = item.tx.send(ApprovalDecision::Deny);
                }
            }
        }
        if let Ok(mut guard) = self.pending_asks.lock() {
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, p)| p.conversation_id == conversation_id)
                .map(|(k, _)| k.clone())
                .collect();
            for k in keys {
                guard.remove(&k);
            }
        }
    }

    pub async fn clear_conversation_state(&self, conversation_id: &str) {
        if let Ok(mut guard) = self.always_allow.write() {
            guard.retain(|(cid, _, _)| cid != conversation_id);
        }
        let mut mem_guard = self.subagent_memories.lock().await;
        mem_guard.retain(|(cid, _), _| cid != conversation_id);
    }

    // ===================== Sub-Agent Working Memory =====================

    pub async fn get_subagent_memory(
        &self,
        conversation_id: &str,
        agent_id: &str,
    ) -> SubAgentMemory {
        let guard = self.subagent_memories.lock().await;
        guard
            .get(&(conversation_id.to_string(), agent_id.to_string()))
            .cloned()
            .unwrap_or_default()
    }

    pub async fn save_subagent_memory(
        &self,
        conversation_id: &str,
        agent_id: &str,
        mem: SubAgentMemory,
    ) {
        let mut guard = self.subagent_memories.lock().await;
        guard.insert((conversation_id.to_string(), agent_id.to_string()), mem);
    }
}
