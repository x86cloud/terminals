use super::{format_subagent_prompt, SubAgent, SubAgentBase};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolRegistry;
use crate::agent::tools_health::HealthTool;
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
        reg.register(Arc::new(HealthTool::Ssh(self.session_id.clone(), self.ssh.clone())));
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

    fn system_prompt(&self) -> String {
        let target_line = format!(
            "目标主机：{}（{}@{}:{}）",
            self.info.name, self.info.user, self.info.host, self.info.port
        );
        let rules = r#"Unix 主机资源巡检优先用 ssh_health 查负载、内存和根分区容量及 inode。
使用 ssh_exec 在绑定主机上执行短时、非交互命令。先据系统和可用工具选命令，单次调用不依赖上次的工作目录、变量或提权状态。
• 服务异常：按同一时间窗核对服务状态、进程、监听端口和最近错误，区分进程退出、端口不匹配与依赖异常。仅在系统支持时使用 systemctl 和限时限行的 journalctl。
• 资源告警：按症状检查负载与核数、可用内存与交换、文件系统空间与 inode，必要时取两次短样本定位进程。避免递归扫描根目录、跟随日志或交互程序。
• 配置变更先核对路径、权限及原配置，保留可恢复副本并用对应服务检查语法。仅在授权范围内重载，随后复查状态、近期错误和服务响应。解释退出码与 stderr，不把无输出当作健康。"#;

        format_subagent_prompt(
            "SSH 执行子 Agent",
            &self.agent_id(),
            &target_line,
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
