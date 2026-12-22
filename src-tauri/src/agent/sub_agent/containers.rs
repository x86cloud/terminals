use super::{format_subagent_prompt, SubAgent, SubAgentBase};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolRegistry;
use crate::agent::tools_health::HealthTool;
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
        reg.register(Arc::new(HealthTool::Docker(self.server_id.clone(), self.docker.clone())));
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

    fn system_prompt(&self) -> String {
        let target_line = format!("目标 Docker 实例：{}（端点：{}）", self.info.name, self.info.host);
        let rules = r#"docker_health 汇总所有容器状态并抽样列出重启、死亡或不健康的容器，不将正常停止的容器视为故障。
使用 docker_cli 的 command 查询。按需用 ps -a 定位唯一容器，inspect <container> 核对退出原因、健康、重启和端口，再用 logs <container> --tail 80 对齐故障时间。不要把环境变量或完整配置贴进报告。
• 区分容器未启动、进程不健康、端口映射错误和依赖不可达。仅对运行中的容器使用 docker_exec，指定 container 和短时非交互 command，检查 exitCode。容器内现象不能代表宿主机状态。
• 通过 docker_compose 管理编排。list 对照本地记录和实际容器；up 指定 project_name 和完整 yaml_content，核对镜像版本、挂载、端口及回退版本。down 会移除资源，禁止用作常规排查。变更后复查容器、健康及日志。"#;

        format_subagent_prompt(
            "Docker 容器管理与编排子 Agent",
            &self.agent_id(),
            &target_line,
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
        reg.register(Arc::new(HealthTool::K8s(self.server_id.clone(), self.k8s.clone())));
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

    fn system_prompt(&self) -> String {
        let target_line = format!(
            "目标集群：{}（端点：{} | 上下文/命名空间：{}）",
            self.info.name, self.info.host, self.info.user
        );
        let rules = r#"k8s_health 按 namespace 获取 Pod 就绪情况、重启计数及异常样本。
先确定集群、namespace 和工作负载。使用 k8s_cli 的 action 按需查 deployments、pods、nodes、pvcs，比较期望与就绪副本、重启、调度及挂载情况。查询 yaml 需明确 kind 和 name。
• 对异常 Pod 用 logs，传 name、namespace、container 和有限 tail；必要时才使用 k8s_exec，传 pod 和 container。服务链路按 ingresses → services → Pod 标签、目标端口及就绪状态核对。权限不足或命名空间不明时不要推断资源不存在。
• 只通过 k8s_yaml 管理资源。list 查记录，apply 核对 name、namespace 与完整 yaml_content，delete 精确核定 record_id 或 kind/name 和命名空间。变更后用 k8s_cli 重新读取实际副本与 Pod 状态。记录存在或请求成功不能证明发布收敛。不得输出 Secret 内容。"#;

        format_subagent_prompt(
            "Kubernetes 集群管理与 YAML 编排子 Agent",
            &self.agent_id(),
            &target_line,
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
