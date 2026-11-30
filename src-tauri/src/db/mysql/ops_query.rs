use crate::db::mysql::manager::MysqlManager;
use crate::db::mysql::types::{
    mysql_val_to_json, quote_ident, quote_literal, MysqlQueryResult, MAX_QUERY_ROWS,
};
use crate::db::utils::as_string;
use futures_util::TryStreamExt;
use mysql_async::prelude::*;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

fn qualify_mysql_table(db_name: &str, table: &str) -> String {
    let db = db_name.trim();
    if db.is_empty() {
        quote_ident(table)
    } else {
        format!("{}.{}", quote_ident(db), quote_ident(table))
    }
}

impl MysqlManager {
    pub async fn query_ex_with_timeout_limit(
        &self,
        id: &str,
        db_name: &str,
        sql_text: &str,
        timeout: Duration,
        max_rows: usize,
    ) -> Result<(Vec<String>, Vec<Map<String, Value>>), String> {
        let (mc, mut conn) = self.get_conn_with_db(id, db_name).await?;
        let to = if timeout.is_zero() {
            Duration::from_secs(30)
        } else {
            timeout
        };

        let fut = async move {
            let mut result = conn.query_iter(sql_text).await?;
            let cols: Vec<String> = result
                .columns_ref()
                .iter()
                .map(|c| c.name_str().into_owned())
                .collect();
            let mut out = Vec::with_capacity(if max_rows > 0 { max_rows.min(1024) } else { 256 });
            if let Some(mut stream) = result.stream::<mysql_async::Row>().await? {
                while let Some(row) = stream.try_next().await? {
                    if max_rows > 0 && out.len() >= max_rows {
                        break;
                    }
                    let mut rec = Map::with_capacity(cols.len());
                    for (i, c) in cols.iter().enumerate() {
                        let val = row
                            .as_ref(i)
                            .map(mysql_val_to_json)
                            .unwrap_or(Value::Null);
                        rec.insert(c.clone(), val);
                    }
                    out.push(rec);
                }
            }
            drop(result);
            Ok::<(Vec<String>, Vec<Map<String, Value>>), mysql_async::Error>((cols, out))
        };

        match tokio::time::timeout(to, fut).await {
            Ok(Ok(res)) => Ok(res),
            Ok(Err(e)) => {
                self.handle_op_error(&mc, &e).await;
                Err(e.to_string())
            }
            Err(_) => Err("MySQL 查询执行超时".to_string()),
        }
    }

    pub async fn query_ex(
        &self,
        id: &str,
        db_name: &str,
        sql_text: &str,
    ) -> Result<(Vec<String>, Vec<Map<String, Value>>), String> {
        self.query_ex_with_timeout_limit(
            id,
            db_name,
            sql_text,
            Duration::from_secs(60),
            MAX_QUERY_ROWS,
        )
        .await
    }

    pub async fn databases(&self, id: &str) -> Result<Vec<String>, String> {
        let (_cols, rows) = self.query_ex(id, "", "SHOW DATABASES").await?;
        let mut out = Vec::with_capacity(rows.len());
        for r in rows {
            if let Some((_, v)) = r.into_iter().next() {
                out.push(as_string(Some(&v)));
            }
        }
        Ok(out)
    }

    pub async fn tables(&self, id: &str, db_name: &str) -> Result<Vec<String>, String> {
        let sql = if db_name.trim().is_empty() {
            "SHOW TABLES".to_string()
        } else {
            format!("SHOW TABLES FROM {}", quote_ident(db_name.trim()))
        };
        let (_cols, rows) = self.query_ex(id, "", &sql).await?;
        let mut out = Vec::with_capacity(rows.len());
        for r in rows {
            if let Some((_, v)) = r.into_iter().next() {
                out.push(as_string(Some(&v)));
            }
        }
        Ok(out)
    }

    pub async fn run(
        &self,
        id: &str,
        db_name: &str,
        sql_text: &str,
    ) -> Result<MysqlQueryResult, String> {
        let start = Instant::now();
        let trimmed = sql_text.trim();
        let (mc, mut conn) = self.get_conn_with_db(id, db_name).await?;
        let mut result = match conn.query_iter(trimmed).await {
            Ok(r) => r,
            Err(e) => {
                self.handle_op_error(&mc, &e).await;
                return Err(e.to_string());
            }
        };

        if !result.columns_ref().is_empty() {
            let cols: Vec<String> = result
                .columns_ref()
                .iter()
                .map(|c| c.name_str().into_owned())
                .collect();
            let mut out = Vec::new();
            let read_res: Result<(), mysql_async::Error> = async {
                if let Some(mut stream) = result.stream::<mysql_async::Row>().await? {
                    while let Some(row) = stream.try_next().await? {
                        if out.len() >= MAX_QUERY_ROWS {
                            break;
                        }
                        let mut rec = Map::with_capacity(cols.len());
                        for (i, c) in cols.iter().enumerate() {
                            let val = row
                                .as_ref(i)
                                .map(mysql_val_to_json)
                                .unwrap_or(Value::Null);
                            rec.insert(c.clone(), val);
                        }
                        out.push(rec);
                    }
                }
                Ok(())
            }
            .await;
            if let Err(e) = read_res {
                self.handle_op_error(&mc, &e).await;
                return Err(e.to_string());
            }
            let row_count = out.len();
            return Ok(MysqlQueryResult {
                columns: cols,
                rows: out,
                row_count,
                affected: 0,
                last_insert_id: 0,
                duration_ms: start.elapsed().as_millis() as i64,
                message: String::new(),
            });
        }

        let affected = result.affected_rows();
        let last_id = result.last_insert_id().unwrap_or(0) as i64;

        Ok(MysqlQueryResult {
            columns: Vec::new(),
            rows: Vec::new(),
            row_count: 0,
            affected: affected as i64,
            last_insert_id: last_id,
            duration_ms: start.elapsed().as_millis() as i64,
            message: format!("执行成功，影响行数: {}", affected),
        })
    }

    pub async fn select(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
        limit: i64,
        offset: i64,
    ) -> Result<MysqlQueryResult, String> {
        let lim = if limit <= 0 { 200 } else { limit.min(1000) };
        let off = if offset < 0 { 0 } else { offset };
        let sql = format!(
            "SELECT * FROM {} LIMIT {} OFFSET {}",
            qualify_mysql_table(db_name, table),
            lim,
            off
        );
        self.run(id, "", &sql).await
    }

    pub async fn count(&self, id: &str, db_name: &str, table: &str) -> Result<i64, String> {
        let sql = format!(
            "SELECT COUNT(*) AS total FROM {}",
            qualify_mysql_table(db_name, table)
        );
        let (_cols, rows) = self.query_ex(id, "", &sql).await?;
        if let Some(r) = rows.first() {
            if let Some(v) = r.values().next() {
                if let Some(i) = v.as_i64() {
                    return Ok(i);
                }
                if let Some(s) = v.as_str() {
                    if let Ok(i) = s.parse::<i64>() {
                        return Ok(i);
                    }
                }
            }
        }
        Ok(0)
    }

    pub async fn describe(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
    ) -> Result<Vec<Map<String, Value>>, String> {
        let sql = format!("DESCRIBE {}", qualify_mysql_table(db_name, table));
        let (_cols, rows) = self.query_ex(id, "", &sql).await?;
        Ok(rows)
    }

    pub async fn table_status(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
    ) -> Result<Map<String, Value>, String> {
        let sql = format!("SHOW TABLE STATUS LIKE {}", quote_literal(table));
        let (_cols, rows) = self.query_ex(id, db_name, &sql).await?;
        rows.into_iter()
            .next()
            .ok_or_else(|| "未找到表状态信息".to_string())
    }

    pub async fn indexes(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
    ) -> Result<Vec<Map<String, Value>>, String> {
        let sql = format!("SHOW INDEX FROM {}", qualify_mysql_table(db_name, table));
        let (_cols, rows) = self.query_ex(id, "", &sql).await?;
        Ok(rows)
    }

    pub async fn create_index(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
        index_name: &str,
        columns: &[String],
        index_type: &str,
    ) -> Result<(), String> {
        if columns.is_empty() {
            return Err("索引列不能为空".to_string());
        }
        let quoted_cols: Vec<String> = columns.iter().map(|c| quote_ident(c)).collect();
        let type_prefix = match index_type.to_uppercase().as_str() {
            "UNIQUE" => "UNIQUE ",
            "FULLTEXT" => "FULLTEXT ",
            "SPATIAL" => "SPATIAL ",
            _ => "",
        };
        let sql = format!(
            "CREATE {}INDEX {} ON {} ({})",
            type_prefix,
            quote_ident(index_name),
            qualify_mysql_table(db_name, table),
            quoted_cols.join(", ")
        );
        self.run(id, "", &sql).await?;
        Ok(())
    }

    pub async fn drop_index(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
        index_name: &str,
    ) -> Result<(), String> {
        let sql = format!(
            "DROP INDEX {} ON {}",
            quote_ident(index_name),
            qualify_mysql_table(db_name, table)
        );
        self.run(id, "", &sql).await?;
        Ok(())
    }

    pub async fn schema(&self, id: &str, db_name: &str) -> Result<Value, String> {
        let col_sql = format!(
            "SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, COLUMN_KEY \
             FROM information_schema.COLUMNS \
             WHERE TABLE_SCHEMA = {} \
             ORDER BY TABLE_NAME, ORDINAL_POSITION",
            quote_literal(db_name)
        );
        let (_c, col_rows) = self.query_ex(id, "", &col_sql).await?;

        let mut table_map: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        for r in col_rows {
            let tname = as_string(r.get("TABLE_NAME"));
            if tname.is_empty() {
                continue;
            }
            table_map.entry(tname).or_default().push(json!({
                "name": as_string(r.get("COLUMN_NAME")),
                "type": as_string(r.get("COLUMN_TYPE")),
                "key": as_string(r.get("COLUMN_KEY")),
            }));
        }

        let out_tables: Vec<Value> = table_map
            .into_iter()
            .map(|(name, columns)| {
                json!({
                    "name": name,
                    "columns": columns,
                })
            })
            .collect();

        let fk_sql = format!(
            "SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME, CONSTRAINT_NAME \
             FROM information_schema.KEY_COLUMN_USAGE \
             WHERE TABLE_SCHEMA = {} AND REFERENCED_TABLE_NAME IS NOT NULL",
            quote_literal(db_name)
        );
        let mut fks = Vec::new();
        if let Ok((_c, rows)) = self.query_ex(id, "", &fk_sql).await {
            for r in rows {
                fks.push(json!({
                    "fromTable": as_string(r.get("TABLE_NAME")),
                    "fromColumn": as_string(r.get("COLUMN_NAME")),
                    "toTable": as_string(r.get("REFERENCED_TABLE_NAME")),
                    "toColumn": as_string(r.get("REFERENCED_COLUMN_NAME")),
                    "name": as_string(r.get("CONSTRAINT_NAME")),
                }));
            }
        }

        Ok(json!({
            "tables": out_tables,
            "foreignKeys": fks,
        }))
    }
}
