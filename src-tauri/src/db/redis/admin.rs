use crate::db::redis::manager::{format_redis_result, parse_cmd_line, value_to_i64, value_to_string};
use crate::db::redis::types::{
    RedisCmdResult, RedisMonitorInfo, RedisPipelineResult, RedisQueueItem, RedisSlowLogEntry,
    RedisTransactionResult,
};
use crate::AppState;
use std::sync::atomic::Ordering;
use tauri::State;

#[tauri::command]
pub async fn redis_pipeline(
    state: State<'_, AppState>,
    id: String,
    commands: Vec<String>,
) -> Result<RedisPipelineResult, String> {
    let rc = state.redis.get(&id).await?;
    let mut valid_cmds = Vec::new();
    for line in &commands {
        if let Some(c) = parse_cmd_line(line)? {
            valid_cmds.push(c);
        }
    }
    let mut pipe_exec = redis::pipe();
    for c in &valid_cmds {
        pipe_exec.add_command(c.clone());
    }

    let mut results = Vec::with_capacity(valid_cmds.len());
    match rc.exec_pipe(&pipe_exec).await {
        Ok(redis::Value::Array(arr)) => {
            for v in arr {
                match v {
                    redis::Value::ServerError(e) => results.push(RedisCmdResult {
                        result: String::new(),
                        error: format!("{:?}", e),
                    }),
                    other => results.push(RedisCmdResult {
                        result: format_redis_result(&other),
                        error: String::new(),
                    }),
                }
            }
            Ok(RedisPipelineResult {
                results,
                error: String::new(),
            })
        }
        Ok(other) => {
            results.push(RedisCmdResult {
                result: format_redis_result(&other),
                error: String::new(),
            });
            Ok(RedisPipelineResult {
                results,
                error: String::new(),
            })
        }
        Err(e) => Ok(RedisPipelineResult { results, error: e }),
    }
}

#[tauri::command]
pub async fn redis_transaction(
    state: State<'_, AppState>,
    id: String,
    watch: Vec<String>,
    commands: Vec<String>,
) -> Result<RedisTransactionResult, String> {
    let rc = state.redis.get(&id).await?;
    let mut clean_watch = Vec::with_capacity(watch.len());
    for k in &watch {
        let trimmed = k.trim();
        if trimmed.is_empty() {
            return Err("WATCH 键名不能为空或仅包含空白字符".to_string());
        }
        clean_watch.push(trimmed.to_string());
    }

    let mut pipe = redis::pipe();
    pipe.atomic();
    for line in &commands {
        if let Some(c) = parse_cmd_line(line)? {
            pipe.add_command(c);
        }
    }

    let exec_res = if let Some(cli) = &rc.single_client {
        // Dedicated non-shared connection ensures WATCH and MULTI/EXEC stay on the same session.
        let mut dedicated = cli
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| format!("获取独立事务连接失败: {}", e))?;
        let cur_db = rc.cur_db.load(Ordering::Relaxed);
        if cur_db > 0 {
            let _: redis::Value = redis::cmd("SELECT")
                .arg(cur_db)
                .query_async(&mut dedicated)
                .await
                .map_err(|e| format!("切换事务连接数据库失败: {}", e))?;
        }
        if !clean_watch.is_empty() {
            let mut w_cmd = redis::cmd("WATCH");
            for k in &clean_watch {
                w_cmd.arg(k);
            }
            let _: redis::Value = w_cmd
                .query_async(&mut dedicated)
                .await
                .map_err(|e| format!("WATCH 执行失败: {}", e))?;
        }
        pipe.query_async::<redis::Value>(&mut dedicated)
            .await
            .map_err(|e| e.to_string())
    } else if !clean_watch.is_empty() {
        return Err("集群模式下暂不支持带 WATCH 的事务".to_string());
    } else {
        rc.exec_pipe(&pipe).await
    };

    let mut results = Vec::new();
    match exec_res {
        Ok(redis::Value::Nil) => Ok(RedisTransactionResult {
            results,
            aborted: true,
            error: "transaction aborted".to_string(),
        }),
        Ok(redis::Value::Array(arr)) => {
            for v in arr {
                match v {
                    redis::Value::ServerError(e) => results.push(RedisCmdResult {
                        result: String::new(),
                        error: format!("{:?}", e),
                    }),
                    other => results.push(RedisCmdResult {
                        result: format_redis_result(&other),
                        error: String::new(),
                    }),
                }
            }
            Ok(RedisTransactionResult {
                results,
                aborted: false,
                error: String::new(),
            })
        }
        Ok(other) => {
            results.push(RedisCmdResult {
                result: format_redis_result(&other),
                error: String::new(),
            });
            Ok(RedisTransactionResult {
                results,
                aborted: false,
                error: String::new(),
            })
        }
        Err(e) => Ok(RedisTransactionResult {
            results,
            aborted: false,
            error: e,
        }),
    }
}

#[tauri::command]
pub async fn redis_queue_enqueue(
    state: State<'_, AppState>,
    id: String,
    queue: String,
    payload: String,
    mode: String,
) -> Result<String, String> {
    let rc = state.redis.get(&id).await?;
    if mode == "stream" {
        let mut c = redis::cmd("XADD");
        c.arg(&queue).arg("*").arg("payload").arg(&payload);
        let val = rc.exec_cmd(&c).await?;
        return Ok(value_to_string(&val));
    }
    let mut c = redis::cmd("RPUSH");
    c.arg(&queue).arg(&payload);
    rc.exec_cmd(&c).await?;
    Ok("ok".to_string())
}

fn parse_stream_entry(entry: &[redis::Value]) -> (String, serde_json::Value) {
    let entry_id = entry.first().map(value_to_string).unwrap_or_default();
    let mut payload_val = serde_json::Value::Null;
    if let Some(redis::Value::Array(kvs)) = entry.get(1) {
        let mut map = serde_json::Map::new();
        let mut i = 0;
        while i + 1 < kvs.len() {
            map.insert(
                value_to_string(&kvs[i]),
                serde_json::Value::String(value_to_string(&kvs[i + 1])),
            );
            i += 2;
        }
        payload_val = if map.len() == 1 && map.contains_key("payload") {
            map.remove("payload").unwrap_or(serde_json::Value::Null)
        } else {
            serde_json::Value::Object(map)
        };
    }
    (entry_id, payload_val)
}

#[tauri::command]
pub async fn redis_queue_dequeue(
    state: State<'_, AppState>,
    id: String,
    queue: String,
    mode: String,
    timeout: i64,
) -> Result<Option<RedisQueueItem>, String> {
    let rc = state.redis.get(&id).await?;
    if mode == "stream" {
        if timeout <= 0 {
            // Atomic read + delete via Lua so concurrent consumers cannot receive the same message.
            const SCRIPT: &str = r#"
local entries = redis.call('XRANGE', KEYS[1], '-', '+', 'COUNT', 1)
if #entries == 0 then return nil end
local entry = entries[1]
redis.call('XDEL', KEYS[1], entry[1])
return entry
"#;
            let mut eval = redis::cmd("EVAL");
            eval.arg(SCRIPT).arg(1).arg(&queue);
            let val = rc.exec_cmd(&eval).await?;
            if let redis::Value::Array(entry) = val {
                let (entry_id, payload_val) = parse_stream_entry(&entry);
                return Ok(Some(RedisQueueItem {
                    id: entry_id,
                    payload: payload_val,
                    empty: false,
                }));
            }
            return Ok(Some(RedisQueueItem {
                id: String::new(),
                payload: serde_json::Value::Null,
                empty: true,
            }));
        }

        let cli = rc
            .single_client
            .as_ref()
            .ok_or_else(|| "集群模式下暂不支持阻塞 Stream 出队".to_string())?;
        let mut dedicated = cli
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| format!("获取独立 Stream 连接失败: {}", e))?;
        let cur_db = rc.cur_db.load(Ordering::Relaxed);
        if cur_db > 0 {
            let _: redis::Value = redis::cmd("SELECT")
                .arg(cur_db)
                .query_async(&mut dedicated)
                .await
                .map_err(|e| format!("切换 Stream 连接数据库失败: {}", e))?;
        }
        let val: redis::Value = redis::cmd("XREAD")
            .arg("COUNT")
            .arg(1)
            .arg("BLOCK")
            .arg(timeout * 1000)
            .arg("STREAMS")
            .arg(&queue)
            .arg("0-0")
            .query_async(&mut dedicated)
            .await
            .map_err(|e| e.to_string())?;
        if let redis::Value::Array(streams) = val {
            if let Some(redis::Value::Array(stream_pair)) = streams.first() {
                if let Some(redis::Value::Array(entries)) = stream_pair.get(1) {
                    if let Some(redis::Value::Array(entry)) = entries.first() {
                        let (entry_id, payload_val) = parse_stream_entry(entry);
                        if !entry_id.is_empty() {
                            let deleted: redis::Value = redis::cmd("XDEL")
                                .arg(&queue)
                                .arg(&entry_id)
                                .query_async(&mut dedicated)
                                .await
                                .map_err(|e| {
                                    format!("Stream 出队后删除消息 {} 失败: {}", entry_id, e)
                                })?;
                            if value_to_i64(&deleted).unwrap_or(0) == 0 {
                                return Err(format!(
                                    "Stream 消息 {} 已被其他消费者移除或删除失败",
                                    entry_id
                                ));
                            }
                        }
                        return Ok(Some(RedisQueueItem {
                            id: entry_id,
                            payload: payload_val,
                            empty: false,
                        }));
                    }
                }
            }
        }
        return Ok(Some(RedisQueueItem {
            id: String::new(),
            payload: serde_json::Value::Null,
            empty: true,
        }));
    }

    if timeout > 0 {
        if let Some(cli) = &rc.single_client {
            let mut dedicated = cli
                .get_multiplexed_async_connection()
                .await
                .map_err(|e| e.to_string())?;
            let cur_db = rc.cur_db.load(Ordering::Relaxed);
            if cur_db > 0 {
                let _: redis::Value = redis::cmd("SELECT")
                    .arg(cur_db)
                    .query_async(&mut dedicated)
                    .await
                    .map_err(|e| e.to_string())?;
            }
            let val: redis::Value = redis::cmd("BLPOP")
                .arg(&queue)
                .arg(timeout)
                .query_async(&mut dedicated)
                .await
                .map_err(|e| e.to_string())?;
            if let redis::Value::Array(arr) = val {
                if arr.len() >= 2 {
                    return Ok(Some(RedisQueueItem {
                        id: String::new(),
                        payload: serde_json::Value::String(value_to_string(&arr[1])),
                        empty: false,
                    }));
                }
            }
            return Ok(Some(RedisQueueItem {
                id: String::new(),
                payload: serde_json::Value::Null,
                empty: true,
            }));
        }
    }

    let mut c = redis::cmd("LPOP");
    c.arg(&queue);
    let val = rc.exec_cmd(&c).await?;
    if matches!(val, redis::Value::Nil) {
        return Ok(Some(RedisQueueItem {
            id: String::new(),
            payload: serde_json::Value::Null,
            empty: true,
        }));
    }
    Ok(Some(RedisQueueItem {
        id: String::new(),
        payload: serde_json::Value::String(value_to_string(&val)),
        empty: false,
    }))
}

#[tauri::command]
pub async fn redis_queue_length(
    state: State<'_, AppState>,
    id: String,
    queue: String,
    mode: String,
) -> Result<i64, String> {
    let rc = state.redis.get(&id).await?;
    let cmd_name = if mode == "stream" { "XLEN" } else { "LLEN" };
    let mut c = redis::cmd(cmd_name);
    c.arg(&queue);
    let val = rc.exec_cmd(&c).await?;
    Ok(value_to_i64(&val).unwrap_or(0))
}

#[tauri::command]
pub async fn redis_slow_log(
    state: State<'_, AppState>,
    id: String,
    count: i64,
) -> Result<Vec<RedisSlowLogEntry>, String> {
    let rc = state.redis.get(&id).await?;
    let n = if count <= 0 { 50 } else { count };
    let mut c = redis::cmd("SLOWLOG");
    c.arg("GET").arg(n);
    let val = rc.exec_cmd(&c).await?;
    let mut entries = Vec::new();
    if let redis::Value::Array(items) = val {
        for item in items {
            if let redis::Value::Array(fields) = item {
                if fields.len() >= 4 {
                    let entry_id = value_to_i64(&fields[0]).unwrap_or(0);
                    let ts = value_to_i64(&fields[1]).unwrap_or(0);
                    let duration = value_to_i64(&fields[2]).unwrap_or(0);
                    let cmd_str = match &fields[3] {
                        redis::Value::Array(args) => args
                            .iter()
                            .map(value_to_string)
                            .collect::<Vec<_>>()
                            .join(" "),
                        other => value_to_string(other),
                    };
                    let client = fields.get(4).map(value_to_string).unwrap_or_default();
                    entries.push(RedisSlowLogEntry {
                        id: entry_id,
                        timestamp: ts,
                        duration,
                        command: cmd_str,
                        client,
                    });
                }
            }
        }
    }
    Ok(entries)
}

#[tauri::command]
pub async fn redis_info(
    state: State<'_, AppState>,
    id: String,
    section: String,
) -> Result<String, String> {
    let rc = state.redis.get(&id).await?;
    let mut c = redis::cmd("INFO");
    if !section.trim().is_empty() {
        c.arg(section.trim());
    }
    let val = rc.exec_cmd(&c).await?;
    Ok(value_to_string(&val))
}

#[tauri::command]
pub async fn redis_monitor(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<RedisMonitorInfo>, String> {
    let rc = state.redis.get(&id).await?;
    let mut info = RedisMonitorInfo {
        breaker: rc.breaker.state(),
        hits: 0,
        misses: 0,
        timeouts: rc.timeout_count.load(Ordering::Relaxed),
        total_conns: 1,
        idle_conns: 1,
        stale_conns: 0,
        mode: rc.mode.clone(),
        serialization: rc.ser.clone(),
        version: String::new(),
        memory_used: String::new(),
        uptime_days: String::new(),
        connected_clients: String::new(),
    };

    let c = redis::cmd("INFO");
    if let Ok(val) = rc.exec_cmd(&c).await {
        let raw_info = value_to_string(&val);
        for line in raw_info.lines() {
            let line = line.trim();
            if let Some(v) = line.strip_prefix("redis_version:") {
                info.version = v.to_string();
            } else if let Some(v) = line.strip_prefix("used_memory_human:") {
                info.memory_used = v.to_string();
            } else if let Some(v) = line.strip_prefix("uptime_in_days:") {
                info.uptime_days = v.to_string();
            } else if let Some(v) = line.strip_prefix("connected_clients:") {
                info.connected_clients = v.to_string();
            } else if let Some(v) = line.strip_prefix("keyspace_hits:") {
                info.hits = v.trim().parse::<i64>().unwrap_or(0);
            } else if let Some(v) = line.strip_prefix("keyspace_misses:") {
                info.misses = v.trim().parse::<i64>().unwrap_or(0);
            }
        }
    }

    Ok(Some(info))
}

