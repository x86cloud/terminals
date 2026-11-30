use super::{format_subagent_prompt, SubAgent, SubAgentBase, SubAgentMemory};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolRegistry;
use crate::agent::tools_mysql::{MysqlSchemaTool, MysqlSqlTool};
use crate::agent::tools_postgres::{PostgresSchemaTool, PostgresSqlTool};
use crate::agent::types::{RunCancel, SubAgentInfo};
use crate::agent::AgentRuntime;
use crate::db::mysql::MysqlManager;
use crate::db::postgres::PostgresManager;
use async_trait::async_trait;
use std::sync::{Arc, RwLock};
use std::time::Duration;

pub struct MysqlSubAgent {
    pub server_id: String,
    pub info: SubAgentInfo,
    pub mysql: Arc<MysqlManager>,
    pub base: SubAgentBase,
}

impl MysqlSubAgent {
    pub fn new(
        server_id: String,
        info: SubAgentInfo,
        mysql: Arc<MysqlManager>,
        runtime: Arc<AgentRuntime>,
        main_profile: ModelProfile,
        user_goal: String,
        plan_summary: Arc<RwLock<String>>,
    ) -> Self {
        Self {
            server_id,
            info: info.clone(),
            mysql,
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
impl SubAgent for MysqlSubAgent {
    fn agent_id(&self) -> String {
        self.info.agent_id.clone()
    }

    fn session_id(&self) -> &str {
        &self.server_id
    }

    fn kind(&self) -> &'static str {
        "mysql"
    }

    fn display(&self) -> SubAgentInfo {
        self.info.clone()
    }

    fn tools(&self) -> Arc<ToolRegistry> {
        let reg = ToolRegistry::new();
        let host_label = format!(
            "{} ({}@{}:{})",
            self.info.name, self.info.user, self.info.host, self.info.port
        );
        reg.register(Arc::new(MysqlSchemaTool {
            server_id: self.server_id.clone(),
            host_label: host_label.clone(),
            mysql: self.mysql.clone(),
        }));
        reg.register(Arc::new(MysqlSqlTool {
            server_id: self.server_id.clone(),
            host_label,
            mysql: self.mysql.clone(),
            runtime: self.base.runtime.clone(),
            main_profile: self.base.main_profile.clone(),
            user_goal: self.base.user_goal.clone(),
            plan_summary: self.base.plan_summary.clone(),
        }));
        Arc::new(reg)
    }

    fn system_prompt(&self, memory: &SubAgentMemory) -> String {
        let target_line = format!(
            "目标数据库实例：{}（{}@{}:{}）",
            self.info.name, self.info.user, self.info.host, self.info.port
        );
        let rules = "【可用工具与工作规范】\n\
            1. 你只负责在当前绑定的 MySQL 实例上通过 `mysql_schema` 与 `mysql_sql` 工具完成主 Agent 派发的任务，严禁臆测或编造未执行 SQL 的查询结果。\n\
            2. 探查库表结构、字段类型、索引或建表 DDL 时，优先使用 `mysql_schema`（只读免审批，可传 `database` / `table`）。\n\
            3. 执行自定义 SQL 查询（SELECT/SHOW/EXPLAIN）或变更（INSERT/UPDATE/DELETE/CREATE/ALTER/DROP）时使用 `mysql_sql`：\n\
               - 编写 SELECT 查询大表时应主动加上合理的 `LIMIT` 或聚合条件；\n\
               - 调用 `mysql_sql` 时必须准确评估 `risk_self`（`read`=只读查询，`modify`=常规写入/表结构修改，`danger`=DROP/TRUNCATE/无WHERE更新删除/权限或全局变量修改）并写明清晰的 `reason`；\n\
               - 若审批被主 Agent 或用户拒绝，请根据反馈调整方案或如实汇报，不得强行重试相同的高危操作。\n\
            4. 完成任务后，你的最终回复必须严格输出为一个合法 JSON 对象（不要额外附加无关说明），格式如下：\n\
            {\n  \"status\": \"success | partial | failed\",\n  \"summary\": \"一句话总结执行过程与结果\",\n  \"commands\": [\"执行过的关键 SQL 1\", \"...\"],\n  \"keyOutput\": \"最核心的查询结果、统计数据或错误摘要\",\n  \"conclusion\": \"面向主 Agent 的明确结论与建议\"\n}";

        format_subagent_prompt(
            "MySQL 数据库子 Agent",
            &self.agent_id(),
            &target_line,
            "实例探测信息",
            "（暂未探测 MySQL 实例信息）",
            memory,
            rules,
        )
    }

    async fn probe(&self, cancel: &RunCancel) -> Result<String, String> {
        if cancel.is_cancelled() {
            return Err("探测已取消".to_string());
        }
        let meta_fut = self.mysql.query_ex_with_timeout_limit(
            &self.server_id,
            "",
            "SELECT VERSION() AS version, DATABASE() AS current_db, @@character_set_server AS charset, @@version_comment AS comment",
            Duration::from_secs(8),
            1,
        );
        let (_cols, meta_rows) = tokio::select! {
            _ = cancel.cancelled() => return Err("探测已取消".to_string()),
            res = meta_fut => res?,
        };

        let mut version = String::new();
        let mut current_db = String::new();
        let mut charset = String::new();
        let mut comment = String::new();
        if let Some(r) = meta_rows.first() {
            version = r.get("version").and_then(|v| v.as_str()).unwrap_or("").to_string();
            current_db = r.get("current_db").and_then(|v| v.as_str()).unwrap_or("").to_string();
            charset = r.get("charset").and_then(|v| v.as_str()).unwrap_or("").to_string();
            comment = r.get("comment").and_then(|v| v.as_str()).unwrap_or("").to_string();
        }

        let dbs = self.mysql.databases(&self.server_id).await.unwrap_or_default();
        let user_dbs: Vec<String> = dbs
            .iter()
            .filter(|d| {
                !matches!(
                    d.to_ascii_lowercase().as_str(),
                    "information_schema" | "performance_schema" | "mysql" | "sys"
                )
            })
            .cloned()
            .collect();

        Ok(format!(
            "mysql_version={}\nversion_comment={}\ncurrent_database={}\ncharacter_set_server={}\nall_databases={}\nuser_databases={}",
            version,
            comment,
            if current_db.is_empty() { "(none)" } else { &current_db },
            charset,
            dbs.join(", "),
            if user_dbs.is_empty() { "(none)".to_string() } else { user_dbs.join(", ") }
        ))
    }

    fn extract_badge_info(&self, probed: &str) -> Option<String> {
        for line in probed.lines() {
            if let Some(ver) = line.trim().strip_prefix("mysql_version=") {
                let v = ver.trim();
                if !v.is_empty() {
                    return Some(if v.to_ascii_lowercase().contains("mariadb") {
                        format!("MariaDB {}", v)
                    } else {
                        format!("MySQL {}", v)
                    });
                }
            }
        }
        None
    }
}

pub struct PostgresSubAgent {
    pub server_id: String,
    pub info: SubAgentInfo,
    pub postgres: Arc<PostgresManager>,
    pub base: SubAgentBase,
}

impl PostgresSubAgent {
    pub fn new(
        server_id: String,
        info: SubAgentInfo,
        postgres: Arc<PostgresManager>,
        runtime: Arc<AgentRuntime>,
        main_profile: ModelProfile,
        user_goal: String,
        plan_summary: Arc<RwLock<String>>,
    ) -> Self {
        Self {
            server_id,
            info: info.clone(),
            postgres,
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
impl SubAgent for PostgresSubAgent {
    fn agent_id(&self) -> String {
        self.info.agent_id.clone()
    }

    fn session_id(&self) -> &str {
        &self.server_id
    }

    fn kind(&self) -> &'static str {
        "postgres"
    }

    fn display(&self) -> SubAgentInfo {
        self.info.clone()
    }

    fn tools(&self) -> Arc<ToolRegistry> {
        let reg = ToolRegistry::new();
        reg.register(Arc::new(PostgresSchemaTool {
            server_id: self.server_id.clone(),
            postgres: self.postgres.clone(),
        }));
        reg.register(Arc::new(PostgresSqlTool {
            server_id: self.server_id.clone(),
            postgres: self.postgres.clone(),
            runtime: self.base.runtime.clone(),
            main_profile: self.base.main_profile.clone(),
            user_goal: self.base.user_goal.clone(),
            plan_summary: self.base.plan_summary.clone(),
        }));
        Arc::new(reg)
    }

    fn system_prompt(&self, memory: &SubAgentMemory) -> String {
        let target_line = format!(
            "目标实例：{}（{}@{}:{}）",
            self.info.name, self.info.user, self.info.host, self.info.port
        );
        let rules = "【可用工具与工作规范】\n\
            1. 你只负责在当前绑定的 PostgreSQL 实例上通过 `postgres_schema` 与 `postgres_sql` 完成主 Agent 派发的任务，严禁臆测未实际执行的查询结果。\n\
            2. 探查表结构、索引、约束、DDL 与数据库列表时，优先使用 `postgres_schema`（只读免审批）。\n\
            3. 执行 SQL 时注意 PostgreSQL 存在 Schema 命名空间（默认 `public`），可在 `postgres_sql` 中指定 `schema` 或在 SQL 中使用 `schema.table` 限定；查询语句应尽量加 `LIMIT`。\n\
            4. 完成任务后，你的最终回复必须严格输出为一个合法 JSON 对象：\n\
            {\n  \"status\": \"success | partial | failed\",\n  \"summary\": \"一句话总结执行过程与结果\",\n  \"commands\": [\"执行过的 SQL 或动作 1\", \"...\"],\n  \"keyOutput\": \"最核心的查询结果表格或关键发现摘要\",\n  \"conclusion\": \"面向主 Agent 的明确结论与建议\"\n}";

        format_subagent_prompt(
            "PostgreSQL 数据库运维与查询子 Agent",
            &self.agent_id(),
            &target_line,
            "实例探测信息",
            "（暂未探测 PostgreSQL 实例信息）",
            memory,
            rules,
        )
    }

    async fn probe(&self, cancel: &RunCancel) -> Result<String, String> {
        if cancel.is_cancelled() {
            return Err("探测已取消".to_string());
        }
        let mut db_name = "postgres".to_string();
        for conn in self.postgres.list_connections().await {
            if conn.get("id").and_then(|v| v.as_str()) == Some(self.server_id.as_str()) {
                if let Some(d) = conn.get("database").and_then(|v| v.as_str()) {
                    if !d.trim().is_empty() {
                        db_name = d.trim().to_string();
                    }
                }
            }
        }
        let client = self.postgres.get_client(&self.server_id, &db_name).await?;
        let row = tokio::select! {
            _ = cancel.cancelled() => return Err("探测已取消".to_string()),
            res = client.query_one("SELECT version(), current_database()", &[]) => res.map_err(|e| e.to_string())?,
        };
        let ver: String = row.try_get(0).unwrap_or_default();
        let cur_db: String = row.try_get(1).unwrap_or_default();
        Ok(format!("pg_version={}\ncurrent_database={}", ver, cur_db))
    }

    fn extract_badge_info(&self, probed: &str) -> Option<String> {
        let mut ver = String::new();
        let mut db = String::new();
        for line in probed.lines() {
            if let Some(v) = line.trim().strip_prefix("pg_version=") {
                if let Some(num) = v.split_whitespace().nth(1) {
                    ver = format!("PG {}", num);
                }
            } else if let Some(d) = line.trim().strip_prefix("current_database=") {
                db = d.trim().to_string();
            }
        }
        if !ver.is_empty() {
            if !db.is_empty() {
                return Some(format!("{} · db: {}", ver, db));
            }
            return Some(ver);
        }
        None
    }
}
