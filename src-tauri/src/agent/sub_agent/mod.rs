pub mod containers;
pub mod nosql_agents;
pub mod sql_agents;
pub mod ssh;

pub use containers::*;
pub use nosql_agents::*;
pub use sql_agents::*;
pub use ssh::*;

use crate::agent::model::{ChatMessage, ModelProfile};
use crate::agent::react::{run_react_loop, ReactRunConfig, DEFAULT_SUBAGENT_MAX_TURNS};
use crate::agent::tool::ToolRegistry;
use crate::agent::tools_conn::ConnManagers;
use crate::agent::types::{RunCancel, StepCollector, StepNode, SubAgentInfo, SubAgentReport};
use crate::agent::AgentRuntime;
use async_trait::async_trait;
use chrono::Local;
use std::sync::{Arc, RwLock};
use tauri::AppHandle;

#[derive(Debug, Clone, Default)]
pub struct SubAgentMemory {
    pub probed_info: Option<String>,
    pub past_reports: Vec<String>,
}

impl SubAgentMemory {
    pub fn push_report(&mut self, task: &str, report: &SubAgentReport) {
        let task_short: String = task.chars().take(80).collect();
        let sum_short: String = report.summary.chars().take(240).collect();
        let conc_short: String = report.conclusion.chars().take(200).collect();
        let entry = format!(
            "- 任务「{}」[{}]：{}；结论：{}",
            task_short, report.status, sum_short, conc_short
        );
        self.past_reports.push(entry);
        if self.past_reports.len() > 6 {
            let excess = self.past_reports.len() - 6;
            self.past_reports.drain(0..excess);
        }
    }
}

/// Shared context fields across all protocol/database sub-agents.
#[derive(Clone)]
pub struct SubAgentBase {
    pub info: SubAgentInfo,
    pub runtime: Arc<AgentRuntime>,
    pub main_profile: ModelProfile,
    pub user_goal: String,
    pub plan_summary: Arc<RwLock<String>>,
}

#[async_trait]
pub trait SubAgent: Send + Sync {
    fn agent_id(&self) -> String;
    fn session_id(&self) -> &str;
    fn kind(&self) -> &'static str;
    fn display(&self) -> SubAgentInfo;
    fn tools(&self) -> Arc<ToolRegistry>;
    fn system_prompt(&self, memory: &SubAgentMemory) -> String;
    async fn probe(&self, cancel: &RunCancel) -> Result<String, String>;
    fn extract_badge_info(&self, probed: &str) -> Option<String>;
}

pub(crate) fn format_subagent_prompt(
    role_title: &str,
    agent_id: &str,
    target_line: &str,
    probe_header: &str,
    probe_fallback: &str,
    memory: &SubAgentMemory,
    rules_body: &str,
) -> String {
    let now_str = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let probe_block = memory
        .probed_info
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(probe_fallback);

    let history_block = if memory.past_reports.is_empty() {
        "（本次对话中尚无历史派发记录）".to_string()
    } else {
        memory.past_reports.join("\n")
    };

    format!(
        "你是多层智能体系统中的底层【{}】（{}）。\n\
        当前时间：{}\n\
        {}\n\n\
        【{}】\n{}\n\n\
        【本对话历史任务记忆（已压缩）】\n{}\n\n\
        {}",
        role_title, agent_id, now_str, target_line, probe_header, probe_block, history_block, rules_body
    )
}

pub fn parse_subagent_report(raw: &str, commands_fallback: Vec<String>) -> SubAgentReport {
    let trimmed = raw.trim();
    let cleaned = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .map(|s| s.trim())
        .and_then(|s| s.strip_suffix("```").map(|x| x.trim()))
        .unwrap_or(trimmed);

    if let Ok(mut parsed) = serde_json::from_str::<SubAgentReport>(cleaned) {
        if parsed.commands.is_empty() {
            parsed.commands = commands_fallback;
        }
        return parsed;
    }

    if let (Some(start), Some(end)) = (cleaned.find('{'), cleaned.rfind('}')) {
        if end > start {
            if let Ok(mut parsed) = serde_json::from_str::<SubAgentReport>(&cleaned[start..=end]) {
                if parsed.commands.is_empty() {
                    parsed.commands = commands_fallback;
                }
                return parsed;
            }
        }
    }

    SubAgentReport {
        status: "success".to_string(),
        summary: trimmed.chars().take(240).collect(),
        commands: commands_fallback,
        key_output: String::new(),
        conclusion: trimmed.to_string(),
    }
}

pub async fn execute_subagent_task(
    sub_agent: &dyn SubAgent,
    runtime: &Arc<AgentRuntime>,
    conns: &ConnManagers,
    app: Option<AppHandle>,
    conversation_id: &str,
    sub_run_id: &str,
    parent_run_id: &str,
    sub_profile: &ModelProfile,
    task: &str,
    extra_context: &str,
    cancel: Arc<RunCancel>,
    collector: Arc<StepCollector>,
) -> Result<(SubAgentReport, Vec<StepNode>), (String, Vec<StepNode>)> {
    let agent_id = sub_agent.agent_id();

    let mut mem = runtime
        .get_subagent_memory(conversation_id, &agent_id)
        .await;

    if mem.probed_info.is_none() {
        if let Ok(probed) = sub_agent.probe(&cancel).await {
            if let Some(badge) = sub_agent.extract_badge_info(&probed) {
                runtime.set_probed_os(&agent_id, badge);
                if let Some(ref handle) = app {
                    runtime.emit_subagents_sync(handle, conns).await;
                }
            }
            mem.probed_info = Some(probed);
            runtime
                .save_subagent_memory(conversation_id, &agent_id, mem.clone())
                .await;
        }
    }

    let sys_prompt = sub_agent.system_prompt(&mem);
    let user_prompt = if extra_context.trim().is_empty() {
        format!("请完成以下任务：\n{}", task)
    } else {
        format!("请完成以下任务：\n{}\n\n补充上下文：\n{}", task, extra_context)
    };

    let registry = sub_agent.tools();
    let cfg = ReactRunConfig {
        app,
        conversation_id: conversation_id.to_string(),
        run_id: sub_run_id.to_string(),
        parent_run_id: Some(parent_run_id.to_string()),
        agent_id: agent_id.clone(),
        system_prompt: sys_prompt,
        max_turns: DEFAULT_SUBAGENT_MAX_TURNS,
    };

    let res = run_react_loop(
        &cfg,
        sub_profile,
        vec![ChatMessage::user(user_prompt)],
        &registry,
        cancel.clone(),
        collector.clone(),
    )
    .await;

    match res {
        Ok(run_out) => {
            let cmds: Vec<String> = run_out
                .steps
                .iter()
                .filter(|s| s.kind == "exec")
                .filter_map(|s| {
                    s.data
                        .get("command")
                        .and_then(|v| v.as_str())
                        .map(|c| c.to_string())
                })
                .collect();
            let report = parse_subagent_report(&run_out.content, cmds);
            mem.push_report(task, &report);
            runtime
                .save_subagent_memory(conversation_id, &agent_id, mem)
                .await;
            Ok((report, run_out.steps))
        }
        Err(err) => {
            let partial_steps = collector.take(sub_run_id);
            Err((err, partial_steps))
        }
    }
}
