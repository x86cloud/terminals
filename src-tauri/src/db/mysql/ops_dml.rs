use crate::db::mysql::manager::MysqlManager;
use crate::db::mysql::types::{
    format_sql_value, json_to_mysql_val, quote_ident, MysqlQueryResult,
};
use mysql_async::prelude::*;
use mysql_async::{Params, Value as MyVal};
use serde_json::{Map, Value};

fn qualify_mysql_table(db_name: &str, table: &str) -> String {
    let db = db_name.trim();
    if db.is_empty() {
        quote_ident(table)
    } else {
        format!("{}.{}", quote_ident(db), quote_ident(table))
    }
}

impl MysqlManager {
    pub async fn insert_params(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
        columns: &[String],
        values: &[Value],
    ) -> Result<i64, String> {
        if columns.is_empty() {
            return Err("插入字段不能为空".to_string());
        }
        let quoted_cols: Vec<String> = columns.iter().map(|c| quote_ident(c)).collect();
        let placeholders: Vec<&str> = (0..columns.len()).map(|_| "?").collect();
        let sql = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            qualify_mysql_table(db_name, table),
            quoted_cols.join(", "),
            placeholders.join(", ")
        );
        let args: Vec<MyVal> = (0..columns.len())
            .map(|i| values.get(i).map(json_to_mysql_val).unwrap_or(MyVal::NULL))
            .collect();
        let (mc, mut conn) = self.get_conn_with_db(id, db_name).await?;
        let res = conn.exec_iter(&sql, Params::Positional(args)).await;
        match res {
            Ok(r) => Ok(r.affected_rows() as i64),
            Err(e) => {
                self.handle_op_error(&mc, &e).await;
                Err(e.to_string())
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn update_params(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
        set_cols: &[String],
        set_vals: &[Value],
        where_cols: &[String],
        where_vals: &[Value],
    ) -> Result<i64, String> {
        if set_cols.is_empty() {
            return Err("更新字段不能为空".to_string());
        }
        let mut args = Vec::with_capacity(set_cols.len() + where_cols.len());
        let mut set_clauses = Vec::with_capacity(set_cols.len());
        for (i, c) in set_cols.iter().enumerate() {
            set_clauses.push(format!("{} = ?", quote_ident(c)));
            args.push(set_vals.get(i).map(json_to_mysql_val).unwrap_or(MyVal::NULL));
        }
        let mut where_clauses = Vec::with_capacity(where_cols.len());
        for (i, c) in where_cols.iter().enumerate() {
            match where_vals.get(i) {
                None | Some(Value::Null) => {
                    where_clauses.push(format!("{} IS NULL", quote_ident(c)));
                }
                Some(val) => {
                    where_clauses.push(format!("{} = ?", quote_ident(c)));
                    args.push(json_to_mysql_val(val));
                }
            }
        }
        if where_clauses.is_empty() {
            return Err("为防止全表更新，必须指定更新条件".to_string());
        }
        let sql = format!(
            "UPDATE {} SET {} WHERE {}",
            qualify_mysql_table(db_name, table),
            set_clauses.join(", "),
            where_clauses.join(" AND ")
        );
        let (mc, mut conn) = self.get_conn_with_db(id, db_name).await?;
        let res = conn.exec_iter(&sql, Params::Positional(args)).await;
        match res {
            Ok(r) => Ok(r.affected_rows() as i64),
            Err(e) => {
                self.handle_op_error(&mc, &e).await;
                Err(e.to_string())
            }
        }
    }

    pub async fn delete_params(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
        where_cols: &[String],
        where_vals: &[Value],
    ) -> Result<i64, String> {
        let mut args = Vec::with_capacity(where_cols.len());
        let mut where_clauses = Vec::with_capacity(where_cols.len());
        for (i, c) in where_cols.iter().enumerate() {
            match where_vals.get(i) {
                None | Some(Value::Null) => {
                    where_clauses.push(format!("{} IS NULL", quote_ident(c)));
                }
                Some(val) => {
                    where_clauses.push(format!("{} = ?", quote_ident(c)));
                    args.push(json_to_mysql_val(val));
                }
            }
        }
        if where_clauses.is_empty() {
            return Err("为防止全表删除，必须指定删除条件".to_string());
        }
        let sql = format!(
            "DELETE FROM {} WHERE {}",
            qualify_mysql_table(db_name, table),
            where_clauses.join(" AND ")
        );
        let (mc, mut conn) = self.get_conn_with_db(id, db_name).await?;
        let res = conn.exec_iter(&sql, Params::Positional(args)).await;
        match res {
            Ok(r) => Ok(r.affected_rows() as i64),
            Err(e) => {
                self.handle_op_error(&mc, &e).await;
                Err(e.to_string())
            }
        }
    }

    pub async fn insert(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
        record: Map<String, Value>,
    ) -> Result<MysqlQueryResult, String> {
        if record.is_empty() {
            return Err("插入记录不能为空".to_string());
        }
        let cols: Vec<String> = record.keys().cloned().collect();
        let vals: Vec<Value> = record.values().cloned().collect();
        let affected = self.insert_params(id, db_name, table, &cols, &vals).await?;
        Ok(MysqlQueryResult {
            affected,
            message: format!("执行成功，影响行数: {}", affected),
            ..Default::default()
        })
    }

    pub async fn update(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
        record: Map<String, Value>,
        where_clause: &str,
    ) -> Result<MysqlQueryResult, String> {
        if record.is_empty() {
            return Err("更新字段不能为空".to_string());
        }
        let trimmed_where = where_clause.trim();
        if trimmed_where.is_empty() {
            return Err("为防止全表更新，必须指定更新条件".to_string());
        }
        let sets: Vec<String> = record
            .iter()
            .map(|(k, v)| format!("{} = {}", quote_ident(k), format_sql_value(Some(v))))
            .collect();
        let sql = format!(
            "UPDATE {} SET {} WHERE {}",
            qualify_mysql_table(db_name, table),
            sets.join(", "),
            trimmed_where
        );
        self.run(id, "", &sql).await
    }

    pub async fn delete(
        &self,
        id: &str,
        db_name: &str,
        table: &str,
        where_clause: &str,
    ) -> Result<MysqlQueryResult, String> {
        let trimmed_where = where_clause.trim();
        if trimmed_where.is_empty() {
            return Err("为防止全表删除，必须指定删除条件".to_string());
        }
        let sql = format!(
            "DELETE FROM {} WHERE {}",
            qualify_mysql_table(db_name, table),
            trimmed_where
        );
        self.run(id, "", &sql).await
    }
}
