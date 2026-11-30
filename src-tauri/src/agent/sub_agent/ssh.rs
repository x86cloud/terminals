use super::{format_subagent_prompt, SubAgent, SubAgentBase, SubAgentMemory};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolRegistry;
use crate::agent::tools_ssh::SshExecTool;
use crate::agent::types::{RunCancel, SubAgentInfo};
use crate::agent::AgentRuntime;
use crate::ssh::SshManager;
use async_trait::async_trait;
use std::sync::{Arc, RwLock};
use std::time::Duration;

pub struct SshSubAgent {
    pub session_id: String,
    pub info: SubAgentInfo,
    pub ssh: Arc<SshManager>,
    pub base: SubAgentBase,
}

impl SshSubAgent {
    pub fn new(
        session_id: String,
        info: SubAgentInfo,
        ssh: Arc<SshManager>,
        runtime: Arc<AgentRuntime>,
        main_profile: ModelProfile,
        user_goal: String,
        plan_summary: Arc<RwLock<String>>,
    ) -> Self {
        Self {
            session_id,
            info: info.clone(),
            ssh,
            base: SubAgentBase {
                info,
                runtime,
                main_profile,
                user_goal,
                plan_summary,
            },
        }
    }
}

#[async_trait]
impl SubAgent for SshSubAgent {
    fn agent_id(&self) -> String {
        self.info.agent_id.clone()
    }

    fn session_id(&self) -> &str {
        &self.session_id
    }

    fn kind(&self) -> &'static str {
        "ssh"
    }

    fn display(&self) -> SubAgentInfo {
        self.info.clone()
    }

    fn tools(&self) -> Arc<ToolRegistry> {
        let reg = ToolRegistry::new();
        reg.register(Arc::new(SshExecTool {
            session_id: self.session_id.clone(),
            host_label: format!("{} ({}@{})", self.info.name, self.info.user, self.info.host),
            ssh: self.ssh.clone(),
            runtime: self.base.runtime.clone(),
            main_profile: self.base.main_profile.clone(),
            user_goal: self.base.user_goal.clone(),
            plan_summary: self.base.plan_summary.clone(),
        }));
        Arc::new(reg)
    }

    fn system_prompt(&self, memory: &SubAgentMemory) -> String {
        let target_line = format!(
            "目标主机：{}（{}@{}:{}）",
            self.info.name, self.info.user, self.info.host, self.info.port
        );
        let rules = "【工作规范】\n\
            1. 你只负责在当前绑定的这台主机上通过 `ssh_exec` 工具完成主 Agent 派发的具体任务，不可臆测或编造未执行命令的输出。\n\
            2. 不要重复检查本次对话历史任务记忆中已经确认过的静态信息。\n\
            3. 调用 `ssh_exec` 时必须如实评估 `risk_self`（read/modify/danger）并写明 `reason`；若审批被拒绝，应根据拒绝原因调整方案或如实汇报。\n\
            4. 使用非交互式命令（禁止启动 top/vim/less/tail -f 等阻塞交互程序）。\n\
            5. 完成任务后，你的最终回复必须严格输出为一个合法 JSON 对象（不要额外附加无关说明），格式如下：\n\
            {\n  \"status\": \"success | partial | failed\",\n  \"summary\": \"一句话总结执行过程与结果\",\n  \"commands\": [\"执行过的关键命令1\", \"...\"],\n  \"keyOutput\": \"最核心的观测输出或错误摘要\",\n  \"conclusion\": \"面向主 Agent 的明确结论与建议\"\n}";

        format_subagent_prompt(
            "SSH 执行子 Agent",
            &self.agent_id(),
            &target_line,
            "主机探测信息",
            "（暂未探测主机详细信息）",
            memory,
            rules,
        )
    }

    async fn probe(&self, cancel: &RunCancel) -> Result<String, String> {
        if cancel.is_cancelled() {
            return Err("探测已取消".to_string());
        }
        let session = self.ssh.get_session(&self.session_id).await?;
        let probe_cmd = "sh -c 'echo \"host=$(hostname 2>/dev/null)\"; echo \"uname=$(uname -a 2>/dev/null)\"; echo \"user=$(whoami 2>/dev/null)\"; echo \"pwd=$(pwd 2>/dev/null)\"; if [ -f /etc/os-release ]; then head -n 5 /etc/os-release; fi'";
        let (stdout, stderr, exit_code) = session
            .exec_with_timeout(
                probe_cmd,
                Duration::from_secs(10),
                &cancel.flag,
                &cancel.notify,
            )
            .await?;
        if exit_code != 0 && stdout.trim().is_empty() {
            return Err(format!("主机信息探测失败: {}", stderr.trim()));
        }
        Ok(stdout.trim().to_string())
    }

    fn extract_badge_info(&self, probed: &str) -> Option<String> {
        extract_pretty_os(probed)
    }
}

pub fn extract_pretty_os(probed: &str) -> Option<String> {
    for line in probed.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("PRETTY_NAME=") {
            return Some(rest.trim_matches('"').trim_matches('\'').to_string());
        }
    }
    for line in probed.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("uname=") {
            let short = rest.split_whitespace().take(3).collect::<Vec<_>>().join(" ");
            if !short.is_empty() {
                return Some(short);
            }
        }
    }
    None
}
