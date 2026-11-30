use crate::db::mysql::manager::MysqlManager;
use crate::db::mysql::types::{
    build_export_query, format_sql_value, json_to_mysql_val, mysql_val_to_json, quote_ident,
    split_sql_statements, truncate_str,
};
use crate::db::utils::{as_string, parse_csv_records, push_csv_field, write_csv_string};
use futures_util::TryStreamExt;
use mysql_async::prelude::*;
use mysql_async::{Params, Value as MyVal};
use serde_json::{Map, Value};
use std::time::Duration;
use tokio::io::{AsyncWrite, AsyncWriteExt};

const EXPORT_BATCH_SIZE: usize = 500;

impl MysqlManager {
    pub async fn export_csv(
        &self,
        id: &str,
        db: &str,
        source: &str,
        table: &str,
        sql_text: &str,
        limit: i64,
    ) -> Result<String, String> {
        let query = build_export_query(source, table, sql_text, limit)?;
        let max_rows = if limit > 0 { limit as usize } else { 0 };
        let (cols, rows) = self
            .query_ex_with_timeout_limit(id, db, &query, Duration::from_secs(600), max_rows)
            .await?;
        Ok(write_csv_string(&cols, &rows))
    }

    pub async fn export_sql(
        &self,
        id: &str,
        db: &str,
        source: &str,
        table: &str,
        sql_text: &str,
        limit: i64,
    ) -> Result<String, String> {
        let mut buf = Vec::new();
        self.stream_export_to_writer(id, db, "sql", source, table, sql_text, limit, &mut buf)
            .await?;
        String::from_utf8(buf).map_err(|e| e.to_string())
    }

    pub async fn export_json(
        &self,
        id: &str,
        db: &str,
        source: &str,
        table: &str,
        sql_text: &str,
        limit: i64,
    ) -> Result<String, String> {
        let query = build_export_query(source, table, sql_text, limit)?;
        let max_rows = if limit > 0 { limit as usize } else { 0 };
        let (_cols, rows) = self
            .query_ex_with_timeout_limit(id, db, &query, Duration::from_secs(600), max_rows)
            .await?;
        serde_json::to_string_pretty(&rows).map_err(|e| e.to_string())
    }

    pub async fn export(
        &self,
        id: &str,
        db: &str,
        mode: &str,
        source: &str,
        table: &str,
        sql_text: &str,
        limit: i64,
    ) -> Result<String, String> {
        match mode {
            "json" => self.export_json(id, db, source, table, sql_text, limit).await,
            "sql" => self.export_sql(id, db, source, table, sql_text, limit).await,
            "csv" => self.export_csv(id, db, source, table, sql_text, limit).await,
            _ => Err(format!("不支持的导出模式: {}", mode)),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn stream_export_to_writer<W: AsyncWrite + Unpin>(
        &self,
        id: &str,
        db: &str,
        mode: &str,
        source: &str,
        table: &str,
        sql_text: &str,
        limit: i64,
        writer: &mut W,
    ) -> Result<(), String> {
        if !matches!(mode, "csv" | "sql" | "json") {
            return Err(format!("不支持的导出模式: {}", mode));
        }
        let query = build_export_query(source, table, sql_text, limit)?;
        let max_rows = if limit > 0 { limit as usize } else { 0 };
        let (mc, mut conn) = self.get_conn_with_db(id, db).await?;
        let mut result = match conn.query_iter(&query).await {
            Ok(r) => r,
            Err(e) => {
                self.handle_op_error(&mc, &e).await;
                return Err(e.to_string());
            }
        };

        let cols: Vec<String> = result
            .columns_ref()
            .iter()
            .map(|c| c.name_str().into_owned())
            .collect();

        let target_table = if table.trim().is_empty() {
            "export_data"
        } else {
            table.trim()
        };
        let quoted_target = quote_ident(target_table);
        let col_header = cols
            .iter()
            .map(|c| quote_ident(c))
            .collect::<Vec<_>>()
            .join(", ");

        match mode {
            "csv" => {
                let mut line = String::new();
                for (i, c) in cols.iter().enumerate() {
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
            "sql" => {
                let header = format!(
                    "-- Exported data for table {}\nSET FOREIGN_KEY_CHECKS=0;\n\n",
                    quoted_target
                );
                writer
                    .write_all(header.as_bytes())
                    .await
                    .map_err(|e| e.to_string())?;
            }
            "json" => {
                writer.write_all(b"[\n").await.map_err(|e| e.to_string())?;
            }
            _ => {}
        }

        let mut count = 0usize;
        let mut sql_batch: Vec<String> = Vec::with_capacity(EXPORT_BATCH_SIZE);
        let mut line_buf = String::with_capacity(256);

        if let Some(mut stream) = result.stream::<mysql_async::Row>().await.map_err(|e| e.to_string())? {
            while let Some(row) = stream.try_next().await.map_err(|e| e.to_string())? {
                if max_rows > 0 && count >= max_rows {
                    break;
                }
                match mode {
                    "csv" => {
                        line_buf.clear();
                        for (i, _) in cols.iter().enumerate() {
                            if i > 0 {
                                line_buf.push(',');
                            }
                            let val = row.as_ref(i).map(mysql_val_to_json).unwrap_or(Value::Null);
                            let s = as_string(Some(&val));
                            push_csv_field(&mut line_buf, &s);
                        }
                        line_buf.push('\n');
                        writer
                            .write_all(line_buf.as_bytes())
                            .await
                            .map_err(|e| e.to_string())?;
                    }
                    "sql" => {
                        let vals: Vec<String> = (0..cols.len())
                            .map(|i| {
                                let v = row.as_ref(i).map(mysql_val_to_json).unwrap_or(Value::Null);
                                format_sql_value(Some(&v))
                            })
                            .collect();
                        sql_batch.push(format!("({})", vals.join(", ")));
                        if sql_batch.len() >= EXPORT_BATCH_SIZE {
                            let stmt = format!(
                                "INSERT INTO {} ({}) VALUES {};\n",
                                quoted_target,
                                col_header,
                                sql_batch.join(", ")
                            );
                            writer
                                .write_all(stmt.as_bytes())
                                .await
                                .map_err(|e| e.to_string())?;
                            sql_batch.clear();
                        }
                    }
                    "json" => {
                        let mut rec = Map::with_capacity(cols.len());
                        for (i, c) in cols.iter().enumerate() {
                            let val = row.as_ref(i).map(mysql_val_to_json).unwrap_or(Value::Null);
                            rec.insert(c.clone(), val);
                        }
                        if count > 0 {
                            writer.write_all(b",\n").await.map_err(|e| e.to_string())?;
                        }
                        let item = serde_json::to_string(&rec).map_err(|e| e.to_string())?;
                        writer
                            .write_all(item.as_bytes())
                            .await
                            .map_err(|e| e.to_string())?;
                    }
                    _ => {}
                }
                count += 1;
            }
        }

        match mode {
            "sql" => {
                if !sql_batch.is_empty() {
                    let stmt = format!(
                        "INSERT INTO {} ({}) VALUES {};\n",
                        quoted_target,
                        col_header,
                        sql_batch.join(", ")
                    );
                    writer
                        .write_all(stmt.as_bytes())
                        .await
                        .map_err(|e| e.to_string())?;
                }
                writer
                    .write_all(b"\nSET FOREIGN_KEY_CHECKS=1;\n")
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

    pub async fn import_sql(&self, id: &str, db: &str, content: &str) -> Result<String, String> {
        let (mc, mut conn) = self.get_conn_with_db(id, db).await?;
        let stmts = split_sql_statements(content);
        if stmts.is_empty() {
            return Ok("SQL 内容为空或无有效 SQL 语句".to_string());
        }
        let mut count = 0usize;
        for s in stmts {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Err(e) = conn.query_drop(trimmed).await {
                self.handle_op_error(&mc, &e).await;
                return Err(format!(
                    "执行 SQL 失败: {} (语句: {})",
                    e,
                    truncate_str(trimmed, 80)
                ));
            }
            count += 1;
        }
        Ok(format!("成功执行 {} 条 SQL 语句", count))
    }

    async fn exec_batched_inserts(
        &self,
        mc: &crate::db::mysql::types::MysqlConnEx,
        conn: &mut mysql_async::Conn,
        table: &str,
        cols_quoted: &[String],
        rows: Vec<Vec<MyVal>>,
    ) -> Result<i64, String> {
        if rows.is_empty() {
            return Ok(0);
        }
        conn.query_drop("START TRANSACTION")
            .await
            .map_err(|e| e.to_string())?;
        let col_count = cols_quoted.len();
        let row_ph = format!(
            "({})",
            (0..col_count).map(|_| "?").collect::<Vec<_>>().join(", ")
        );
        let mut count = 0i64;
        for chunk in rows.chunks(EXPORT_BATCH_SIZE) {
            let all_ph = vec![row_ph.as_str(); chunk.len()].join(", ");
            let sql = format!(
                "INSERT INTO {} ({}) VALUES {}",
                quote_ident(table),
                cols_quoted.join(", "),
                all_ph
            );
            let mut args = Vec::with_capacity(chunk.len() * col_count);
            for r in chunk {
                args.extend(r.iter().cloned());
            }
            if let Err(e) = conn.exec_drop(&sql, Params::Positional(args)).await {
                let _ = conn.query_drop("ROLLBACK").await;
                self.handle_op_error(mc, &e).await;
                return Err(format!("批量插入失败: {}", e));
            }
            count += chunk.len() as i64;
        }
        conn.query_drop("COMMIT").await.map_err(|e| e.to_string())?;
        Ok(count)
    }

    pub async fn import_csv(
        &self,
        id: &str,
        db: &str,
        table: &str,
        content: &str,
    ) -> Result<String, String> {
        let table = table.trim();
        if table.is_empty() {
            return Err("未指定目标表名".to_string());
        }
        let (mc, mut conn) = self.get_conn_with_db(id, db).await?;
        let records = parse_csv_records(content);
        if records.len() < 2 {
            return Ok("CSV 文件无有效数据（需至少包含首行列名与一行数据）".to_string());
        }
        let headers = &records[0];
        let cols_quoted: Vec<String> = headers.iter().map(|h| quote_ident(h.trim())).collect();
        let mut rows = Vec::with_capacity(records.len() - 1);
        for row in records.iter().skip(1) {
            let mut args = Vec::with_capacity(headers.len());
            for j in 0..headers.len() {
                if let Some(cell) = row.get(j) {
                    let v = cell.trim();
                    if v.is_empty() || v.eq_ignore_ascii_case("NULL") {
                        args.push(MyVal::NULL);
                    } else {
                        args.push(MyVal::Bytes(v.as_bytes().to_vec()));
                    }
                } else {
                    args.push(MyVal::NULL);
                }
            }
            rows.push(args);
        }
        let count = self
            .exec_batched_inserts(&mc, &mut conn, table, &cols_quoted, rows)
            .await?;
        Ok(format!("成功导入 {} 行数据到表 `{}`", count, table))
    }

    pub async fn import_json(
        &self,
        id: &str,
        db: &str,
        table: &str,
        content: &str,
    ) -> Result<String, String> {
        let table = table.trim();
        if table.is_empty() {
            return Err("未指定目标表名".to_string());
        }
        let (mc, mut conn) = self.get_conn_with_db(id, db).await?;
        let records: Vec<Map<String, Value>> =
            serde_json::from_str(content).map_err(|e| format!("JSON 解析失败: {}", e))?;
        if records.is_empty() {
            return Ok("无数据".to_string());
        }
        let cols: Vec<String> = records[0].keys().cloned().collect();
        let cols_quoted: Vec<String> = cols.iter().map(|c| quote_ident(c)).collect();
        let mut rows = Vec::with_capacity(records.len());
        for rec in records {
            let args: Vec<MyVal> = cols
                .iter()
                .map(|c| json_to_mysql_val(rec.get(c).unwrap_or(&Value::Null)))
                .collect();
            rows.push(args);
        }
        let count = self
            .exec_batched_inserts(&mc, &mut conn, table, &cols_quoted, rows)
            .await?;
        Ok(format!("成功导入 {} 行到表 `{}`", count, table))
    }

    pub async fn import(
        &self,
        id: &str,
        db: &str,
        mode: &str,
        table: &str,
        content: &str,
    ) -> Result<String, String> {
        match mode {
            "json" => self.import_json(id, db, table, content).await,
            "sql" => self.import_sql(id, db, content).await,
            "csv" => self.import_csv(id, db, table, content).await,
            _ => Err(format!("不支持的导入模式: {}", mode)),
        }
    }
}
