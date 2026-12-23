use super::gate::{authorize_guarded_action, GuardedAction};
use super::{merge_risk, RiskLevel};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolCtx;
use crate::agent::AgentRuntime;
use regex::RegexSet;
use std::sync::OnceLock;

/// Strips all SQL comments (`-- ...`, `# ...`, `/* ... */`) and single-quoted / dollar-quoted
/// string literals so keyword/WHERE/multi-statement checks cannot be bypassed by comments or strings.
fn strip_sql_comments_and_literals(sql: &str) -> String {
    let bytes = sql.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        if i + 1 < len && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(len);
            out.push(' ');
            continue;
        }
        if (i + 1 < len && bytes[i] == b'-' && bytes[i + 1] == b'-') || bytes[i] == b'#' {
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            out.push(' ');
            continue;
        }
        if bytes[i] == b'\'' {
            i += 1;
            while i < len {
                if bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
                } else if bytes[i] == b'\'' {
                    if i + 1 < len && bytes[i + 1] == b'\'' {
                        i += 2;
                    } else {
                        i += 1;
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            out.push_str(" '' ");
            continue;
        }
        if bytes[i] == b'$' {
            let rest = &sql[i..];
            if let Some(end_tag) = rest[1..].find('$') {
                let tag = &rest[..end_tag + 2];
                if tag[1..tag.len() - 1]
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_')
                {
                    if let Some(close_rel) = rest[tag.len()..].find(tag) {
                        i += tag.len() + close_rel + tag.len();
                        out.push_str(" '' ");
                        continue;
                    }
                }
            }
        }
        let ch = sql[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn has_multi_statement(cleaned_sql: &str) -> bool {
    let mut parts = cleaned_sql.split(';').map(|s| s.trim()).filter(|s| !s.is_empty());
    let _first = parts.next();
    parts.next().is_some()
}

fn sql_danger_patterns() -> &'static RegexSet {
    static PATS: OnceLock<RegexSet> = OnceLock::new();
    PATS.get_or_init(|| {
        RegexSet::new([
            r"(?i)\bdrop\s+(database|schema|table|user|role)\b",
            r"(?i)\btruncate\s+(table\s+)?\S+",
            r"(?i)\b(grant|revoke)\b",
            r"(?i)\b(set\s+global|set\s+persist)\b",
            r"(?i)\b(flush\s+privileges|flush\s+tables|reset\s+master|reset\s+slave|reset\s+replica|purge\s+binary\s+logs)\b",
            r"(?i)\b(kill\s+(query\s+|connection\s+)?\d+|shutdown)\b",
            r"(?i)\balter\s+user\b",
            r"(?i)\binto\s+(outfile|dumpfile)\b",
            r"(?i)\b(pg_terminate_backend|pg_cancel_backend|lo_unlink|dblink)\b",
        ])
        .expect("valid sql danger regex set")
    })
}

fn sql_extra_modify_patterns() -> &'static RegexSet {
    static PATS: OnceLock<RegexSet> = OnceLock::new();
    PATS.get_or_init(|| {
        RegexSet::new([
            r"(?is)\bwith\b.*\b(insert|update|delete|merge)\b",
            r"(?i)\bwhere\b",
            r"(?i)\b(delete|update)\b",
        ])
        .expect("valid sql modify regex set")
    })
}

pub fn classify_sql_risk(sql: &str, risk_self: &str) -> RiskLevel {
    let self_risk = RiskLevel::from_self_str(risk_self);
    let cleaned = strip_sql_comments_and_literals(sql);
    let trimmed = cleaned.trim();
    let upper = trimmed.to_ascii_uppercase();
    let multi = has_multi_statement(trimmed);
    let writable_cte = sql_extra_modify_patterns().matches(trimmed).matched(0);

    let mut rule_risk = if !multi && !writable_cte && crate::db::mysql::is_read_query(trimmed) {
        RiskLevel::Read
    } else {
        RiskLevel::Modify
    };

    if sql_danger_patterns().is_match(trimmed) {
        rule_risk = RiskLevel::Danger;
    } else if (upper.starts_with("DELETE ") || upper.starts_with("UPDATE "))
        && !sql_extra_modify_patterns().matches(trimmed).matched(1)
    {
        rule_risk = RiskLevel::Danger;
    } else if multi && sql_extra_modify_patterns().matches(trimmed).matched(2) && !sql_extra_modify_patterns().matches(trimmed).matched(1) {
        rule_risk = RiskLevel::Danger;
    }

    self_risk.max(rule_risk)
}

pub fn normalize_sql_prefix(sql: &str) -> String {
    let cleaned = strip_sql_comments_and_literals(sql);
    let tokens: Vec<&str> = cleaned.split_whitespace().take(2).collect();
    tokens.join(" ").to_ascii_lowercase()
}

fn db_guarded_action<'a>(
    kind: &'a str,
    action_label: &'a str,
    risk: RiskLevel,
    session_key: &'a str,
    prefix: &'a str,
    cmd_display: &'a str,
    file_path: &'a str,
    preview: Option<&'a str>,
    reason: &'a str,
    allow_always: bool,
    deny_error: String,
) -> GuardedAction<'a> {
    GuardedAction {
        kind,
        action_label,
        risk,
        session_key,
        prefix,
        cmd_display,
        file_path,
        preview,
        reason,
        verifier_reason: None,
        allow_verifier: true,
        allow_whitelist: allow_always,
        can_always_allow: allow_always,
        write_mode: None,
        existed: None,
        bytes: None,
        preview_truncated: None,
        deny_error,
    }
}

pub async fn authorize_mysql_sql(
    runtime: &AgentRuntime, main_profile: &ModelProfile, user_goal: &str, plan_summary: &str,
    server_id: &str, sql_display: &str, raw_sql: &str, reason: &str, risk_self: &str, ctx: &ToolCtx,
) -> Result<(), String> {
    let risk = classify_sql_risk(raw_sql, risk_self);
    let prefix = normalize_sql_prefix(raw_sql);
    let session_key = format!("mysql:{}", server_id);
    let multi = has_multi_statement(&strip_sql_comments_and_literals(raw_sql));
    authorize_guarded_action(
        runtime, Some(main_profile), user_goal, plan_summary, ctx,
        db_guarded_action("mysql_sql", " SQL", risk, &session_key, &prefix, sql_display, "", None, reason, !multi, "用户拒绝执行该 SQL 语句".to_string()),
    ).await
}

fn split_redis_tokens(command_line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut escape = false;
    for ch in command_line.chars() {
        if escape {
            cur.push(ch);
            escape = false;
            continue;
        }
        if ch == '\\' && quote != Some('\'') {
            escape = true;
            continue;
        }
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                cur.push(ch);
            }
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            continue;
        }
        if ch.is_whitespace() {
            if !cur.is_empty() {
                tokens.push(std::mem::take(&mut cur));
            }
            continue;
        }
        cur.push(ch);
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    tokens
}

pub fn classify_redis_risk(command_line: &str, risk_self: &str) -> RiskLevel {
    let tokens = split_redis_tokens(command_line);
    let cmd = tokens.first().map(|s| s.to_ascii_uppercase()).unwrap_or_default();
    let sub = tokens.get(1).map(|s| s.to_ascii_uppercase()).unwrap_or_default();
    let computed = match cmd.as_str() {
        "" => RiskLevel::Read,
        "PING" | "ECHO" | "INFO" | "DBSIZE" | "TIME" | "LASTSAVE" | "ROLE" | "TYPE" | "TTL"
        | "PTTL" | "EXISTS" | "GET" | "MGET" | "GETRANGE" | "STRLEN" | "BITCOUNT" | "BITPOS"
        | "GETBIT" | "SCAN" | "HGET" | "HMGET" | "HGETALL" | "HKEYS" | "HVALS" | "HLEN"
        | "HEXISTS" | "HSCAN" | "LRANGE" | "LLEN" | "LINDEX" | "LPOS" | "SMEMBERS" | "SCARD"
        | "SISMEMBER" | "SMISMEMBER" | "SRANDMEMBER" | "SSCAN" | "ZRANGE" | "ZRANGEBYSCORE"
        | "ZRANGEBYLEX" | "ZREVRANGE" | "ZREVRANGEBYSCORE" | "ZSCORE" | "ZMSCORE" | "ZRANK"
        | "ZREVRANK" | "ZCARD" | "ZCOUNT" | "ZLEXCOUNT" | "ZSCAN" | "XLEN" | "XRANGE"
        | "XREVRANGE" | "XINFO" | "PFCOUNT" | "GEOPOS" | "GEODIST" | "GEOHASH" | "GEOSEARCH"
        | "GEORADIUS_RO" | "GEORADIUSBYMEMBER_RO" | "DUMP" | "SELECT" => RiskLevel::Read,
        "CONFIG" => {
            if sub == "GET" {
                RiskLevel::Read
            } else {
                RiskLevel::Danger
            }
        }
        "CLIENT" => match sub.as_str() {
            "LIST" | "INFO" | "GETNAME" | "ID" => RiskLevel::Read,
            "KILL" | "PAUSE" | "UNBLOCK" => RiskLevel::Danger,
            _ => RiskLevel::Modify,
        },
        "CLUSTER" => match sub.as_str() {
            "INFO" | "NODES" | "SLOTS" | "SHARDS" | "KEYSLOT" | "COUNTKEYSINSLOT"
            | "GETKEYSINSLOT" => RiskLevel::Read,
            _ => RiskLevel::Danger,
        },
        "SLOWLOG" => match sub.as_str() {
            "GET" | "LEN" => RiskLevel::Read,
            _ => RiskLevel::Danger,
        },
        "MEMORY" => match sub.as_str() {
            "USAGE" | "STATS" | "DOCTOR" | "MALLOC-STATS" => RiskLevel::Read,
            _ => RiskLevel::Danger,
        },
        "OBJECT" => match sub.as_str() {
            "ENCODING" | "IDLETIME" | "REFCOUNT" | "FREQ" => RiskLevel::Read,
            _ => RiskLevel::Modify,
        },
        "PUBSUB" | "COMMAND" => RiskLevel::Read,
        "ACL" => match sub.as_str() {
            "LIST" | "WHOAMI" | "USERS" | "GETUSER" | "CAT" | "LOG" => RiskLevel::Read,
            _ => RiskLevel::Danger,
        },
        "LATENCY" => {
            if sub == "RESET" {
                RiskLevel::Modify
            } else {
                RiskLevel::Read
            }
        }
        "KEYS" => {
            let pat = tokens.get(1).map(|s| s.as_str()).unwrap_or("");
            if pat.contains('*') || pat.contains('?') {
                RiskLevel::Danger
            } else {
                RiskLevel::Read
            }
        }
        "FLUSHDB" | "FLUSHALL" | "SHUTDOWN" | "DEBUG" | "EVAL" | "EVALSHA" | "EVAL_RO"
        | "EVALSHA_RO" | "FCALL" | "FCALL_RO" | "SCRIPT" | "FUNCTION" | "REPLICAOF"
        | "SLAVEOF" | "FAILOVER" | "MODULE" | "RESTORE" | "MIGRATE" | "SWAPDB"
        | "BGREWRITEAOF" | "BGWRITEAOF" | "BGSAVE" | "SAVE" | "SYNC" | "PSYNC" => RiskLevel::Danger,
        _ => RiskLevel::Modify,
    };
    merge_risk(computed, risk_self)
}

pub async fn authorize_redis_command(
    runtime: &AgentRuntime, main_profile: &ModelProfile, user_goal: &str, plan_summary: &str,
    server_id: &str, command_line: &str, reason: &str, risk_self: &str, ctx: &ToolCtx,
) -> Result<(), String> {
    let risk = classify_redis_risk(command_line, risk_self);
    let cmd_word = split_redis_tokens(command_line).into_iter().next().unwrap_or_default().to_ascii_uppercase();
    let prefix = format!("redis:{}", cmd_word);
    let session_key = format!("redis:{}", server_id);
    let allow_always = risk == RiskLevel::Read;
    authorize_guarded_action(
        runtime, Some(main_profile), user_goal, plan_summary, ctx,
        db_guarded_action("redis_cmd", "Redis 命令", risk, &session_key, &prefix, command_line, "redis", None, reason, allow_always, "用户拒绝执行该 Redis 命令".to_string()),
    ).await
}

pub fn classify_pg_sql_risk(sql: &str, risk_self: &str) -> RiskLevel {
    let base = classify_sql_risk(sql, risk_self);
    let cleaned = strip_sql_comments_and_literals(sql);
    let upper = cleaned.trim().to_ascii_uppercase();
    let first_word = upper.split_whitespace().next().unwrap_or("");
    let pg_extra = if matches!(
        first_word,
        "DROP" | "TRUNCATE" | "REINDEX" | "CLUSTER" | "COPY"
    ) || upper.starts_with("VACUUM FULL")
        || upper.starts_with("ALTER SYSTEM")
        || upper.starts_with("GRANT ")
        || upper.starts_with("REVOKE ")
        || upper.starts_with("CREATE EXTENSION")
        || upper.starts_with("DROP EXTENSION")
    {
        RiskLevel::Danger
    } else if upper.starts_with("EXPLAIN ANALYZE")
        || upper.starts_with("EXPLAIN (ANALYZE")
        || upper.starts_with("VACUUM")
        || upper.starts_with("ANALYZE")
        || upper.starts_with("REFRESH ")
        || upper.starts_with("DO ")
        || upper.starts_with("CALL ")
        || upper.starts_with("CREATE ")
        || upper.starts_with("ALTER ")
    {
        RiskLevel::Modify
    } else {
        RiskLevel::Read
    };
    merge_risk(base.max(pg_extra), risk_self)
}

pub async fn authorize_postgres_sql(
    runtime: &AgentRuntime, main_profile: &ModelProfile, user_goal: &str, plan_summary: &str,
    server_id: &str, database: &str, sql: &str, reason: &str, risk_self: &str, ctx: &ToolCtx,
) -> Result<(), String> {
    let risk = classify_pg_sql_risk(sql, risk_self);
    let prefix = normalize_sql_prefix(sql);
    let session_key = format!("postgres:{}:{}", server_id, database);
    let file_path = if database.is_empty() { "postgres" } else { database };
    let multi = has_multi_statement(&strip_sql_comments_and_literals(sql));
    authorize_guarded_action(
        runtime, Some(main_profile), user_goal, plan_summary, ctx,
        db_guarded_action("postgres_sql", "PostgreSQL SQL", risk, &session_key, &prefix, sql, file_path, None, reason, !multi, "用户拒绝执行该 PostgreSQL 语句".to_string()),
    ).await
}

fn is_empty_mongo_filter(filter_json: Option<&str>) -> bool {
    let trimmed = filter_json.unwrap_or("{}").trim();
    if trimmed.is_empty() {
        return true;
    }
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        return matches!(val, serde_json::Value::Object(map) if map.is_empty());
    }
    let compact: String = trimmed.chars().filter(|c| !c.is_whitespace()).collect();
    compact == "{}"
}

pub fn classify_mongo_op_risk(
    op: &str,
    filter_json: Option<&str>,
    pipeline_json: Option<&str>,
    risk_self: &str,
) -> RiskLevel {
    let op_lower = op.trim().to_ascii_lowercase();
    let computed = match op_lower.as_str() {
        "find" | "count" | "distinct" | "explain" => RiskLevel::Read,
        "aggregate" => {
            let p = pipeline_json.unwrap_or("");
            if p.contains("\"$out\"") || p.contains("\"$merge\"") {
                RiskLevel::Modify
            } else {
                RiskLevel::Read
            }
        }
        "drop_index" | "drop_collection" | "drop_database" => RiskLevel::Danger,
        "delete_one" | "delete_many" | "update_one" | "update_many" | "replace_one" => {
            if is_empty_mongo_filter(filter_json) {
                RiskLevel::Danger
            } else {
                RiskLevel::Modify
            }
        }
        _ => RiskLevel::Modify,
    };
    merge_risk(computed, risk_self)
}

pub async fn authorize_mongo_op(
    runtime: &AgentRuntime, main_profile: &ModelProfile, user_goal: &str, plan_summary: &str,
    server_id: &str, database: &str, collection: &str, op: &str,
    filter_json: Option<&str>, pipeline_json: Option<&str>, payload_preview: Option<&str>,
    reason: &str, risk_self: &str, ctx: &ToolCtx,
) -> Result<(), String> {
    let risk = classify_mongo_op_risk(op, filter_json, pipeline_json, risk_self);
    let prefix = format!("mongo:{}", op.trim().to_ascii_lowercase());
    let session_key = format!("mongo:{}:{}", server_id, database);
    let target = if collection.is_empty() { database.to_string() } else { format!("{}.{}", database, collection) };
    let cmd_display = format!("db.{}.{}({})", target, op, filter_json.unwrap_or(""));
    let allow_always = risk == RiskLevel::Read;
    authorize_guarded_action(
        runtime, Some(main_profile), user_goal, plan_summary, ctx,
        db_guarded_action("mongo_query", "MongoDB 操作", risk, &session_key, &prefix, &cmd_display, &target, payload_preview, reason, allow_always, format!("用户拒绝执行 MongoDB {} 操作", op)),
    ).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mongo_empty_filter_mutations_are_danger() {
        for op in ["delete_one", "delete_many", "update_one", "update_many", "replace_one"] {
            assert_eq!(classify_mongo_op_risk(op, None, None, "modify"), RiskLevel::Danger);
            assert_eq!(classify_mongo_op_risk(op, Some(""), None, "modify"), RiskLevel::Danger);
            assert_eq!(classify_mongo_op_risk(op, Some("   "), None, "modify"), RiskLevel::Danger);
            assert_eq!(classify_mongo_op_risk(op, Some("{ }"), None, "modify"), RiskLevel::Danger);
            assert_eq!(
                classify_mongo_op_risk(op, Some(r#"{"status":"old"}"#), None, "modify"),
                RiskLevel::Modify
            );
        }
        assert_eq!(classify_mongo_op_risk("find", Some("{}"), None, "read"), RiskLevel::Read);
    }
}
