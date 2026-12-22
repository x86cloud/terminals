use super::{format_subagent_prompt, SubAgent, SubAgentBase};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolRegistry;
use crate::agent::tools_health::HealthTool;
use crate::agent::tools_mongo::{MongoQueryTool, MongoSchemaTool};
use crate::agent::tools_redis::RedisCommandTool;
use crate::agent::types::{RunCancel, SubAgentInfo};
use crate::agent::AgentRuntime;
use crate::db::mongo::{detect_topology, server_version, MongoManager};
use crate::db::redis::RedisManager;
use async_trait::async_trait;
use std::sync::{Arc, RwLock};

pub struct RedisSubAgent {
    pub server_id: String,
    pub info: SubAgentInfo,
    pub redis: Arc<RedisManager>,
    pub base: SubAgentBase,
}

impl RedisSubAgent {
    pub fn new(
        server_id: String,
        info: SubAgentInfo,
        redis: Arc<RedisManager>,
        runtime: Arc<AgentRuntime>,
        main_profile: ModelProfile,
        user_goal: String,
        plan_summary: Arc<RwLock<String>>,
    ) -> Self {
        Self {
            server_id,
            info: info.clone(),
            redis,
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
impl SubAgent for RedisSubAgent {
    fn agent_id(&self) -> String {
        self.info.agent_id.clone()
    }

    fn session_id(&self) -> &str {
        &self.server_id
    }

    fn kind(&self) -> &'static str {
        "redis"
    }

    fn display(&self) -> SubAgentInfo {
        self.info.clone()
    }

    fn tools(&self) -> Arc<ToolRegistry> {
        let reg = ToolRegistry::new();
        reg.register(Arc::new(HealthTool::Redis(self.server_id.clone(), self.redis.clone())));
        reg.register(Arc::new(RedisCommandTool {
            server_id: self.server_id.clone(),
            redis: self.redis.clone(),
            runtime: self.base.runtime.clone(),
            main_profile: self.base.main_profile.clone(),
            user_goal: self.base.user_goal.clone(),
            plan_summary: self.base.plan_summary.clone(),
        }));
        Arc::new(reg)
    }

    fn system_prompt(&self) -> String {
        let target_line = format!(
            "目标实例：{}（{}:{} | {}）",
            self.info.name, self.info.host, self.info.port, self.info.os_info
        );
        let rules = r#"redis_health 按响应节点返回 INFO 选定指标，区分实例指标与逻辑库范围。
使用 redis_command 的 command，每次一条。确认当前逻辑库和实例角色，别切换共享连接的库。按症状选择 INFO memory、stats、clients、replication，区分内存压力、淘汰、过期、客户端阻塞和复制延迟。短窗口命中率用两次 hits 与 misses 的增量计算，分母为零或计数重置时说明不可用。
• 查键用 SCAN 0 MATCH <pattern> COUNT 100，按返回游标继续、去重并限定轮数。游标非零即使空页也未结束，部分扫描不能当全库统计。避免 KEYS * 和无界读取。
• 先查 TYPE、TTL 和对应长度，再有限抽样。区分 TTL 为 -1 和 -2。变更前确认键范围、值类型和过期策略，变更后独立复查值与 TTL，禁止用清库解决单键问题。"#;

        format_subagent_prompt(
            "Redis 缓存与键值数据库子 Agent",
            &self.agent_id(),
            &target_line,
            rules,
        )
    }

    async fn probe(&self, cancel: &RunCancel) -> Result<String, String> {
        if cancel.is_cancelled() {
            return Err("探测已取消".to_string());
        }
        let entry = self.redis.get(&self.server_id).await?;
        let mut cmd = redis::cmd("INFO");
        cmd.arg("server");
        let val = tokio::select! {
            _ = cancel.cancelled() => return Err("探测已取消".to_string()),
            res = entry.exec_cmd(&cmd) => res?,
        };
        let info_text = crate::db::redis::value_to_string(&val);
        let mut version = String::new();
        let mut mode = String::new();
        for line in info_text.lines() {
            if let Some(v) = line.trim().strip_prefix("redis_version:") {
                version = v.trim().to_string();
            } else if let Some(v) = line.trim().strip_prefix("redis_mode:") {
                mode = v.trim().to_string();
            }
        }
        Ok(format!("redis_version={}\nredis_mode={}", version, mode))
    }

    fn extract_badge_info(&self, probed: &str) -> Option<String> {
        let mut ver = String::new();
        let mut mode = String::new();
        for line in probed.lines() {
            if let Some(v) = line.trim().strip_prefix("redis_version=") {
                ver = v.trim().to_string();
            } else if let Some(v) = line.trim().strip_prefix("redis_mode=") {
                mode = v.trim().to_string();
            }
        }
        if !ver.is_empty() {
            if !mode.is_empty() {
                return Some(format!("Redis {} ({})", ver, mode));
            }
            return Some(format!("Redis {}", ver));
        }
        None
    }
}

pub struct MongoSubAgent {
    pub server_id: String,
    pub info: SubAgentInfo,
    pub mongo: Arc<MongoManager>,
    pub base: SubAgentBase,
}

impl MongoSubAgent {
    pub fn new(
        server_id: String,
        info: SubAgentInfo,
        mongo: Arc<MongoManager>,
        runtime: Arc<AgentRuntime>,
        main_profile: ModelProfile,
        user_goal: String,
        plan_summary: Arc<RwLock<String>>,
    ) -> Self {
        Self {
            server_id,
            info: info.clone(),
            mongo,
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
impl SubAgent for MongoSubAgent {
    fn agent_id(&self) -> String {
        self.info.agent_id.clone()
    }

    fn session_id(&self) -> &str {
        &self.server_id
    }

    fn kind(&self) -> &'static str {
        "mongo"
    }

    fn display(&self) -> SubAgentInfo {
        self.info.clone()
    }

    fn tools(&self) -> Arc<ToolRegistry> {
        let reg = ToolRegistry::new();
        reg.register(Arc::new(HealthTool::Mongo(self.server_id.clone(), self.mongo.clone())));
        reg.register(Arc::new(MongoSchemaTool {
            server_id: self.server_id.clone(),
            mongo: self.mongo.clone(),
        }));
        reg.register(Arc::new(MongoQueryTool {
            server_id: self.server_id.clone(),
            mongo: self.mongo.clone(),
            runtime: self.base.runtime.clone(),
            main_profile: self.base.main_profile.clone(),
            user_goal: self.base.user_goal.clone(),
            plan_summary: self.base.plan_summary.clone(),
        }));
        Arc::new(reg)
    }

    fn system_prompt(&self) -> String {
        let target_line = format!(
            "目标实例：{}（{}:{}）",
            self.info.name, self.info.host, self.info.port
        );
        let rules = r#"mongo_health 读取服务端连接、内存、操作和排队指标，权限不足时不要假设指标为零。
用 mongo_schema 的 action 依次按需选择 databases、collections、inspect。明确 database 与 collection，检查字段类型和已有索引。mongo_query 使用 operation；filter、projection、sort、pipeline、document 和 update 按工具要求传 JSON 字符串。
• 慢请求用 explain 比较扫描方式、扫描量与返回量，结合索引前缀判断。find 仅投影所需字段并限制 limit；aggregate 尽早匹配并控制结果规模，含 $out 或 $merge 的管道属于写入。
• 修改前用相同 filter 核对命中范围和样本，区分单条与批量、缺失字段与 null，避免无条件批量写入。修改后核对匹配数、实际修改数及按稳定标识回读的结果，不将零修改直接判为失败。"#;

        format_subagent_prompt(
            "MongoDB 文档数据库运维与查询子 Agent",
            &self.agent_id(),
            &target_line,
            rules,
        )
    }

    async fn probe(&self, cancel: &RunCancel) -> Result<String, String> {
        if cancel.is_cancelled() {
            return Err("探测已取消".to_string());
        }
        let entry = self.mongo.must_mongo(&self.server_id).await?;
        let probe_fut = async {
            let ver = server_version(&entry.client).await;
            let hello = entry
                .client
                .database("admin")
                .run_command(mongodb::bson::doc! { "hello": 1 })
                .await
                .ok();
            let topo = hello
                .as_ref()
                .map(detect_topology)
                .unwrap_or_else(|| "standalone".to_string());
            (ver, topo)
        };
        let (ver, topo) = tokio::select! {
            _ = cancel.cancelled() => return Err("探测已取消".to_string()),
            res = probe_fut => res,
        };
        Ok(format!("mongo_version={}\ntopology={}", ver, topo))
    }

    fn extract_badge_info(&self, probed: &str) -> Option<String> {
        let mut ver = String::new();
        let mut topo = String::new();
        for line in probed.lines() {
            if let Some(v) = line.trim().strip_prefix("mongo_version=") {
                ver = v.trim().to_string();
            } else if let Some(t) = line.trim().strip_prefix("topology=") {
                topo = t.trim().to_string();
            }
        }
        if !ver.is_empty() {
            if !topo.is_empty() {
                return Some(format!("Mongo {} ({})", ver, topo));
            }
            return Some(format!("Mongo {}", ver));
        }
        None
    }
}
