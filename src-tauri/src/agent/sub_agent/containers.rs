use super::{format_subagent_prompt, SubAgent, SubAgentBase, SubAgentMemory};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolRegistry;
use crate::agent::tools_docker::{DockerCliTool, DockerComposeTool, DockerExecTool};
use crate::agent::tools_k8s::{K8sCliTool, K8sExecTool, K8sYamlTool};
use crate::agent::types::{RunCancel, SubAgentInfo};
use crate::agent::AgentRuntime;
use crate::container::docker::manager::DockerManager;
use crate::container::k8s::manager::K8sManager;
use crate::core::Store;
use async_trait::async_trait;
use std::sync::{Arc, RwLock};
use tauri::AppHandle;

pub struct DockerSubAgent {
    pub server_id: String,
    pub info: SubAgentInfo,
    pub docker: Arc<DockerManager>,
    pub store: Arc<Store>,
    pub base: SubAgentBase,
    pub app: Option<AppHandle>,
}

impl DockerSubAgent {
    pub fn new(
        server_id: String,
        info: SubAgentInfo,
        docker: Arc<DockerManager>,
        store: Arc<Store>,
        runtime: Arc<AgentRuntime>,
        main_profile: ModelProfile,
        user_goal: String,
        plan_summary: Arc<RwLock<String>>,
        app: Option<AppHandle>,
    ) -> Self {
        Self {
            server_id,
            info: info.clone(),
            docker,
            store,
            base: SubAgentBase {
                info,
                runtime,
                main_profile,
                user_goal,
                plan_summary,
            },
            app,
        }
    }
}

#[async_trait]
impl SubAgent for DockerSubAgent {
    fn agent_id(&self) -> String {
        self.info.agent_id.clone()
    }

    fn session_id(&self) -> &str {
        &self.server_id
    }

    fn kind(&self) -> &'static str {
        "docker"
    }

    fn display(&self) -> SubAgentInfo {
        self.info.clone()
    }

    fn tools(&self) -> Arc<ToolRegistry> {
        let reg = ToolRegistry::new();
        let host_label = format!("{} ({})", self.info.name, self.info.host);
        reg.register(Arc::new(DockerCliTool {
            server_id: self.server_id.clone(),
            host_label: host_label.clone(),
            docker: self.docker.clone(),
        }));
        reg.register(Arc::new(DockerExecTool {
            server_id: self.server_id.clone(),
            host_label: host_label.clone(),
            docker: self.docker.clone(),
            runtime: self.base.runtime.clone(),
            main_profile: self.base.main_profile.clone(),
            user_goal: self.base.user_goal.clone(),
            plan_summary: self.base.plan_summary.clone(),
        }));
        reg.register(Arc::new(DockerComposeTool {
            server_id: self.server_id.clone(),
            host_label,
            docker: self.docker.clone(),
            store: self.store.clone(),
            runtime: self.base.runtime.clone(),
            main_profile: self.base.main_profile.clone(),
            user_goal: self.base.user_goal.clone(),
            plan_summary: self.base.plan_summary.clone(),
            app: self.app.clone(),
        }));
        Arc::new(reg)
    }

    fn system_prompt(&self, memory: &SubAgentMemory) -> String {
        let target_line = format!("目标 Docker 实例：{}（端点：{}）", self.info.name, self.info.host);
        let rules = "【可用工具与工作规范】\n\
            1. 你只负责在当前绑定的 Docker 实例上通过 `docker_cli`、`docker_exec` 与 `docker_compose` 工具完成主 Agent 派发的任务，严禁臆测未实际执行的容器状态或输出。\n\
            2. 查询资源：查询容器列表（`ps` / `ps -a`）、容器日志（`logs <container>`）、详情配置（`inspect <container>`）、镜像（`images`）、卷与网络时，统一使用 `docker_cli`（遵循标准 CLI 语法，只读免审批）。\n\
            3. 容器内执行：需要在指定容器内执行非交互命令进行故障诊断或应用检查时，使用 `docker_exec`。只读命令自动放行；文件写入或进程管理等变更类操作需如实评估 `risk_self`。\n\
            4. Compose 服务编排：需要增删改查容器组时，必须使用 `docker_compose` 工具（支持 `list`、`up`、`down`）。部署时直接提供完整的 `yaml_content`；该工具完全与客户端底层引擎和本地记录库打通，部署后客户端界面会实时同步呈现。\n\
            5. 若操作被主 Agent 或用户拒绝，应根据反馈调整方案或如实汇报。\n\
            6. 完成任务后，你的最终回复必须严格输出为一个合法 JSON 对象（不要额外附加无关说明），格式如下：\n\
            {\n  \"status\": \"success | partial | failed\",\n  \"summary\": \"一句话总结执行过程与结果\",\n  \"commands\": [\"执行过的关键命令或操作 1\", \"...\"],\n  \"keyOutput\": \"最核心的日志输出、容器状态或错误摘要\",\n  \"conclusion\": \"面向主 Agent 的明确结论与建议\"\n}";

        format_subagent_prompt(
            "Docker 容器管理与编排子 Agent",
            &self.agent_id(),
            &target_line,
            "实例探测信息",
            "（暂未探测 Docker 实例信息）",
            memory,
            rules,
        )
    }

    async fn probe(&self, cancel: &RunCancel) -> Result<String, String> {
        if cancel.is_cancelled() {
            return Err("探测已取消".to_string());
        }
        let cli = self.docker.get_client(&self.server_id).await?;
        let probe_fut = cli.get_overview();
        let ov = tokio::select! {
            _ = cancel.cancelled() => return Err("探测已取消".to_string()),
            res = probe_fut => res?,
        };

        Ok(format!(
            "docker_version={}\napi_version={}\nos={}\narch={}\ncontainers_total={}\ncontainers_running={}\nimages_total={}\nendpoint={}",
            ov.server_version,
            ov.api_version,
            ov.operating_system,
            ov.arch,
            ov.containers_total,
            ov.containers_running,
            ov.images_total,
            ov.endpoint_target
        ))
    }

    fn extract_badge_info(&self, probed: &str) -> Option<String> {
        let mut ver = String::new();
        let mut running = 0;
        let mut total = 0;
        for line in probed.lines() {
            let t = line.trim();
            if let Some(v) = t.strip_prefix("docker_version=") {
                ver = v.trim().to_string();
            } else if let Some(v) = t.strip_prefix("containers_running=") {
                running = v.trim().parse::<i64>().unwrap_or(0);
            } else if let Some(v) = t.strip_prefix("containers_total=") {
                total = v.trim().parse::<i64>().unwrap_or(0);
            }
        }
        if !ver.is_empty() {
            let short_ver = ver.split('.').take(2).collect::<Vec<_>>().join(".");
            return Some(format!("Docker {} · {}/{} 运行中", short_ver, running, total));
        }
        None
    }
}

pub struct K8sSubAgent {
    pub server_id: String,
    pub info: SubAgentInfo,
    pub k8s: Arc<K8sManager>,
    pub store: Arc<Store>,
    pub base: SubAgentBase,
}

impl K8sSubAgent {
    pub fn new(
        server_id: String,
        info: SubAgentInfo,
        k8s: Arc<K8sManager>,
        store: Arc<Store>,
        runtime: Arc<AgentRuntime>,
        main_profile: ModelProfile,
        user_goal: String,
        plan_summary: Arc<RwLock<String>>,
    ) -> Self {
        Self {
            server_id,
            info: info.clone(),
            k8s,
            store,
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
impl SubAgent for K8sSubAgent {
    fn agent_id(&self) -> String {
        self.info.agent_id.clone()
    }

    fn session_id(&self) -> &str {
        &self.server_id
    }

    fn kind(&self) -> &'static str {
        "k8s"
    }

    fn display(&self) -> SubAgentInfo {
        self.info.clone()
    }

    fn tools(&self) -> Arc<ToolRegistry> {
        let reg = ToolRegistry::new();
        reg.register(Arc::new(K8sCliTool {
            server_id: self.server_id.clone(),
            k8s: self.k8s.clone(),
        }));
        reg.register(Arc::new(K8sExecTool {
            server_id: self.server_id.clone(),
            k8s: self.k8s.clone(),
            runtime: self.base.runtime.clone(),
            main_profile: self.base.main_profile.clone(),
            user_goal: self.base.user_goal.clone(),
            plan_summary: self.base.plan_summary.clone(),
        }));
        reg.register(Arc::new(K8sYamlTool {
            server_id: self.server_id.clone(),
            k8s: self.k8s.clone(),
            store: self.store.clone(),
            runtime: self.base.runtime.clone(),
            main_profile: self.base.main_profile.clone(),
            user_goal: self.base.user_goal.clone(),
            plan_summary: self.base.plan_summary.clone(),
        }));
        Arc::new(reg)
    }

    fn system_prompt(&self, memory: &SubAgentMemory) -> String {
        let target_line = format!(
            "目标集群：{}（端点：{} | 上下文/命名空间：{}）",
            self.info.name, self.info.host, self.info.user
        );
        let rules = "【可用工具与工作规范】\n\
            1. 你只负责在当前绑定的 Kubernetes 集群上通过 `k8s_cli`、`k8s_exec` 与 `k8s_yaml` 完成主 Agent 派发的任务，严禁臆测未实际查询的集群状态或输出。\n\
            2. 只读探查：查询节点、命名空间、Pod/Deployment/Service/Ingress/ConfigMap/Secret(仅元信息与key名称，自动脱敏)/PVC、Pod 日志与资源 YAML 时，统一使用 `k8s_cli`（只读免审批）。\n\
            3. Pod 内执行：需要在 Pod 容器内执行命令排查问题时使用 `k8s_exec`，并如实评估 `risk_self`。\n\
            4. YAML 编排留痕（重要）：任何资源创建、更新或删除都**必须**通过 `k8s_yaml`（`list` / `apply` / `delete`）执行！\n\
               - 创建/更新：`action='apply'`，提供完整 `yaml_content` 与 `name`，系统会自动在本地持久化部署记录并实时同步到 K8s 客户端界面；\n\
               - 删除：`action='delete'`，可传入 `record_id`、`yaml_content` 或（`kind` + `name`），系统会保留完整 YAML 快照并将记录标记为 `not_deployed` 留痕审计。\n\
            5. 完成任务后，你的最终回复必须严格输出为一个合法 JSON 对象：\n\
            {\n  \"status\": \"success | partial | failed\",\n  \"summary\": \"一句话总结执行过程与结果\",\n  \"commands\": [\"执行过的关键操作 1\", \"...\"],\n  \"keyOutput\": \"最核心的集群状态、YAML 变更记录或日志摘要\",\n  \"conclusion\": \"面向主 Agent 的明确结论与建议\"\n}";

        format_subagent_prompt(
            "Kubernetes 集群管理与 YAML 编排子 Agent",
            &self.agent_id(),
            &target_line,
            "集群探测信息",
            "（暂未探测 Kubernetes 集群信息）",
            memory,
            rules,
        )
    }

    async fn probe(&self, cancel: &RunCancel) -> Result<String, String> {
        if cancel.is_cancelled() {
            return Err("探测已取消".to_string());
        }
        let cli = self.k8s.get_client(&self.server_id).await?;
        let probe_fut = cli.get_overview();
        let ov = tokio::select! {
            _ = cancel.cancelled() => return Err("探测已取消".to_string()),
            res = probe_fut => res?,
        };
        let ov_json = serde_json::to_string(&ov).unwrap_or_default();
        Ok(format!(
            "namespace={}\nk8s_overview={}",
            cli.default_namespace, ov_json
        ))
    }

    fn extract_badge_info(&self, probed: &str) -> Option<String> {
        let mut ns = String::new();
        let mut ver = String::new();
        for line in probed.lines() {
            let t = line.trim();
            if let Some(v) = t.strip_prefix("namespace=") {
                ns = v.trim().to_string();
            } else if let Some(v) = t.strip_prefix("k8s_overview=") {
                if let Ok(json_val) = serde_json::from_str::<serde_json::Value>(v) {
                    for key in ["serverVersion", "server_version", "version", "k8sVersion", "gitVersion"] {
                        if let Some(sv) = json_val.get(key).and_then(|x| x.as_str()) {
                            if !sv.trim().is_empty() {
                                ver = sv.trim().to_string();
                                break;
                            }
                        }
                    }
                }
            }
        }
        if !ver.is_empty() && !ns.is_empty() {
            return Some(format!("K8s {} · ns: {}", ver, ns));
        }
        if !ver.is_empty() {
            return Some(format!("K8s {}", ver));
        }
        None
    }
}
