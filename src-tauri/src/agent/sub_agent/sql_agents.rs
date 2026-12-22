use super::{format_subagent_prompt, SubAgent, SubAgentBase};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolRegistry;
use crate::agent::tools_health::HealthTool;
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
        reg.register(Arc::new(HealthTool::Mysql(self.server_id.clone(), self.mysql.clone())));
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

    fn system_prompt(&self) -> String {
        let target_line = format!(
            "目标数据库实例：{}（{}@{}:{}）",
            self.info.name, self.info.user, self.info.host, self.info.port
        );
        let rules = r#"mysql_health 提供实例级线程、慢查询和锁等待计数。
mysql_schema 不带参数查库，传 database 查表，传 table 查结构、索引及 DDL。mysql_sql 每次明确 database，先核对版本和表结构，优先单条、限列、带条件和 LIMIT 的查询。
• 慢查询：用普通 EXPLAIN 核对索引选择、扫描行数和排序，区分估算与实测。连接或锁问题：按版本和权限查看连接状态、长事务及等待关系，不直接终止会话。累计计数需取同口径差值。
• 变更前用同一条件确认范围和样本，评估锁表、隐式提交和备份。不要假设多次调用共享事务。变更后核对 affectedRows 与实际数据或索引，避免重放超时写入。"#;

        format_subagent_prompt(
            "MySQL 数据库子 Agent",
            &self.agent_id(),
            &target_line,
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

        Ok(format!(
            "mysql_version={}\nversion_comment={}\ncurrent_database={}\ncharacter_set_server={}",
            version,
            comment,
            if current_db.is_empty() { "(none)" } else { &current_db },
            charset,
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
        reg.register(Arc::new(HealthTool::Postgres(self.server_id.clone(), self.postgres.clone())));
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

    fn system_prompt(&self) -> String {
        let target_line = format!(
            "目标实例：{}（{}@{}:{}）",
            self.info.name, self.info.user, self.info.host, self.info.port
        );
        let rules = r#"postgres_health 指定 database 快速查连接、锁等待、事务时长与累计统计。
postgres_schema 的 action 为 databases、tables、describe，明确 database、schema 和 table。postgres_sql 使用限定 schema 的对象名，每次单条 SQL。按条件选列并 LIMIT，不依赖跨调用会话状态。
• 性能异常：在许可范围内查 pg_stat_activity 的状态、事务年龄、等待类型及 pg_blocking_pids，区分阻塞、空闲事务和执行慢。用普通 EXPLAIN 核对扫描及估算，EXPLAIN ANALYZE 会实际执行语句。按需核对表统计与维护情况。
• 变更前确认对象、同条件影响范围、锁与回退路径，执行后独立复查数据、结构或等待状态。不要根据单个慢会话直接终止连接或执行重型维护。"#;

        format_subagent_prompt(
            "PostgreSQL 数据库运维与查询子 Agent",
            &self.agent_id(),
            &target_line,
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
