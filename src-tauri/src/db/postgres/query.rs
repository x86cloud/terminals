use crate::core::ServerConfig;
use crate::db::postgres::codec::{pg_sql_literal, quote_pg_ident, row_i64, row_str, row_val};
use crate::db::postgres::manager::PostgresManager;
use crate::db::postgres::types::PostgresQueryResult;
use crate::storage;
use crate::AppState;
use futures_util::TryStreamExt;
use serde_json::{Map, Value};
use std::time::{Duration, Instant};
use tauri::State;

const MAX_QUERY_ROWS: usize = 10_000;

#[tauri::command]
pub async fn postgres_test_connection(cfg: ServerConfig) -> Result<Value, String> {
    storage::log_info(format!(
        "测试 PostgreSQL 连通性: 主机={}:{}, 用户={}",
        cfg.host, cfg.port, cfg.username
    ));
    let mgr = PostgresManager::new();
    mgr.test_connection(cfg.clone()).await.map_err(|e| {
        storage::log_error(format!(
            "测试 PostgreSQL 连通性失败 [主机={}:{}]: {}",
            cfg.host, cfg.port, e
        ));
        e
    })
}

#[tauri::command]
pub async fn postgres_connect(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    server_id: String,
) -> Result<bool, String> {
    let cfg = state.store.get(&server_id).ok_or_else(|| {
        storage::log_error(format!(
            "PostgreSQL 连接失败: 服务器配置不存在 [ServerID={}]",
            server_id
        ));
        "服务器配置不存在".to_string()
    })?;
    storage::log_info(format!(
        "正在发起 PostgreSQL 连接: ServerID={}, 名称={}, 主机={}:{}, 用户={}",
        cfg.id, cfg.name, cfg.host, cfg.port, cfg.username
    ));
    match state
        .postgres
        .connect_ex_with_app(cfg.clone(), Some(app.clone()))
        .await
    {
        Ok(ok) => {
            storage::log_info(format!(
                "PostgreSQL 连接成功: ServerID={}, 主机={}:{}",
                server_id, cfg.host, cfg.port
            ));
            state
                .agent
                .emit_subagents_sync(&app, &state.conn_managers())
                .await;
            Ok(ok)
        }
        Err(e) => {
            storage::log_error(format!(
                "PostgreSQL 连接失败 [ServerID={}, 主机={}:{}]: {}",
                server_id, cfg.host, cfg.port, e
            ));
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn postgres_close(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    server_id: String,
) -> Result<(), String> {
    storage::log_info(format!("关闭 PostgreSQL 连接: ServerID={}", server_id));
    state.postgres.close(&server_id).await;
    state
        .agent
        .on_proto_disconnected(&app, "postgres", &server_id)
        .await;
    state
        .agent
        .emit_subagents_sync(&app, &state.conn_managers())
        .await;
    Ok(())
}

#[tauri::command]
pub async fn postgres_select(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
    limit: i64,
    offset: i64,
    sort_col: String,
    sort_order: String,
    where_clause: String,
) -> Result<PostgresQueryResult, String> {
    let start = Instant::now();
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let lim = if limit <= 0 {
        100
    } else if limit > 2000 {
        2000
    } else {
        limit
    };
    let off = if offset < 0 { 0 } else { offset };

    let mut sql = format!(
        "SELECT * FROM {}.{}",
        quote_pg_ident(&schema_str),
        quote_pg_ident(&table)
    );
    if !where_clause.trim().is_empty() {
        sql.push_str(&format!(" WHERE {}", where_clause));
    }
    if !sort_col.trim().is_empty() {
        let order = if sort_order.trim().eq_ignore_ascii_case("DESC") {
            "DESC"
        } else {
            "ASC"
        };
        sql.push_str(&format!(
            " ORDER BY {} {}",
            quote_pg_ident(sort_col.trim()),
            order
        ));
    }
    sql.push_str(&format!(" LIMIT {} OFFSET {}", lim, off));

    let stmt = tokio::time::timeout(Duration::from_secs(30), client.prepare(&sql))
        .await
        .map_err(|_| "PostgreSQL 查询超时".to_string())?
        .map_err(|e| {
            let msg = e.to_string();
            storage::log_error(format!(
                "PostgreSQL 查询表数据失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
                server_id, db_name, schema_str, table, msg
            ));
            msg
        })?;

    let columns: Vec<String> = stmt.columns().iter().map(|c| c.name().to_string()).collect();
    let column_types: Vec<String> = stmt
        .columns()
        .iter()
        .map(|c| format!("oid:{}", c.type_().oid()))
        .collect();

    let rows = tokio::time::timeout(Duration::from_secs(30), client.query(&stmt, &[]))
        .await
        .map_err(|_| "PostgreSQL 查询超时".to_string())?
        .map_err(|e| {
            let msg = e.to_string();
            storage::log_error(format!(
                "PostgreSQL 查询表数据失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
                server_id, db_name, schema_str, table, msg
            ));
            msg
        })?;

    let mut row_data = Vec::with_capacity(rows.len());
    for r in rows {
        let mut row_map = Map::with_capacity(columns.len());
        for (i, col) in columns.iter().enumerate() {
            row_map.insert(col.clone(), row_val(&r, i));
        }
        row_data.push(row_map);
    }

    Ok(PostgresQueryResult {
        columns,
        column_types,
        affected: row_data.len() as i64,
        rows: row_data,
        duration_ms: start.elapsed().as_millis() as i64,
        error: String::new(),
    })
}

#[tauri::command]
pub async fn postgres_count(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
    where_clause: String,
) -> Result<i64, String> {
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let mut sql = format!(
        "SELECT count(1) FROM {}.{}",
        quote_pg_ident(&schema_str),
        quote_pg_ident(&table)
    );
    if !where_clause.trim().is_empty() {
        sql.push_str(&format!(" WHERE {}", where_clause));
    }
    let row = client.query_one(&sql, &[]).await.map_err(|e| {
        let msg = e.to_string();
        storage::log_error(format!(
            "PostgreSQL 统计记录数失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
            server_id, db_name, schema_str, table, msg
        ));
        msg
    })?;
    Ok(row_i64(&row, 0))
}

#[tauri::command]
pub async fn postgres_insert(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
    columns: Vec<String>,
    values: Vec<Value>,
) -> Result<i64, String> {
    if columns.is_empty() {
        return Err("插入字段不能为空".to_string());
    }
    storage::log_info(format!(
        "PostgreSQL 插入数据 [ServerID={}, DB={}, Schema={}, Table={}, Cols={:?}]",
        server_id, db_name, schema, table, columns
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let quoted_cols: Vec<String> = columns.iter().map(|c| quote_pg_ident(c)).collect();
    let val_literals: Vec<String> = values.iter().map(pg_sql_literal).collect();

    let sql = format!(
        "INSERT INTO {}.{} ({}) VALUES ({})",
        quote_pg_ident(&schema_str),
        quote_pg_ident(&table),
        quoted_cols.join(", "),
        val_literals.join(", ")
    );

    let affected = client.execute(&sql, &[]).await.map_err(|e| {
        let msg = format!("插入数据失败: {}", e);
        storage::log_error(format!(
            "PostgreSQL 插入数据失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
            server_id, db_name, schema_str, table, msg
        ));
        msg
    })?;
    Ok(affected as i64)
}

#[tauri::command]
pub async fn postgres_update(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
    set_cols: Vec<String>,
    set_vals: Vec<Value>,
    where_cols: Vec<String>,
    where_vals: Vec<Value>,
) -> Result<i64, String> {
    if set_cols.is_empty() {
        return Err("更新字段不能为空".to_string());
    }
    storage::log_info(format!(
        "PostgreSQL 更新数据 [ServerID={}, DB={}, Schema={}, Table={}, SetCols={:?}, WhereCols={:?}]",
        server_id, db_name, schema, table, set_cols, where_cols
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };

    let mut set_clauses = Vec::with_capacity(set_cols.len());
    for (i, c) in set_cols.iter().enumerate() {
        let v = set_vals.get(i).unwrap_or(&Value::Null);
        set_clauses.push(format!("{} = {}", quote_pg_ident(c), pg_sql_literal(v)));
    }

    let mut where_clauses = Vec::with_capacity(where_cols.len());
    for (i, c) in where_cols.iter().enumerate() {
        let v = where_vals.get(i).unwrap_or(&Value::Null);
        if v.is_null() {
            where_clauses.push(format!("{} IS NULL", quote_pg_ident(c)));
        } else {
            where_clauses.push(format!("{} = {}", quote_pg_ident(c), pg_sql_literal(v)));
        }
    }
    if where_clauses.is_empty() {
        return Err("为防止全表更新，必须指定更新条件".to_string());
    }

    let sql = format!(
        "UPDATE {}.{} SET {} WHERE {}",
        quote_pg_ident(&schema_str),
        quote_pg_ident(&table),
        set_clauses.join(", "),
        where_clauses.join(" AND ")
    );

    let affected = client.execute(&sql, &[]).await.map_err(|e| {
        let msg = format!("更新数据失败: {}", e);
        storage::log_error(format!(
            "PostgreSQL 更新数据失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
            server_id, db_name, schema_str, table, msg
        ));
        msg
    })?;
    Ok(affected as i64)
}

#[tauri::command]
pub async fn postgres_delete(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
    where_cols: Vec<String>,
    where_vals: Vec<Value>,
) -> Result<i64, String> {
    storage::log_info(format!(
        "PostgreSQL 删除数据 [ServerID={}, DB={}, Schema={}, Table={}, WhereCols={:?}]",
        server_id, db_name, schema, table, where_cols
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };

    let mut where_clauses = Vec::with_capacity(where_cols.len());
    for (i, c) in where_cols.iter().enumerate() {
        let v = where_vals.get(i).unwrap_or(&Value::Null);
        if v.is_null() {
            where_clauses.push(format!("{} IS NULL", quote_pg_ident(c)));
        } else {
            where_clauses.push(format!("{} = {}", quote_pg_ident(c), pg_sql_literal(v)));
        }
    }
    if where_clauses.is_empty() {
        return Err("为防止全表删除，必须指定删除条件".to_string());
    }

    let sql = format!(
        "DELETE FROM {}.{} WHERE {}",
        quote_pg_ident(&schema_str),
        quote_pg_ident(&table),
        where_clauses.join(" AND ")
    );

    let affected = client.execute(&sql, &[]).await.map_err(|e| {
        let msg = format!("删除数据失败: {}", e);
        storage::log_error(format!(
            "PostgreSQL 删除数据失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
            server_id, db_name, schema_str, table, msg
        ));
        msg
    })?;
    Ok(affected as i64)
}

#[tauri::command]
pub async fn postgres_run(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    sql_text: String,
) -> Result<PostgresQueryResult, String> {
    storage::log_info(format!(
        "PostgreSQL 执行 SQL [ServerID={}, DB={}, SQL={}]",
        server_id, db_name, sql_text
    ));
    let start = Instant::now();
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let trimmed = sql_text.trim();

    let stmt = match tokio::time::timeout(Duration::from_secs(60), client.prepare(trimmed)).await {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => {
            let msg = e.to_string();
            storage::log_error(format!(
                "PostgreSQL 执行 SQL 失败 [ServerID={}, DB={}]: {}",
                server_id, db_name, msg
            ));
            return Err(msg);
        }
        Err(_) => return Err("PostgreSQL 执行超时".to_string()),
    };

    if !stmt.columns().is_empty() {
        let columns: Vec<String> = stmt.columns().iter().map(|c| c.name().to_string()).collect();
        let fut = async {
            let stream = client
                .query_raw(&stmt, std::iter::empty::<&str>())
                .await?;
            futures_util::pin_mut!(stream);
            let mut row_data = Vec::new();
            while let Some(r) = stream.try_next().await? {
                if row_data.len() >= MAX_QUERY_ROWS {
                    break;
                }
                let mut row_map = Map::with_capacity(columns.len());
                for (i, col) in columns.iter().enumerate() {
                    row_map.insert(col.clone(), row_val(&r, i));
                }
                row_data.push(row_map);
            }
            Ok::<Vec<Map<String, Value>>, tokio_postgres::Error>(row_data)
        };

        let row_data = tokio::time::timeout(Duration::from_secs(60), fut)
            .await
            .map_err(|_| "PostgreSQL 查询超时".to_string())?
            .map_err(|e| {
                let msg = e.to_string();
                storage::log_error(format!(
                    "PostgreSQL 执行 SQL 失败 [ServerID={}, DB={}]: {}",
                    server_id, db_name, msg
                ));
                msg
            })?;

        return Ok(PostgresQueryResult {
            columns,
            column_types: Vec::new(),
            affected: row_data.len() as i64,
            rows: row_data,
            duration_ms: start.elapsed().as_millis() as i64,
            error: String::new(),
        });
    }

    let affected = tokio::time::timeout(Duration::from_secs(60), client.execute(&stmt, &[]))
        .await
        .map_err(|_| "PostgreSQL 执行超时".to_string())?
        .map_err(|e| {
            let msg = e.to_string();
            storage::log_error(format!(
                "PostgreSQL 执行 SQL 失败 [ServerID={}, DB={}]: {}",
                server_id, db_name, msg
            ));
            msg
        })?;

    Ok(PostgresQueryResult {
        columns: Vec::new(),
        column_types: Vec::new(),
        rows: Vec::new(),
        affected: affected as i64,
        duration_ms: start.elapsed().as_millis() as i64,
        error: String::new(),
    })
}

#[tauri::command]
pub async fn postgres_explain(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    sql_text: String,
    analyze: bool,
    buffers: bool,
    verbose: bool,
) -> Result<String, String> {
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let mut opts = vec!["FORMAT JSON"];
    if analyze {
        opts.push("ANALYZE true");
    }
    if buffers {
        opts.push("BUFFERS true");
    }
    if verbose {
        opts.push("VERBOSE true");
    }
    let explain_sql = format!("EXPLAIN ({}) {}", opts.join(", "), sql_text);
    let row = client
        .query_one(&explain_sql, &[])
        .await
        .map_err(|e| format!("执行 EXPLAIN 失败: {}", e))?;
    Ok(row_str(&row, 0))
}
