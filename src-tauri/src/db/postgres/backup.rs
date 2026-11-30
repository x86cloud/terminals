use crate::db::postgres::codec::{pg_sql_literal, quote_pg_ident, row_val};
use crate::db::utils::{as_string, parse_csv_records, push_csv_field};
use crate::storage;
use crate::AppState;
use futures_util::TryStreamExt;
use serde_json::{Map, Value};
use std::time::Duration;
use tauri::{AppHandle, State};
use tokio::io::{AsyncWrite, AsyncWriteExt, BufWriter};

const PG_BATCH_SIZE: usize = 500;

fn build_pg_export_query(
    schema_str: &str,
    source: &str,
    table: &str,
    sql_text: &str,
    limit: i64,
) -> String {
    if source == "table" {
        let mut q = format!(
            "SELECT * FROM {}.{}",
            quote_pg_ident(schema_str),
            quote_pg_ident(table)
        );
        if limit > 0 {
            q.push_str(&format!(" LIMIT {}", limit));
        }
        q
    } else {
        let q = sql_text.trim().trim_end_matches(';').trim();
        if limit > 0 && !q.to_uppercase().contains("LIMIT") {
            format!("{} LIMIT {}", q, limit)
        } else {
            q.to_string()
        }
    }
}

async fn stream_pg_export<W: AsyncWrite + Unpin>(
    client: &tokio_postgres::Client,
    schema_str: &str,
    mode: &str,
    table: &str,
    query: &str,
    writer: &mut W,
) -> Result<(), String> {
    let stmt = tokio::time::timeout(Duration::from_secs(600), client.prepare(query))
        .await
        .map_err(|_| "导出查询超时".to_string())?
        .map_err(|e| e.to_string())?;
    let columns: Vec<String> = stmt.columns().iter().map(|c| c.name().to_string()).collect();

    let target_table = if table.trim().is_empty() {
        "export_data"
    } else {
        table.trim()
    };
    let qualified = format!(
        "{}.{}",
        quote_pg_ident(schema_str),
        quote_pg_ident(target_table)
    );
    let col_header = columns
        .iter()
        .map(|c| quote_pg_ident(c))
        .collect::<Vec<_>>()
        .join(", ");

    match mode {
        "sql" => {
            let hdr = format!("-- Exported data for table {}\nBEGIN;\n\n", qualified);
            writer
                .write_all(hdr.as_bytes())
                .await
                .map_err(|e| e.to_string())?;
        }
        "json" => {
            writer.write_all(b"[\n").await.map_err(|e| e.to_string())?;
        }
        _ => {
            let mut line = String::new();
            for (i, c) in columns.iter().enumerate() {
                if i > 0 {
                    line.push(',');
                }
                push_csv_field(&mut line, c);
            }
            line.push('\n');
            writer
                .write_all(line.as_bytes())
                .await
                .map_err(|e| e.to_string())?;
        }
    }

    let stream = client
        .query_raw(&stmt, std::iter::empty::<&str>())
        .await
        .map_err(|e| e.to_string())?;
    futures_util::pin_mut!(stream);

    let mut count = 0usize;
    let mut sql_batch: Vec<String> = Vec::with_capacity(PG_BATCH_SIZE);
    let mut line_buf = String::with_capacity(256);

    while let Some(r) = stream.try_next().await.map_err(|e| e.to_string())? {
        match mode {
            "sql" => {
                let vals: Vec<String> = (0..columns.len())
                    .map(|i| pg_sql_literal(&row_val(&r, i)))
                    .collect();
                sql_batch.push(format!("({})", vals.join(", ")));
                if sql_batch.len() >= PG_BATCH_SIZE {
                    let s = format!(
                        "INSERT INTO {} ({}) VALUES {};\n",
                        qualified,
                        col_header,
                        sql_batch.join(", ")
                    );
                    writer
                        .write_all(s.as_bytes())
                        .await
                        .map_err(|e| e.to_string())?;
                    sql_batch.clear();
                }
            }
            "json" => {
                let mut row_map = Map::with_capacity(columns.len());
                for (i, col) in columns.iter().enumerate() {
                    row_map.insert(col.clone(), row_val(&r, i));
                }
                if count > 0 {
                    writer.write_all(b",\n").await.map_err(|e| e.to_string())?;
                }
                let item = serde_json::to_string(&row_map).map_err(|e| e.to_string())?;
                writer
                    .write_all(item.as_bytes())
                    .await
                    .map_err(|e| e.to_string())?;
            }
            _ => {
                line_buf.clear();
                for (i, _) in columns.iter().enumerate() {
                    if i > 0 {
                        line_buf.push(',');
                    }
                    let s = as_string(Some(&row_val(&r, i)));
                    push_csv_field(&mut line_buf, &s);
                }
                line_buf.push('\n');
                writer
                    .write_all(line_buf.as_bytes())
                    .await
                    .map_err(|e| e.to_string())?;
            }
        }
        count += 1;
    }

    match mode {
        "sql" => {
            if !sql_batch.is_empty() {
                let s = format!(
                    "INSERT INTO {} ({}) VALUES {};\n",
                    qualified,
                    col_header,
                    sql_batch.join(", ")
                );
                writer
                    .write_all(s.as_bytes())
                    .await
                    .map_err(|e| e.to_string())?;
            }
            writer
                .write_all(b"\nCOMMIT;\n")
                .await
                .map_err(|e| e.to_string())?;
        }
        "json" => {
            writer.write_all(b"\n]\n").await.map_err(|e| e.to_string())?;
        }
        _ => {}
    }

    writer.flush().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn postgres_export(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    mode: String,
    source: String,
    table: String,
    sql_text: String,
    limit: i64,
) -> Result<String, String> {
    storage::log_info(format!(
        "PostgreSQL 导出数据 [ServerID={}, DB={}, Schema={}, Mode={}, Table={}]",
        server_id, db_name, schema, mode, table
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let query = build_pg_export_query(&schema_str, &source, &table, &sql_text, limit);
    let mut buf = Vec::new();
    stream_pg_export(&client, &schema_str, &mode, &table, &query, &mut buf).await?;
    String::from_utf8(buf).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn postgres_export_to_file(
    _app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    mode: String,
    source: String,
    table: String,
    sql_text: String,
    limit: i64,
) -> Result<String, String> {
    storage::log_info(format!(
        "PostgreSQL 导出至文件 [ServerID={}, DB={}, Schema={}, Mode={}, Table={}]",
        server_id, db_name, schema, mode, table
    ));
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };
    let ext = match mode.as_str() {
        "json" => ".json",
        "sql" => ".sql",
        _ => ".csv",
    };
    let default_name = if source == "table" {
        format!("{}_{}_{}{}", db_name, schema_str, table, ext)
    } else {
        format!("{}_query_export{}", db_name, ext)
    };

    let picked = rfd::AsyncFileDialog::new()
        .set_title("保存导出文件")
        .set_file_name(&default_name)
        .save_file()
        .await;
    let Some(file) = picked else {
        return Ok(String::new());
    };
    let path = file.path().to_string_lossy().to_string();

    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let query = build_pg_export_query(&schema_str, &source, &table, &sql_text, limit);
    let f = tokio::fs::File::create(&path)
        .await
        .map_err(|e| e.to_string())?;
    let mut writer = BufWriter::with_capacity(64 * 1024, f);
    stream_pg_export(&client, &schema_str, &mode, &table, &query, &mut writer).await?;
    Ok(path)
}

async fn exec_pg_batched_inserts(
    client: &tokio_postgres::Client,
    schema_str: &str,
    table: &str,
    quoted_cols: &[String],
    rows: Vec<Vec<String>>,
) -> Result<usize, String> {
    if rows.is_empty() {
        return Ok(0);
    }
    let qualified = format!(
        "{}.{}",
        quote_pg_ident(schema_str),
        quote_pg_ident(table)
    );
    client
        .batch_execute("BEGIN")
        .await
        .map_err(|e| e.to_string())?;
    let mut count = 0usize;
    for chunk in rows.chunks(PG_BATCH_SIZE) {
        let values_list: Vec<String> = chunk
            .iter()
            .map(|r| format!("({})", r.join(", ")))
            .collect();
        let sql = format!(
            "INSERT INTO {} ({}) VALUES {}",
            qualified,
            quoted_cols.join(", "),
            values_list.join(", ")
        );
        if let Err(e) = client.execute(&sql, &[]).await {
            let _ = client.batch_execute("ROLLBACK").await;
            return Err(format!("批量插入失败: {}", e));
        }
        count += chunk.len();
    }
    client
        .batch_execute("COMMIT")
        .await
        .map_err(|e| e.to_string())?;
    Ok(count)
}

#[tauri::command]
pub async fn postgres_import(
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    mode: String,
    table: String,
    content: String,
) -> Result<String, String> {
    storage::log_info(format!(
        "PostgreSQL 导入数据 [ServerID={}, DB={}, Schema={}, Mode={}, Table={}, Bytes={}]",
        server_id,
        db_name,
        schema,
        mode,
        table,
        content.len()
    ));
    let client = state.postgres.get_client(&server_id, &db_name).await?;
    let schema_str = if schema.trim().is_empty() {
        state.postgres.default_schema(&server_id).await
    } else {
        schema.trim().to_string()
    };

    if mode == "sql" {
        client
            .batch_execute(&content)
            .await
            .map_err(|e| e.to_string())?;
        return Ok("SQL 执行成功".to_string());
    }

    if mode == "csv" {
        let records = parse_csv_records(&content);
        if records.is_empty() {
            return Err("解析 CSV 表头失败: 空文件".to_string());
        }
        let headers = &records[0];
        let quoted_cols: Vec<String> = headers.iter().map(|h| quote_pg_ident(h.trim())).collect();
        let mut rows = Vec::with_capacity(records.len().saturating_sub(1));
        for record in records.iter().skip(1) {
            let mut val_literals = Vec::with_capacity(headers.len());
            for j in 0..headers.len() {
                if let Some(val) = record.get(j) {
                    if val.is_empty() || val.eq_ignore_ascii_case("NULL") {
                        val_literals.push("NULL".to_string());
                    } else {
                        val_literals.push(format!("'{}'", val.replace('\'', "''")));
                    }
                } else {
                    val_literals.push("NULL".to_string());
                }
            }
            rows.push(val_literals);
        }
        let count =
            exec_pg_batched_inserts(&client, &schema_str, &table, &quoted_cols, rows).await?;
        return Ok(format!("CSV 导入成功，共写入 {} 条记录", count));
    }

    if mode == "json" {
        let records: Vec<Map<String, Value>> =
            serde_json::from_str(&content).map_err(|e| format!("JSON 解析失败: {}", e))?;
        if records.is_empty() {
            return Ok("JSON 文件无有效数据".to_string());
        }
        let cols: Vec<String> = records[0].keys().cloned().collect();
        let quoted_cols: Vec<String> = cols.iter().map(|c| quote_pg_ident(c)).collect();
        let mut rows = Vec::with_capacity(records.len());
        for rec in records {
            let val_literals: Vec<String> = cols
                .iter()
                .map(|c| pg_sql_literal(rec.get(c).unwrap_or(&Value::Null)))
                .collect();
            rows.push(val_literals);
        }
        let count =
            exec_pg_batched_inserts(&client, &schema_str, &table, &quoted_cols, rows).await?;
        return Ok(format!("JSON 导入成功，共写入 {} 条记录", count));
    }

    Err(format!("不支持的导入模式: {}", mode))
}

#[tauri::command]
pub async fn postgres_import_from_file(
    _app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    db_name: String,
    schema: String,
    mode: String,
    table: String,
) -> Result<String, String> {
    storage::log_info(format!(
        "PostgreSQL 从文件导入 [ServerID={}, DB={}, Schema={}, Mode={}, Table={}]",
        server_id, db_name, schema, mode, table
    ));
    let picked = rfd::AsyncFileDialog::new()
        .set_title("选择要导入的文件")
        .pick_file()
        .await;
    let Some(file) = picked else {
        return Ok(String::new());
    };
    let data = tokio::fs::read_to_string(file.path())
        .await
        .map_err(|e| e.to_string())?;
    match mode.as_str() {
        "csv" | "sql" | "json" => {
            postgres_import(state, server_id, db_name, schema, mode, table, data).await
        }
        _ => Err(format!("不支持的导入格式: {}", mode)),
    }
}
