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
) -> Result<PgStatus, String> {
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let status_query = r#"
        SELECT
            version() AS version,
            COALESCE(EXTRACT(EPOCH FROM (now() - pg_postmaster_start_time()))::bigint, 0) AS uptime_sec,
            (SELECT count(1)::int FROM pg_stat_activity) AS active_connections,
            current_setting('max_connections')::int AS max_connections,
            pg_size_pretty(pg_database_size(current_database())) AS database_size,
            COALESCE(
                (SELECT ROUND(
                    (sum(heap_blks_hit) * 100.0 / NULLIF(sum(heap_blks_hit) + sum(heap_blks_read), 0)), 2
                )::text || '%' FROM pg_statio_user_tables),
                '100%'
            ) AS cache_hit_ratio,
            COALESCE(d.xact_commit + d.xact_rollback, 0)::bigint AS tps,
            COALESCE(d.deadlocks, 0)::bigint AS deadlocks,
            COALESCE(d.temp_files, 0)::bigint AS temp_files,
            pg_size_pretty(COALESCE(d.temp_bytes, 0)::bigint) AS temp_bytes
        FROM pg_stat_database d
        WHERE d.datname = current_database();
    "#;

    let mut st = PgStatus::default();
    if let Ok(row) = client.query_one(status_query, &[]).await {
        st.version = row_str(&row, 0);
        let uptime_sec = row_i64(&row, 1);
        if uptime_sec > 0 {
            let d = uptime_sec / 86400;
            let h = (uptime_sec % 86400) / 3600;
            let m = (uptime_sec % 3600) / 60;
            let s = uptime_sec % 60;
            if d > 0 {
                st.uptime = format!("{}天 {}小时 {}分", d, h, m);
            } else if h > 0 {
                st.uptime = format!("{}小时 {}分 {}秒", h, m, s);
            } else {
                st.uptime = format!("{}分 {}秒", m, s);
            }
        } else {
            st.uptime = "-".to_string();
        }
        st.active_connections = row_i32(&row, 2);
        st.max_connections = row_i32(&row, 3);
        st.database_size = row_str(&row, 4);
        st.cache_hit_ratio = row_str(&row, 5);
        if st.cache_hit_ratio.is_empty() {
            st.cache_hit_ratio = "100%".to_string();
        }
        st.tps = row_i64(&row, 6);
        st.deadlocks = row_i64(&row, 7);
        st.temp_files = row_i64(&row, 8);
        st.temp_bytes = row_str(&row, 9);
    }

    Ok(st)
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
    if conn_limit > 0 {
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
