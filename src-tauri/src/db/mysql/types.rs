use crate::core::ServerConfig;
use crate::db::utils::bytes_to_utf8_or_hex;
use crate::tunnel::SshTunnel;
use mysql_async::{Pool, Value as MyVal};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::AppHandle;

pub const MAX_QUERY_ROWS: usize = 10_000;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MysqlSessionInfo {
    pub id: String,
    pub server_id: String,
    pub title: String,
    pub host: String,
    pub port: i32,
    pub database: String,
    pub connected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MysqlQueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Map<String, Value>>,
    pub row_count: usize,
    pub affected: i64,
    pub last_insert_id: i64,
    pub duration_ms: i64,
    pub message: String,
}

#[allow(dead_code)]
pub(crate) struct MysqlConnEx {
    pub(crate) id: String,
    pub(crate) pool: Pool,
    pub(crate) cfg: ServerConfig,
    pub(crate) default_db: String,
    pub(crate) tunnel: Option<SshTunnel>,
    pub(crate) conn_token: u64,
    pub(crate) app: Option<AppHandle>,
    pub(crate) disconnected: Arc<AtomicBool>,
}

pub(crate) fn is_mysql_disconnect_error(err: &mysql_async::Error) -> bool {
    match err {
        mysql_async::Error::Io(_) => true,
        mysql_async::Error::Server(se) => {
            matches!(se.code, 2006 | 2013 | 1053 | 1927 | 4031)
        }
        mysql_async::Error::Driver(d) => {
            let msg = d.to_string().to_ascii_lowercase();
            msg.contains("connection closed")
                || msg.contains("pool was disconnected")
                || msg.contains("connection broken")
                || msg.contains("unexpected packet")
        }
        _ => false,
    }
}

pub fn quote_ident(s: &str) -> String {
    format!("`{}`", s.replace('`', "``"))
}

pub fn quote_literal(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

pub fn quote_user_host(user: &str, host: &str) -> String {
    let h = if host.is_empty() { "%" } else { host };
    format!("{}@{}", quote_literal(user), quote_literal(h))
}

pub fn validate_ascii_ident(s: &str, label: &str) -> Result<String, String> {
    let trimmed = s.trim();
    if trimmed.is_empty()
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return Err(format!("非法的 {}: {}", label, trimmed));
    }
    Ok(trimmed.to_string())
}

pub fn validate_mysql_privileges(privileges: &[String]) -> Result<String, String> {
    if privileges.is_empty() {
        return Ok("ALL PRIVILEGES".to_string());
    }
    let mut cleaned = Vec::with_capacity(privileges.len());
    for p in privileges {
        let t = p.trim();
        if t.is_empty()
            || !t
                .chars()
                .all(|c| c.is_ascii_alphabetic() || c == ' ' || c == '_')
        {
            return Err(format!("非法的权限名称: {}", t));
        }
        cleaned.push(t.to_ascii_uppercase());
    }
    Ok(cleaned.join(", "))
}

pub fn is_read_query(sql: &str) -> bool {
    let mut s = sql.trim();
    loop {
        if s.starts_with("/*") {
            if let Some(idx) = s.find("*/") {
                s = s[idx + 2..].trim();
                continue;
            }
            break;
        }
        if s.starts_with("--") || s.starts_with('#') {
            if let Some(idx) = s.find('\n') {
                s = s[idx + 1..].trim();
                continue;
            } else {
                s = "";
                break;
            }
        }
        break;
    }
    let upper = s.to_uppercase();
    for p in ["SELECT", "SHOW", "EXPLAIN", "DESC", "DESCRIBE", "WITH"] {
        if upper.starts_with(p) {
            let next = upper.as_bytes().get(p.len()).copied();
            if next
                .map(|b| !b.is_ascii_alphanumeric() && b != b'_')
                .unwrap_or(true)
            {
                return true;
            }
        }
    }
    false
}

pub fn mysql_val_to_json(v: &MyVal) -> Value {
    match v {
        MyVal::NULL => Value::Null,
        MyVal::Bytes(b) => Value::String(bytes_to_utf8_or_hex(b)),
        MyVal::Int(i) => json!(*i),
        MyVal::UInt(u) => json!(*u),
        MyVal::Float(f) => json!(*f),
        MyVal::Double(d) => json!(*d),
        MyVal::Date(y, m, d, h, min, s, _us) => Value::String(format!(
            "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
            y, m, d, h, min, s
        )),
        MyVal::Time(neg, days, h, m, s, _us) => {
            let sign = if *neg { "-" } else { "" };
            let total_hours = (*days) * 24 + (*h as u32);
            Value::String(format!("{}{:02}:{:02}:{:02}", sign, total_hours, m, s))
        }
    }
}

pub fn json_to_mysql_val(v: &Value) -> MyVal {
    match v {
        Value::Null => MyVal::NULL,
        Value::Bool(b) => MyVal::Int(if *b { 1 } else { 0 }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                MyVal::Int(i)
            } else if let Some(u) = n.as_u64() {
                MyVal::UInt(u)
            } else if let Some(f) = n.as_f64() {
                MyVal::Double(f)
            } else {
                MyVal::Bytes(n.to_string().into_bytes())
            }
        }
        Value::String(s) => MyVal::Bytes(s.as_bytes().to_vec()),
        other => MyVal::Bytes(other.to_string().into_bytes()),
    }
}

pub fn format_sql_value(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => "NULL".to_string(),
        Some(Value::String(s)) => {
            let escaped = s.replace('\\', "\\\\").replace('\'', "\\'");
            format!("'{}'", escaped)
        }
        Some(Value::Bool(b)) => {
            if *b {
                "1".to_string()
            } else {
                "0".to_string()
            }
        }
        Some(Value::Number(n)) => n.to_string(),
        Some(other) => {
            let s = other.to_string();
            let escaped = s.replace('\\', "\\\\").replace('\'', "\\'");
            format!("'{}'", escaped)
        }
    }
}

pub fn split_sql_statements(sql_text: &str) -> Vec<String> {
    let mut stmts = Vec::new();
    let mut current = String::new();
    let mut in_single_quote = false;
    let mut in_double_quote = false;
    let mut in_backtick = false;
    let mut in_block_comment = false;
    let mut in_line_comment = false;
    let mut escaped = false;

    let mut chars = sql_text.chars().peekable();
    while let Some(ch) = chars.next() {
        if in_line_comment {
            if ch == '\n' {
                in_line_comment = false;
                current.push('\n');
            }
            continue;
        }
        if in_block_comment {
            if ch == '*' && chars.peek() == Some(&'/') {
                chars.next();
                in_block_comment = false;
            }
            continue;
        }
        if in_single_quote {
            current.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '\'' {
                if chars.peek() == Some(&'\'') {
                    if let Some(next_ch) = chars.next() {
                        current.push(next_ch);
                    }
                } else {
                    in_single_quote = false;
                }
            }
            continue;
        }
        if in_double_quote {
            current.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                if chars.peek() == Some(&'"') {
                    if let Some(next_ch) = chars.next() {
                        current.push(next_ch);
                    }
                } else {
                    in_double_quote = false;
                }
            }
            continue;
        }
        if in_backtick {
            current.push(ch);
            if ch == '`' {
                if chars.peek() == Some(&'`') {
                    if let Some(next_ch) = chars.next() {
                        current.push(next_ch);
                    }
                } else {
                    in_backtick = false;
                }
            }
            continue;
        }

        if ch == '-' && chars.peek() == Some(&'-') {
            chars.next();
            in_line_comment = true;
            continue;
        }
        if ch == '#' {
            in_line_comment = true;
            continue;
        }
        if ch == '/' && chars.peek() == Some(&'*') {
            chars.next();
            in_block_comment = true;
            continue;
        }

        match ch {
            '\'' => {
                in_single_quote = true;
                current.push(ch);
            }
            '"' => {
                in_double_quote = true;
                current.push(ch);
            }
            '`' => {
                in_backtick = true;
                current.push(ch);
            }
            ';' => {
                let stmt = current.trim().to_string();
                if !stmt.is_empty() {
                    stmts.push(stmt);
                }
                current.clear();
            }
            _ => current.push(ch),
        }
    }

    let stmt = current.trim().to_string();
    if !stmt.is_empty() {
        stmts.push(stmt);
    }
    stmts
}

pub fn truncate_str(s: &str, max_len: usize) -> String {
    if s.chars().count() <= max_len {
        s.to_string()
    } else {
        let truncated: String = s.chars().take(max_len).collect();
        format!("{}...", truncated)
    }
}

pub fn build_export_query(
    source: &str,
    table: &str,
    sql_text: &str,
    limit: i64,
) -> Result<String, String> {
    if source == "table" {
        let t = table.trim();
        if t.is_empty() {
            return Err("未指定表名".to_string());
        }
        if limit > 0 {
            Ok(format!("SELECT * FROM {} LIMIT {}", quote_ident(t), limit))
        } else {
            Ok(format!("SELECT * FROM {}", quote_ident(t)))
        }
    } else {
        let query = sql_text.trim().trim_end_matches(';').trim();
        if query.is_empty() {
            return Err("未指定查询语句".to_string());
        }
        if limit > 0 && !query.to_uppercase().contains("LIMIT") {
            Ok(format!("{} LIMIT {}", query, limit))
        } else {
            Ok(query.to_string())
        }
    }
}
