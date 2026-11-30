use crate::db::postgres::codec::quote_pg_ident;
use crate::storage;
use crate::AppState;
use tauri::State;

#[tauri::command]
pub async fn postgres_create_database(
    state: State<'_, AppState>,
    server_id: String,
    name: String,
    owner: String,
    encoding: String,
    template: String,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 创建数据库 [ServerID={}, Name={}, Owner={}, Encoding={}]",
        server_id, name, owner, encoding
    ));
    let client = state.postgres.get_client(&server_id, "postgres").await?;
    let mut sql = format!("CREATE DATABASE {}", quote_pg_ident(&name));
    let mut opts = Vec::new();
    if !owner.trim().is_empty() {
        opts.push(format!("OWNER = {}", quote_pg_ident(owner.trim())));
    }
    if !encoding.trim().is_empty() {
        opts.push(format!(
            "ENCODING = '{}'",
            encoding.trim().replace('\'', "''")
        ));
    }
    if !template.trim().is_empty() {
        opts.push(format!("TEMPLATE = {}", quote_pg_ident(template.trim())));
    }
    if !opts.is_empty() {
        sql.push_str(" WITH ");
        sql.push_str(&opts.join(" "));
    }
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 创建数据库失败 [ServerID={}, Name={}]: {}",
                server_id, name, e
            ));
            e.to_string()
        })
}

#[tauri::command]
pub async fn postgres_drop_database(
    state: State<'_, AppState>,
    server_id: String,
    name: String,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 删除数据库 [ServerID={}, Name={}]",
        server_id, name
    ));
    let client = state.postgres.get_client(&server_id, "postgres").await?;
    let sql = format!("DROP DATABASE {}", quote_pg_ident(&name));
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 删除数据库失败 [ServerID={}, Name={}]: {}",
                server_id, name, e
            ));
            e.to_string()
        })
}

#[tauri::command]
pub async fn postgres_create_schema(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    owner: String,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 创建模式 [ServerID={}, DB={}, Schema={}, Owner={}]",
        server_id, db_name, schema, owner
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let mut sql = format!("CREATE SCHEMA {}", quote_pg_ident(&schema));
    if !owner.trim().is_empty() {
        sql.push_str(&format!(" AUTHORIZATION {}", quote_pg_ident(owner.trim())));
    }
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 创建模式失败 [ServerID={}, DB={}, Schema={}]: {}",
                server_id, db_name, schema, e
            ));
            e.to_string()
        })
}

#[tauri::command]
pub async fn postgres_drop_schema(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    cascade: bool,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 删除模式 [ServerID={}, DB={}, Schema={}, Cascade={}]",
        server_id, db_name, schema, cascade
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let mut sql = format!("DROP SCHEMA {}", quote_pg_ident(&schema));
    if cascade {
        sql.push_str(" CASCADE");
    }
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 删除模式失败 [ServerID={}, DB={}, Schema={}]: {}",
                server_id, db_name, schema, e
            ));
            e.to_string()
        })
}

#[tauri::command]
pub async fn postgres_create_table(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
    defs: String,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 创建数据表 [ServerID={}, DB={}, Schema={}, Table={}]",
        server_id, db_name, schema, table
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let sql = format!(
        "CREATE TABLE {}.{}(\n{}\n);",
        quote_pg_ident(&schema_str),
        quote_pg_ident(&table),
        defs
    );
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 创建数据表失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
                server_id, db_name, schema_str, table, e
            ));
            e.to_string()
        })
}

#[tauri::command]
pub async fn postgres_drop_table(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
    cascade: bool,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 删除数据表 [ServerID={}, DB={}, Schema={}, Table={}, Cascade={}]",
        server_id, db_name, schema, table, cascade
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let mut sql = format!(
        "DROP TABLE {}.{}",
        quote_pg_ident(&schema_str),
        quote_pg_ident(&table)
    );
    if cascade {
        sql.push_str(" CASCADE");
    }
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 删除数据表失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
                server_id, db_name, schema_str, table, e
            ));
            e.to_string()
        })
}

#[tauri::command]
pub async fn postgres_truncate_table(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
    restart_identity: bool,
    cascade: bool,
) -> Result<(), String> {
    storage::log_info(format!(
        "PostgreSQL 清空数据表 [ServerID={}, DB={}, Schema={}, Table={}]",
        server_id, db_name, schema, table
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let mut sql = format!(
        "TRUNCATE TABLE {}.{}",
        quote_pg_ident(&schema_str),
        quote_pg_ident(&table)
    );
    if restart_identity {
        sql.push_str(" RESTART IDENTITY");
    }
    if cascade {
        sql.push_str(" CASCADE");
    }
    client
        .execute(&sql, &[])
        .await
        .map(|_| ())
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL 清空数据表失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
                server_id, db_name, schema_str, table, e
            ));
            e.to_string()
        })
}
