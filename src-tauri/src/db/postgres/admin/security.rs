use crate::db::postgres::codec::{
    quote_pg_ident, row_bool, row_i32, row_i64, row_str, validate_pg_privileges,
};
use crate::db::postgres::types::{PgRole, PgSession, PgStatus};
use crate::storage;
use crate::AppState;
use tauri::State;

#[tauri::command]
pub async fn postgres_sessions(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
) -> Result<Vec<PgSession>, String> {
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let query = r#"
        SELECT 
            pid,
            COALESCE(usename, '') AS user,
            COALESCE(datname, '') AS database,
            COALESCE(client_addr::text, 'local') AS client_addr,
            COALESCE(client_port, 0) AS client_port,
            COALESCE(backend_start::text, '') AS backend_start,
            COALESCE(query_start::text, '') AS query_start,
            COALESCE(state_change::text, '') AS state_change,
            COALESCE(wait_event_type, '') AS wait_event_type,
            COALESCE(wait_event, '') AS wait_event,
            COALESCE(state, 'unknown') AS state,
            COALESCE(query, '') AS query,
            COALESCE(EXTRACT(EPOCH FROM (now() - query_start))::bigint, 0) AS duration_sec
        FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
        ORDER BY 
            CASE WHEN state = 'active' THEN 0 ELSE 1 END,
            query_start DESC NULLS LAST;
    "#;
    let rows = client
        .query(query, &[])
        .await
        .map_err(|e| format!("获取会话列表失败: {}", e))?;
    let mut result = Vec::with_capacity(rows.len());
    for r in rows {
        result.push(PgSession {
            pid: row_i32(&r, 0),
            user: row_str(&r, 1),
            database: row_str(&r, 2),
            client_addr: row_str(&r, 3),
            client_port: row_i32(&r, 4),
            backend_start: row_str(&r, 5),
            query_start: row_str(&r, 6),
            state_change: row_str(&r, 7),
            wait_event_type: row_str(&r, 8),
            wait_event: row_str(&r, 9),
            state: row_str(&r, 10),
            query: row_str(&r, 11),
            duration_sec: row_i64(&r, 12),
        });
    }
    Ok(result)
}

#[tauri::command]
pub async fn postgres_kill_session(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    pid: i32,
    terminate: bool,
) -> Result<bool, String> {
    storage::log_info(format!(
        "PostgreSQL 终止会话 [ServerID={}, DB={}, PID={}, Terminate={}]",
        server_id, db_name, pid, terminate
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let func_name = if terminate {
        "pg_terminate_backend"
    } else {
        "pg_cancel_backend"
    };
    let sql = format!("SELECT {}($1)", func_name);
    let row = client.query_one(&sql, &[&pid]).await.map_err(|e| {
        let msg = format!("终止会话失败: {}", e);
        storage::log_error(format!(
            "PostgreSQL 终止会话失败 [ServerID={}, PID={}]: {}",
            server_id, pid, msg
        ));
        msg
    })?;
    Ok(row_bool(&row, 0))
}

#[tauri::command]
pub async fn postgres_status(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    light: Option<bool>,
) -> Result<PgStatus, String> {
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    if light.unwrap_or(false) {
        let row = client
            .query_one(
                "SELECT (SELECT count(*)::int FROM pg_stat_activity
                         WHERE datname = current_database() AND state = 'active'
                         AND pid <> pg_backend_pid()),
                        xact_commit + xact_rollback,
                        round(100.0 * blks_hit / nullif(blks_hit + blks_read, 0), 2)::text,
                        stats_reset::text
                 FROM pg_stat_database WHERE datname = current_database()",
                &[],
            )
            .await
            .map_err(|e| e.as_db_error().map_or_else(|| e.to_string(), |db| db.message().to_owned()))?;
        return Ok(PgStatus {
            active_connections: row.try_get(0).map_err(|e| e.to_string())?,
            transactions: row.try_get(1).map_err(|e| e.to_string())?,
            cache_hit_ratio: row_str(&row, 2),
            stats_reset: row_str(&row, 3),
            ..Default::default()
        });
    }
    let sql = r#"
        SELECT (SELECT count(*)::int FROM pg_stat_activity
                WHERE datname = current_database() AND state = 'active'
                AND pid <> pg_backend_pid()),
               d.xact_commit + d.xact_rollback,
               round(100.0 * d.blks_hit / nullif(d.blks_hit + d.blks_read, 0), 2)::text,
               pg_size_pretty(pg_database_size(current_database())),
               (clock_timestamp() - pg_postmaster_start_time())::interval(0)::text,
               current_setting('max_connections')::int, version(), d.deadlocks, d.temp_files,
               pg_size_pretty(d.temp_bytes), d.stats_reset::text
        FROM pg_stat_database d WHERE d.datname = current_database()
    "#;
    let row = client
        .query_one(sql, &[])
        .await
        .map_err(|e| e.as_db_error().map_or_else(|| e.to_string(), |db| db.message().to_owned()))?;
    Ok(PgStatus {
        active_connections: row.try_get(0).map_err(|e| e.to_string())?,
        transactions: row.try_get(1).map_err(|e| e.to_string())?,
        cache_hit_ratio: row_str(&row, 2),
        database_size: row_str(&row, 3),
        uptime: row_str(&row, 4),
        max_connections: row_i32(&row, 5),
        version: row_str(&row, 6),
        deadlocks: row_i64(&row, 7),
        temp_files: row_i64(&row, 8),
        temp_bytes: row_str(&row, 9),
        stats_reset: row_str(&row, 10),
    })
}

#[tauri::command]
pub async fn postgres_roles(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<PgRole>, String> {
    let client = state.postgres.get_client(&server_id, "postgres").await?;
    let query = r#"
        SELECT 
            r.rolname,
            r.rolsuper,
            r.rolinherit,
            r.rolcreaterole,
            r.rolcreatedb,
            r.rolcanlogin,
            r.rolreplication,
            r.rolconnlimit,
            COALESCE(r.rolvaliduntil::text, 'infinity') AS valuntil,
            ARRAY(SELECT b.rolname FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles b ON (m.roleid = b.oid) WHERE m.member = r.oid)::text AS member_of
        FROM pg_catalog.pg_roles r
        ORDER BY r.rolname ASC;
    "#;
    let rows = client
        .query(query, &[])
        .await
        .map_err(|e| format!("获取角色列表失败: {}", e))?;
    let mut result = Vec::with_capacity(rows.len());
    for r in rows {
        result.push(PgRole {
            name: row_str(&r, 0),
            is_super: row_bool(&r, 1),
            inherit: row_bool(&r, 2),
            create_role: row_bool(&r, 3),
            create_db: row_bool(&r, 4),
            can_login: row_bool(&r, 5),
            replication: row_bool(&r, 6),
            conn_limit: row_i32(&r, 7),
            valid_until: row_str(&r, 8),
            member_of: row_str(&r, 9),
        });
    }
    Ok(result)
}

#[tauri::command]
pub async fn postgres_create_role(
    state: State<'_, AppState>,
    server_id: String,
    role_name: String,
    password: String,
    super_user: bool,
    can_login: bool,
    create_db: bool,
    create_role: bool,
    conn_limit: i32,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 创建角色 [ServerID={}, Role={}, Super={}, Login={}]",
        server_id, role_name, super_user, can_login
    ));
    let client = state.postgres.get_client(&server_id, "postgres").await?;
    let mut opts = Vec::new();
    opts.push(if can_login {
        "LOGIN".to_string()
    } else {
        "NOLOGIN".to_string()
    });
    opts.push(if super_user {
        "SUPERUSER".to_string()
    } else {
        "NOSUPERUSER".to_string()
    });
    opts.push(if create_db {
        "CREATEDB".to_string()
    } else {
        "NOCREATEDB".to_string()
    });
    opts.push(if create_role {
        "CREATEROLE".to_string()
    } else {
        "NOCREATEROLE".to_string()
    });
    if conn_limit >= 0 {
        opts.push(format!("CONNECTION LIMIT {}", conn_limit));
    }
    if !password.trim().is_empty() {
        let escaped_pass = password.replace('\'', "''");
        opts.push(format!("PASSWORD '{}'", escaped_pass));
    }

    let sql = format!(
        "CREATE ROLE {} WITH {}",
        quote_pg_ident(&role_name),
        opts.join(" ")
    );
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 创建角色失败 [ServerID={}, Role={}]: {}",
                server_id, role_name, e
            ));
            e.to_string()
        })
}

#[tauri::command]
pub async fn postgres_update_role_password(
    state: State<'_, AppState>,
    server_id: String,
    role_name: String,
    new_password: String,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 修改角色密码 [ServerID={}, Role={}]",
        server_id, role_name
    ));
    let client = state.postgres.get_client(&server_id, "postgres").await?;
    let escaped_pass = new_password.replace('\'', "''");
    let sql = format!(
        "ALTER ROLE {} WITH PASSWORD '{}'",
        quote_pg_ident(&role_name),
        escaped_pass
    );
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 修改角色密码失败 [ServerID={}, Role={}]: {}",
                server_id, role_name, e
            ));
            e.to_string()
        })
}

#[tauri::command]
pub async fn postgres_drop_role(
    state: State<'_, AppState>,
    server_id: String,
    role_name: String,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 删除角色 [ServerID={}, Role={}]",
        server_id, role_name
    ));
    let client = state.postgres.get_client(&server_id, "postgres").await?;
    let sql = format!("DROP ROLE {}", quote_pg_ident(&role_name));
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 删除角色失败 [ServerID={}, Role={}]: {}",
                server_id, role_name, e
            ));
            e.to_string()
        })
}

#[tauri::command]
pub async fn postgres_grant_privileges(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    role_name: String,
    schema: String,
    table: String,
    privileges: String,
    is_grant: bool,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 权限管理 [ServerID={}, DB={}, Role={}, Schema={}, Table={}, Privs={}, IsGrant={}]",
        server_id, db_name, role_name, schema, table, privileges, is_grant
    ));
    let privs = validate_pg_privileges(&privileges)?;
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let (verb, to_from) = if is_grant {
        ("GRANT", "TO")
    } else {
        ("REVOKE", "FROM")
    };
    let target = if !table.trim().is_empty() {
        format!(
            "ON {}.{}",
            quote_pg_ident(&schema_str),
            quote_pg_ident(table.trim())
        )
    } else {
        format!("ON SCHEMA {}", quote_pg_ident(&schema_str))
    };
    let sql = format!(
        "{} {} {} {} {}",
        verb,
        privs,
        target,
        to_from,
        quote_pg_ident(&role_name)
    );
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 权限管理操作失败 [ServerID={}, Role={}]: {}",
                server_id, role_name, e
            ));
            e.to_string()
        })
}
