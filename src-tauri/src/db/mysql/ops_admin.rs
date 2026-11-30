use crate::db::mysql::manager::MysqlManager;
use crate::db::mysql::types::{
    quote_ident, quote_literal, quote_user_host, validate_ascii_ident, validate_mysql_privileges,
};
use crate::db::utils::as_string;
use serde_json::{Map, Value};

impl MysqlManager {
    pub async fn users(&self, id: &str) -> Result<Vec<Map<String, Value>>, String> {
        let sql = "SELECT User, Host, plugin, authentication_string, account_locked, password_expired FROM mysql.user ORDER BY User, Host";
        let (_cols, rows) = self.query_ex(id, "", sql).await?;
        Ok(rows)
    }

    pub async fn grants(&self, id: &str, user: &str, host: &str) -> Result<Vec<String>, String> {
        let target = quote_user_host(user, host);
        let sql = format!("SHOW GRANTS FOR {}", target);
        let (_cols, rows) = self.query_ex(id, "", &sql).await?;
        let mut out = Vec::with_capacity(rows.len());
        for r in rows {
            if let Some((_, v)) = r.into_iter().next() {
                out.push(as_string(Some(&v)));
            }
        }
        Ok(out)
    }

    pub async fn create_user(
        &self,
        id: &str,
        user: &str,
        host: &str,
        password: &str,
        auth_plugin: Option<&str>,
        lock: bool,
    ) -> Result<(), String> {
        let target = quote_user_host(user, host);
        let mut sql = format!("CREATE USER {}", target);
        if let Some(raw_plugin) = auth_plugin.filter(|p| !p.trim().is_empty()) {
            let plugin = validate_ascii_ident(raw_plugin, "auth_plugin")?;
            if password.is_empty() {
                sql.push_str(&format!(" IDENTIFIED WITH {}", plugin));
            } else {
                sql.push_str(&format!(
                    " IDENTIFIED WITH {} BY {}",
                    plugin,
                    quote_literal(password)
                ));
            }
        } else if !password.is_empty() {
            sql.push_str(&format!(" IDENTIFIED BY {}", quote_literal(password)));
        }
        if lock {
            sql.push_str(" ACCOUNT LOCK");
        }
        self.run(id, "", &sql).await?;
        self.run(id, "", "FLUSH PRIVILEGES").await?;
        Ok(())
    }

    pub async fn drop_user(&self, id: &str, user: &str, host: &str) -> Result<(), String> {
        let target = quote_user_host(user, host);
        let sql = format!("DROP USER {}", target);
        self.run(id, "", &sql).await?;
        self.run(id, "", "FLUSH PRIVILEGES").await?;
        Ok(())
    }

    pub async fn change_user_password(
        &self,
        id: &str,
        user: &str,
        host: &str,
        new_password: &str,
    ) -> Result<(), String> {
        let target = quote_user_host(user, host);
        let sql = format!(
            "ALTER USER {} IDENTIFIED BY {}",
            target,
            quote_literal(new_password)
        );
        self.run(id, "", &sql).await?;
        self.run(id, "", "FLUSH PRIVILEGES").await?;
        Ok(())
    }

    pub async fn toggle_user_lock(
        &self,
        id: &str,
        user: &str,
        host: &str,
        lock: bool,
    ) -> Result<(), String> {
        let target = quote_user_host(user, host);
        let action = if lock { "ACCOUNT LOCK" } else { "ACCOUNT UNLOCK" };
        let sql = format!("ALTER USER {} {}", target, action);
        self.run(id, "", &sql).await?;
        self.run(id, "", "FLUSH PRIVILEGES").await?;
        Ok(())
    }

    pub async fn grant_privileges(
        &self,
        id: &str,
        user: &str,
        host: &str,
        privileges: &[String],
        db_name: &str,
        table: &str,
        with_grant_option: bool,
    ) -> Result<(), String> {
        let target = quote_user_host(user, host);
        let priv_str = validate_mysql_privileges(privileges)?;
        let scope = match (db_name.trim(), table.trim()) {
            ("", "") | ("*", "*") => "*.*".to_string(),
            (d, "") | (d, "*") => format!("{}.*", quote_ident(d)),
            (d, t) => format!("{}.{}", quote_ident(d), quote_ident(t)),
        };
        let with_grant = if with_grant_option {
            " WITH GRANT OPTION"
        } else {
            ""
        };
        let sql = format!("GRANT {} ON {} TO {}{}", priv_str, scope, target, with_grant);
        self.run(id, "", &sql).await?;
        self.run(id, "", "FLUSH PRIVILEGES").await?;
        Ok(())
    }

    pub async fn revoke_privileges(
        &self,
        id: &str,
        user: &str,
        host: &str,
        privileges: &[String],
        db_name: &str,
        table: &str,
    ) -> Result<(), String> {
        let target = quote_user_host(user, host);
        let priv_str = validate_mysql_privileges(privileges)?;
        let scope = match (db_name.trim(), table.trim()) {
            ("", "") | ("*", "*") => "*.*".to_string(),
            (d, "") | (d, "*") => format!("{}.*", quote_ident(d)),
            (d, t) => format!("{}.{}", quote_ident(d), quote_ident(t)),
        };
        let sql = format!("REVOKE {} ON {} FROM {}", priv_str, scope, target);
        self.run(id, "", &sql).await?;
        self.run(id, "", "FLUSH PRIVILEGES").await?;
        Ok(())
    }

    pub async fn revoke_all_privileges(
        &self,
        id: &str,
        user: &str,
        host: &str,
    ) -> Result<(), String> {
        let target = quote_user_host(user, host);
        let sql = format!("REVOKE ALL PRIVILEGES, GRANT OPTION FROM {}", target);
        self.run(id, "", &sql).await?;
        self.run(id, "", "FLUSH PRIVILEGES").await?;
        Ok(())
    }

    pub async fn status(&self, id: &str) -> Result<Map<String, Value>, String> {
        let (_cols, rows) = self.query_ex(id, "", "SHOW GLOBAL STATUS").await?;
        let mut map = Map::new();
        for row in rows {
            let key = row
                .get("Variable_name")
                .or_else(|| row.get("VARIABLE_NAME"))
                .and_then(|v| v.as_str());
            let val = row.get("Value").or_else(|| row.get("VALUE"));
            if let (Some(k), Some(v)) = (key, val) {
                map.insert(k.to_string(), v.clone());
            }
        }
        Ok(map)
    }

    pub async fn variables(&self, id: &str) -> Result<Map<String, Value>, String> {
        let (_cols, rows) = self.query_ex(id, "", "SHOW GLOBAL VARIABLES").await?;
        let mut map = Map::new();
        for row in rows {
            let key = row
                .get("Variable_name")
                .or_else(|| row.get("VARIABLE_NAME"))
                .and_then(|v| v.as_str());
            let val = row.get("Value").or_else(|| row.get("VALUE"));
            if let (Some(k), Some(v)) = (key, val) {
                map.insert(k.to_string(), v.clone());
            }
        }
        Ok(map)
    }

    pub async fn process_list(&self, id: &str) -> Result<Vec<Map<String, Value>>, String> {
        let (_cols, rows) = self.query_ex(id, "", "SHOW FULL PROCESSLIST").await?;
        Ok(rows)
    }

    pub async fn slow_log(
        &self,
        id: &str,
        limit: Option<i64>,
    ) -> Result<Vec<Map<String, Value>>, String> {
        let lim = limit.unwrap_or(100).max(1);
        let sql = format!(
            "SELECT * FROM mysql.slow_log ORDER BY start_time DESC LIMIT {}",
            lim
        );
        match self.query_ex(id, "", &sql).await {
            Ok((_cols, rows)) => Ok(rows),
            Err(e) => {
                if e.contains("doesn't exist") || e.contains("denied") {
                    Ok(Vec::new())
                } else {
                    Err(e)
                }
            }
        }
    }
}
