use async_trait::async_trait;
use serde_json::{json, Map, Value};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tokio_postgres::SimpleQueryMessage;

use crate::agent::approval::authorize_postgres_sql;
use crate::agent::model::ModelProfile;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::table_fmt::{format_mysql_table, sql_row_limit, MAX_SQL_ROWS};
use futures_util::TryStreamExt;
use crate::agent::tools_ssh::truncate_head_tail;
use crate::agent::AgentRuntime;
use crate::db::postgres::{quote_pg_ident, row_str, PostgresManager};

pub(super) async fn resolve_default_pg_db(postgres: &PostgresManager, server_id: &str, db_arg: &str) -> String {
    let trimmed = db_arg.trim();
    if !trimmed.is_empty() {
        return trimmed.to_string();
    }
    for conn in postgres.list_connections().await {
        if conn.get("id").and_then(|v| v.as_str()) == Some(server_id) {
            if let Some(d) = conn.get("database").and_then(|v| v.as_str()) {
                if !d.trim().is_empty() {
                    return d.trim().to_string();
                }
            }
        }
    }
    "postgres".to_string()
}

/// Read-only PostgreSQL schema inspection tool (databases, schemas/tables, describe table).
pub struct PostgresSchemaTool {
    pub server_id: String,
    pub postgres: Arc<PostgresManager>,
}

#[async_trait]
impl AgentTool for PostgresSchemaTool {
    fn name(&self) -> &str {
        "postgres_schema"
    }

    fn description(&self) -> &str {
        "Read-only PostgreSQL metadata explorer: list databases, list schemas/tables in a database, or describe a table's columns, constraints, indexes, and DDL."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["databases", "tables", "describe"],
                    "description": "Metadata action: 'databases', 'tables', or 'describe'."
                },
                "database": {
                    "type": "string",
                    "description": "Target database name (defaults to configured database or 'postgres')."
                },
                "schema": {
                    "type": "string",
                    "description": "Schema name filter (defaults to 'public' for describe; optional filter for tables)."
                },
                "table": {
                    "type": "string",
                    "description": "Table name (required for action='describe')."
                }
            },
            "required": ["action"]
        })
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments: {}", e)),
        };
        let action = args.get("action").and_then(|v| v.as_str()).unwrap_or("").trim();
        let db_name = resolve_default_pg_db(
            &self.postgres,
            &self.server_id,
            args.get("database").and_then(|v| v.as_str()).unwrap_or(""),
        )
        .await;
        let schema_arg = args.get("schema").and_then(|v| v.as_str()).unwrap_or("").trim();

        match action {
            "databases" => {
                let client = match self.postgres.get_client(&self.server_id, &db_name).await {
                    Ok(c) => c,
                    Err(e) => return ToolResult::err(e),
                };
                let rows = match client
                    .query(
                        "SELECT datname, pg_encoding_to_char(encoding) AS encoding, pg_size_pretty(pg_database_size(datname)) AS size FROM pg_database WHERE datistemplate = false ORDER BY datname",
                        &[],
                    )
                    .await
                {
                    Ok(r) => r,
                    Err(e) => return ToolResult::err(format!("Failed to list databases: {}", e)),
                };
                let list: Vec<Value> = rows
                    .iter()
                    .map(|r| {
                        json!({
                            "name": row_str(r, 0),
                            "encoding": row_str(r, 1),
                            "size": row_str(r, 2),
                        })
                    })
                    .collect();
                ToolResult::success(json!({ "databases": list }))
            }
            "tables" => {
                let client = match self.postgres.get_client(&self.server_id, &db_name).await {
                    Ok(c) => c,
                    Err(e) => return ToolResult::err(e),
                };
                let rows = if schema_arg.is_empty() {
                    client
                        .query(
                            "SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema, table_name",
                            &[],
                        )
                        .await
                } else {
                    client
                        .query(
                            "SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_schema, table_name",
                            &[&schema_arg],
                        )
                        .await
                };
                match rows {
                    Ok(rs) => {
                        let tables: Vec<Value> = rs
                            .iter()
                            .map(|r| {
                                json!({
                                    "schema": row_str(r, 0),
                                    "name": row_str(r, 1),
                                    "type": row_str(r, 2),
                                })
                            })
                            .collect();
                        ToolResult::success(json!({
                            "database": db_name,
                            "count": tables.len(),
                            "tables": tables,
                        }))
                    }
                    Err(e) => ToolResult::err(format!("Failed to list tables: {}", e)),
                }
            }
            "describe" => {
                let table = args.get("table").and_then(|v| v.as_str()).unwrap_or("").trim();
                if table.is_empty() {
                    return ToolResult::err("table is required for action='describe'");
                }
                let schema = if schema_arg.is_empty() { "public" } else { schema_arg };
                match self
                    .postgres
                    .describe_internal(&self.server_id, &db_name, schema, table)
                    .await
                {
                    Ok(desc) => ToolResult::success(serde_json::to_value(desc).unwrap_or(Value::Null)),
                    Err(e) => ToolResult::err(e),
                }
            }
            other => ToolResult::err(format!("Unsupported action: {}", other)),
        }
    }
}

/// PostgreSQL SQL execution tool gated by SQL risk classification.
pub struct PostgresSqlTool {
    pub server_id: String,
    pub postgres: Arc<PostgresManager>,
    pub runtime: Arc<AgentRuntime>,
    pub main_profile: ModelProfile,
    pub user_goal: String,
    pub plan_summary: Arc<RwLock<String>>,
}

#[async_trait]
impl AgentTool for PostgresSqlTool {
    fn name(&self) -> &str {
        "postgres_sql"
    }

    fn description(&self) -> &str {
        "Execute a PostgreSQL SQL statement against the specified database/schema. Formats result sets as a readable table (max 200 rows). Read queries run directly; writes/DDL require approval."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "sql": {
                    "type": "string",
                    "description": "SQL statement to execute."
                },
                "database": {
                    "type": "string",
                    "description": "Optional target database name."
                },
                "schema": {
                    "type": "string",
                    "description": "Optional schema search_path override for this query."
                },
                "reason": {
                    "type": "string",
                    "description": "Short explanation of why this SQL statement is needed."
                },
                "risk_self": {
                    "type": "string",
                    "enum": ["read", "modify", "danger"],
                    "description": "Self-assessed risk level."
                },
                "max_rows": {
                    "type": "integer", "minimum": 1, "maximum": MAX_SQL_ROWS,
                    "description": "Rows to display, default 200. Use SQL LIMIT to bound server work."
                },
                "timeout_sec": {
                    "type": "integer",
                    "description": "Timeout in seconds (default 30, range 5-120)."
                }
            },
            "required": ["sql"]
        })
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments: {}", e)),
        };
        let sql = args.get("sql").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if sql.is_empty() {
            return ToolResult::err("sql is required");
        }
        let db_name = resolve_default_pg_db(
            &self.postgres,
            &self.server_id,
            args.get("database").and_then(|v| v.as_str()).unwrap_or(""),
        )
        .await;
        let schema = args.get("schema").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let reason = args.get("reason").and_then(|v| v.as_str()).unwrap_or("执行 PostgreSQL 语句").trim().to_string();
        let risk_self = args.get("risk_self").and_then(|v| v.as_str()).unwrap_or("read");
        let timeout_sec = args.get("timeout_sec").and_then(|v| v.as_u64()).unwrap_or(30).clamp(5, 120);

        let plan_summary = self.plan_summary.read().map(|g| g.clone()).unwrap_or_default();
        if let Err(e) = authorize_postgres_sql(
            &self.runtime,
            &self.main_profile,
            &self.user_goal,
            &plan_summary,
            &self.server_id,
            &db_name,
            &sql,
            &reason,
            risk_self,
            ctx,
        )
        .await
        {
            return ToolResult::err(e);
        }

        if ctx.cancel.is_cancelled() {
            return ToolResult::err("SQL 执行已取消");
        }

        let client = match self.postgres.get_client(&self.server_id, &db_name).await {
            Ok(c) => c,
            Err(e) => return ToolResult::err(e),
        };

        let reset_schema = !schema.is_empty() && schema != "public";
        let effective_sql = if reset_schema {
            format!(
                "BEGIN; SET LOCAL search_path TO {}, public; {}; COMMIT;",
                quote_pg_ident(&schema),
                sql.trim_end_matches(';')
            )
        } else {
            sql.clone()
        };

        let started = Instant::now();
        let max_rows = sql_row_limit(&args);
        // Drain the response, retaining only the requested preview of the first result set.
        let query = async {
            let stream = client.simple_query_raw(&effective_sql).await?;
            futures_util::pin_mut!(stream);
            let mut columns: Vec<String> = Vec::new();
            let mut rows: Vec<Map<String, Value>> = Vec::new();
            let mut result_sets = 0;
            let mut total = 0;
            let mut affected = 0u64;
            while let Some(message) = stream.try_next().await? {
                match message {
                    SimpleQueryMessage::RowDescription(cols) => {
                        result_sets += 1;
                        if result_sets == 1 {
                            columns = cols.iter().map(|c| c.name().to_string()).collect();
                        }
                    }
                    SimpleQueryMessage::Row(row) if result_sets == 1 => {
                        total += 1;
                        if rows.len() < max_rows {
                            rows.push(columns.iter().enumerate()
                                .map(|(i, name)| (name.clone(), json!(row.get(i)))).collect());
                        }
                    }
                    SimpleQueryMessage::CommandComplete(n) => affected = affected.saturating_add(n),
                    _ => {}
                }
            }
            Ok::<_, tokio_postgres::Error>((columns, rows, total, affected, result_sets))
        };
        let result = tokio::select! {
            _ = ctx.cancel.cancelled() => Err("SQL 执行已取消，操作结果未知".to_string()),
            res = tokio::time::timeout(Duration::from_secs(timeout_sec), query) => match res {
                Ok(inner) => inner.map_err(|e| format!("SQL error: {}", e)),
                Err(_) => Err(format!("SQL timed out after {}s; verify state before retrying writes", timeout_sec)),
            },
        };
        let elapsed_ms = started.elapsed().as_millis() as u64;
        match result {
            Err(e) => {
                if reset_schema {
                    let _ = tokio::time::timeout(Duration::from_secs(5), client.batch_execute("ROLLBACK")).await;
                }
                ToolResult::err(e)
            }
            Ok((_, _, _, affected, 0)) => ToolResult::success(json!({
                "database": db_name, "affectedRows": affected, "elapsedMs": elapsed_ms,
            })),
            Ok((columns, rows, total, _, sets)) => {
                let table = format_mysql_table(&columns, &rows, total, max_rows);
                let (clipped, truncated) = truncate_head_tail(&table, 16_000);
                ToolResult::success(json!({
                    "database": db_name, "columns": columns, "rowCount": total, "shownRows": rows.len(),
                    "hasMore": total > rows.len(), "additionalResultSets": sets - 1,
                    "elapsedMs": elapsed_ms, "truncated": truncated || total > rows.len() || sets > 1,
                    "table": clipped,
                }))
            }
        }
    }
}
