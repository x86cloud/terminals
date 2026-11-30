use super::{format_subagent_prompt, SubAgent, SubAgentBase, SubAgentMemory};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolRegistry;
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

    fn system_prompt(&self, memory: &SubAgentMemory) -> String {
        let target_line = format!(
            "目标实例：{}（{}:{} | {}）",
            self.info.name, self.info.host, self.info.port, self.info.os_info
        );
        let rules = "【可用工具与工作规范】\n\
            1. 你只负责在当前绑定的 Redis 实例上通过 `redis_command` 执行命令完成主 Agent 派发的任务，严禁臆测未实际查询的键值或状态。\n\
            2. 严禁在生产库随意使用阻塞全表扫描的通配符 `KEYS *`（除非明确被要求且确认），检索键列表时优先使用增量游标 `SCAN 0 MATCH <pattern> COUNT 100`！\n\
            3. 只读命令（`INFO`、`SCAN`、`GET`、`HGETALL`、`TYPE`、`TTL`、`DBSIZE` 等）自动放行；写操作与高危操作（如 `DEL`、`FLUSHDB`、`EVAL`、`CONFIG SET`）会触发相应审批。\n\
            4. 完成任务后，你的最终回复必须严格输出为一个合法 JSON 对象：\n\
            {\n  \"status\": \"success | partial | failed\",\n  \"summary\": \"一句话总结执行过程与结果\",\n  \"commands\": [\"执行过的 Redis 命令 1\", \"...\"],\n  \"keyOutput\": \"最核心的返回结果或关键指标摘要\",\n  \"conclusion\": \"面向主 Agent 的明确结论与建议\"\n}";

        format_subagent_prompt(
            "Redis 缓存与键值数据库子 Agent",
            &self.agent_id(),
            &target_line,
            "实例探测信息",
            "（暂未探测 Redis 实例信息）",
            memory,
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

    fn system_prompt(&self, memory: &SubAgentMemory) -> String {
        let target_line = format!(
            "目标实例：{}（{}:{}）",
            self.info.name, self.info.host, self.info.port
        );
        let rules = "【可用工具与工作规范】\n\
            1. 你只负责在当前绑定的 MongoDB 实例上通过 `mongo_schema` 与 `mongo_query` 完成主 Agent 派发的任务，严禁臆测未实际执行的查询结果。\n\
            2. 探查数据库、集合列表、集合统计/索引以及抽样字段结构时，优先使用 `mongo_schema`（只读免审批）。\n\
            3. 使用 `mongo_query` 执行结构化 JSON 操作（`find`、`count`、`distinct`、`explain`、`aggregate` 等只读操作直接放行；写入、删改或删库/删集合操作会触发相应风险审批）。\n\
            4. 完成任务后，你的最终回复必须严格输出为一个合法 JSON 对象：\n\
            {\n  \"status\": \"success | partial | failed\",\n  \"summary\": \"一句话总结执行过程与结果\",\n  \"commands\": [\"执行过的 MongoDB 操作 1\", \"...\"],\n  \"keyOutput\": \"最核心的文档摘要、统计数据或执行计划\",\n  \"conclusion\": \"面向主 Agent 的明确结论与建议\"\n}";

        format_subagent_prompt(
            "MongoDB 文档数据库运维与查询子 Agent",
            &self.agent_id(),
            &target_line,
            "实例探测信息",
            "（暂未探测 MongoDB 实例信息）",
            memory,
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
