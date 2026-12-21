use crate::db::postgres::codec::{quote_pg_ident, row_bool, row_i32, row_i64, row_str};
use crate::db::postgres::types::{PgDatabase, PgFunction, PgSchema, PgSequence, PgTable};
use crate::storage;
use crate::AppState;
use serde_json::{json, Value};
use tauri::State;

#[tauri::command]
pub async fn postgres_databases(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<PgDatabase>, String> {
    let client = state.postgres.get_client(&server_id, "").await?;
    let query = r#"
        SELECT 
            d.datname,
            COALESCE(pg_catalog.pg_get_userbyid(d.datdba), '') AS owner,
            COALESCE(pg_catalog.pg_encoding_to_char(d.encoding), '') AS encoding,
            COALESCE(d.datcollate, '') AS collate,
            CASE WHEN has_database_privilege(d.oid, 'CONNECT')
                 THEN pg_catalog.pg_size_pretty(pg_catalog.pg_database_size(d.oid)) END AS size,
            CASE WHEN has_database_privilege(d.oid, 'CONNECT')
                 THEN pg_catalog.pg_database_size(d.oid) END AS size_bytes
        FROM pg_catalog.pg_database d
        WHERE d.datistemplate = false
        ORDER BY d.datname ASC;
    "#;
    let rows = client.query(query, &[]).await.map_err(|e| {
        let msg = format!("获取数据库列表失败: {}", e);
        storage::log_error(format!(
            "获取 PostgreSQL 数据库列表失败 [ServerID={}]: {}",
            server_id, msg
        ));
        msg
    })?;
    let mut result = Vec::with_capacity(rows.len());
    for r in rows {
        result.push(PgDatabase {
            name: row_str(&r, 0),
            owner: row_str(&r, 1),
            encoding: row_str(&r, 2),
            collate: row_str(&r, 3),
            size: row_str(&r, 4),
            size_bytes: row_i64(&r, 5),
            table_count: 0,
        });
    }
    Ok(result)
}

#[tauri::command]
pub async fn postgres_schemas(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
) -> Result<Vec<PgSchema>, String> {
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let query = r#"
        SELECT 
            n.nspname AS schema_name,
            COALESCE(r.rolname, '') AS owner,
            COALESCE(t.table_count, 0) AS table_count,
            COALESCE(t.view_count, 0) AS view_count,
            COALESCE(p.function_count, 0) AS function_count
        FROM pg_catalog.pg_namespace n
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = n.nspowner
        LEFT JOIN (
            SELECT 
                relnamespace,
                count(1) FILTER (WHERE relkind IN ('r', 'p', 'f')) AS table_count,
                count(1) FILTER (WHERE relkind IN ('v', 'm')) AS view_count
            FROM pg_catalog.pg_class
            GROUP BY relnamespace
        ) t ON t.relnamespace = n.oid
        LEFT JOIN (
            SELECT 
                pronamespace,
                count(1) AS function_count
            FROM pg_catalog.pg_proc
            GROUP BY pronamespace
        ) p ON p.pronamespace = n.oid
        WHERE n.nspname NOT LIKE 'pg_toast%'
        ORDER BY 
            CASE WHEN n.nspname = 'public' THEN 0 ELSE 1 END,
            n.nspname ASC;
    "#;
    let rows = client.query(query, &[]).await.map_err(|e| {
        let msg = format!("获取 Schema 列表失败: {}", e);
        storage::log_error(format!(
            "获取 PostgreSQL 模式列表失败 [ServerID={}, DB={}]: {}",
            server_id, db_name, msg
        ));
        msg
    })?;
    let mut result = Vec::with_capacity(rows.len());
    for r in rows {
        result.push(PgSchema {
            name: row_str(&r, 0),
            owner: row_str(&r, 1),
            table_count: row_i32(&r, 2),
            view_count: row_i32(&r, 3),
            function_count: row_i32(&r, 4),
        });
    }
    Ok(result)
}

#[tauri::command]
pub async fn postgres_tables(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
) -> Result<Vec<PgTable>, String> {
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let query = r#"
        SELECT
            c.relname AS table_name,
            n.nspname AS schema_name,
            CASE c.relkind
                WHEN 'r' THEN 'BASE TABLE'
                WHEN 'v' THEN 'VIEW'
                WHEN 'm' THEN 'MATERIALIZED VIEW'
                WHEN 'f' THEN 'FOREIGN TABLE'
                WHEN 'p' THEN 'PARTITIONED TABLE'
                ELSE 'OTHER'
            END AS table_type,
            GREATEST(0, c.reltuples::bigint) AS row_count,
            COALESCE(pg_catalog.pg_size_pretty(pg_catalog.pg_total_relation_size(c.oid)), '') AS total_size,
            COALESCE(pg_catalog.pg_size_pretty(pg_catalog.pg_relation_size(c.oid)), '') AS table_size,
            COALESCE(pg_catalog.pg_size_pretty(pg_catalog.pg_indexes_size(c.oid)), '') AS index_size,
            COALESCE(pg_catalog.obj_description(c.oid, 'pg_class'), '') AS comment
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1
          AND c.relkind IN ('r', 'v', 'm', 'f', 'p')
        ORDER BY c.relname ASC;
    "#;
    let rows = client.query(query, &[&schema_str]).await.map_err(|e| {
        let msg = format!("获取表列表失败: {}", e);
        storage::log_error(format!(
            "获取 PostgreSQL 数据表列表失败 [ServerID={}, DB={}, Schema={}]: {}",
            server_id, db_name, schema_str, msg
        ));
        msg
    })?;
    let mut result = Vec::with_capacity(rows.len());
    for r in rows {
        result.push(PgTable {
            name: row_str(&r, 0),
            schema: row_str(&r, 1),
            table_type: row_str(&r, 2),
            row_count: row_i64(&r, 3).max(0),
            total_size: row_str(&r, 4),
            table_size: row_str(&r, 5),
            index_size: row_str(&r, 6),
            comment: row_str(&r, 7),
        });
    }
    Ok(result)
}

#[tauri::command]
pub async fn postgres_sequences(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
) -> Result<Vec<PgSequence>, String> {
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let query = r#"
        SELECT
            sequencename AS sequence_name,
            schemaname AS schema_name,
            data_type::text AS data_type,
            COALESCE(start_value, 1)::bigint AS start_value,
            COALESCE(min_value, 1)::bigint AS min_value,
            COALESCE(max_value, 0)::bigint AS max_value,
            COALESCE(increment_by, 1)::bigint AS increment,
            COALESCE(last_value, start_value, 0)::bigint AS last_value
        FROM pg_catalog.pg_sequences
        WHERE schemaname = $1
        ORDER BY sequencename ASC;
    "#;
    let rows = client
        .query(query, &[&schema_str])
        .await
        .map_err(|e| format!("获取序列列表失败: {}", e))?;
    let mut result = Vec::with_capacity(rows.len());
    for r in rows {
        let last_val = row_i64(&r, 7);
        result.push(PgSequence {
            name: row_str(&r, 0),
            schema: row_str(&r, 1),
            data_type: row_str(&r, 2),
            start_value: row_i64(&r, 3),
            min_value: row_i64(&r, 4),
            max_value: row_i64(&r, 5),
            increment: row_i64(&r, 6),
            current_value: last_val,
            last_value: last_val,
        });
    }
    Ok(result)
}

#[tauri::command]
pub async fn postgres_functions(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
) -> Result<Vec<PgFunction>, String> {
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let query = r#"
        SELECT
            p.proname AS func_name,
            n.nspname AS schema_name,
            pg_catalog.pg_get_function_result(p.oid) AS result_type,
            pg_catalog.pg_get_function_arguments(p.oid) AS arg_types,
            COALESCE(array_to_string(p.proargnames, ','), '') AS arg_names,
            l.lanname AS language,
            COALESCE(pg_catalog.pg_get_functiondef(p.oid), '') AS def,
            COALESCE(pg_catalog.obj_description(p.oid, 'pg_proc'), '') AS comment,
            p.prokind = 'p' AS is_proc
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        JOIN pg_catalog.pg_language l ON l.oid = p.prolang
        WHERE n.nspname = $1
        ORDER BY p.proname ASC;
    "#;
    let rows = client
        .query(query, &[&schema_str])
        .await
        .map_err(|e| format!("获取函数列表失败: {}", e))?;
    let mut result = Vec::with_capacity(rows.len());
    for r in rows {
        let raw_names = row_str(&r, 4);
        let arg_names: Vec<String> = if raw_names.is_empty() {
            Vec::new()
        } else {
            raw_names
                .split(',')
                .map(|s| s.trim().to_string())
                .collect()
        };
        result.push(PgFunction {
            name: row_str(&r, 0),
            schema: row_str(&r, 1),
            result_type: row_str(&r, 2),
            arg_types: row_str(&r, 3),
            arg_names,
            language: row_str(&r, 5),
            def: row_str(&r, 6),
            comment: row_str(&r, 7),
            is_proc: row_bool(&r, 8),
        });
    }
    Ok(result)
}

#[tauri::command]
pub async fn postgres_describe(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
) -> Result<Value, String> {
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let (columns, constraints, indexes, pk_map) = state
        .postgres
        .describe_internal(&server_id, &db_name, &schema_str, &table)
        .await
        .map_err(|e| {
            storage::log_error(format!(
                "PostgreSQL Describe 表结构失败 [ServerID={}, DB={}, Schema={}, Table={}]: {}",
                server_id, db_name, schema_str, table, e
            ));
            e
        })?;

    Ok(json!({
        "schema": schema_str,
        "table": table,
        "columns": columns,
        "constraints": constraints,
        "indexes": indexes,
        "primaryKeys": pk_map,
    }))
}

#[tauri::command]
pub async fn postgres_table_ddl(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    table: String,
) -> Result<String, String> {
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let (cols, constraints, indexes, _pk_map) = state
        .postgres
        .describe_internal(&server_id, &db_name, &schema_str, &table)
        .await?;

    let mut defs = Vec::with_capacity(cols.len() + constraints.len());
    for col in cols {
        let mut col_def = format!("  {} {}", quote_pg_ident(&col.name), col.data_type);
        if !col.is_nullable {
            col_def.push_str(" NOT NULL");
        }
        if !col.default_val.is_empty() {
            col_def.push_str(&format!(" DEFAULT {}", col.default_val));
        }
        defs.push(col_def);
    }

    for con in constraints {
        if !con.def.is_empty() {
            defs.push(format!(
                "  CONSTRAINT {} {}",
                quote_pg_ident(&con.name),
                con.def
            ));
        }
    }

    let mut ddl = format!(
        "CREATE TABLE {}.{} (\n{}\n);",
        quote_pg_ident(&schema_str),
        quote_pg_ident(&table),
        defs.join(",\n")
    );

    for idx in indexes {
        if !idx.is_primary && !idx.def.is_empty() {
            ddl.push_str(&format!("\n{};", idx.def));
        }
    }

    Ok(ddl)
}
