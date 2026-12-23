use crate::db::redis::manager::{extract_config_value, value_to_i64};
use crate::AppState;
use chrono::Utc;
use futures_util::StreamExt;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;

#[tauri::command]
pub async fn redis_publish(
    state: State<'_, AppState>,
    id: String,
    channel: String,
    message: String,
) -> Result<i64, String> {
    let rc = state.redis.get(&id).await?;
    let mut c = redis::cmd("PUBLISH");
    c.arg(&channel).arg(&message);
    let val = rc.exec_cmd(&c).await?;
    Ok(value_to_i64(&val).unwrap_or(0))
}

#[tauri::command]
pub async fn redis_subscribe(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    channel: String,
) -> Result<(), String> {
    let rc = state.redis.get(&id).await?;
    let mut subs = rc.pubsubs.lock().await;
    if subs.contains_key(&channel) {
        return Ok(());
    }
    let cli = rc
        .single_client
        .as_ref()
        .ok_or_else(|| "当前连接模式不支持独立 PubSub 通道".to_string())?
        .clone();
    let mut pubsub = cli
        .get_async_pubsub()
        .await
        .map_err(|e| format!("开启 PubSub 失败: {}", e))?;
    pubsub
        .subscribe(&channel)
        .await
        .map_err(|e| format!("订阅频道失败: {}", e))?;

    let sub_id = rc.next_sub_id.fetch_add(1, Ordering::Relaxed) + 1;
    let (tx, mut rx) = oneshot::channel::<()>();
    subs.insert(channel.clone(), (sub_id, tx));
    drop(subs);

    let rc_cleanup = Arc::clone(&rc);
    let sub_key = channel;
    let event_name = format!("redis:pubsub:{}", id);
    tokio::spawn(async move {
        let mut stream = pubsub.into_on_message();
        loop {
            tokio::select! {
                _ = &mut rx => break,
                maybe_msg = stream.next() => {
                    match maybe_msg {
                        Some(msg) => {
                            let ch = msg.get_channel_name().to_string();
                            let pat: String = msg.get_pattern().unwrap_or_default();
                            let payload: String = msg.get_payload().unwrap_or_default();
                            let _ = app.emit(&event_name, serde_json::json!({
                                "channel": ch,
                                "pattern": pat,
                                "payload": payload,
                                "ts": Utc::now().timestamp_millis(),
                            }));
                        }
                        None => break,
                    }
                }
            }
        }
        let mut subs = rc_cleanup.pubsubs.lock().await;
        if subs.get(&sub_key).map(|(sid, _)| *sid) == Some(sub_id) {
            subs.remove(&sub_key);
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn redis_psubscribe(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    pattern: String,
) -> Result<(), String> {
    let rc = state.redis.get(&id).await?;
    let sub_key = format!("~{}", pattern);
    let mut subs = rc.pubsubs.lock().await;
    if subs.contains_key(&sub_key) {
        return Ok(());
    }
    let cli = rc
        .single_client
        .as_ref()
        .ok_or_else(|| "当前连接模式不支持独立 PubSub 通道".to_string())?
        .clone();
    let mut pubsub = cli
        .get_async_pubsub()
        .await
        .map_err(|e| format!("开启 PSubscribe 失败: {}", e))?;
    pubsub
        .psubscribe(&pattern)
        .await
        .map_err(|e| format!("模式订阅失败: {}", e))?;

    let sub_id = rc.next_sub_id.fetch_add(1, Ordering::Relaxed) + 1;
    let (tx, mut rx) = oneshot::channel::<()>();
    subs.insert(sub_key.clone(), (sub_id, tx));
    drop(subs);

    let rc_cleanup = Arc::clone(&rc);
    let event_name = format!("redis:pubsub:{}", id);
    tokio::spawn(async move {
        let mut stream = pubsub.into_on_message();
        loop {
            tokio::select! {
                _ = &mut rx => break,
                maybe_msg = stream.next() => {
                    match maybe_msg {
                        Some(msg) => {
                            let ch = msg.get_channel_name().to_string();
                            let pat: String = msg.get_pattern().unwrap_or_default();
                            let payload: String = msg.get_payload().unwrap_or_default();
                            let _ = app.emit(&event_name, serde_json::json!({
                                "channel": ch,
                                "pattern": pat,
                                "payload": payload,
                                "ts": Utc::now().timestamp_millis(),
                            }));
                        }
                        None => break,
                    }
                }
            }
        }
        let mut subs = rc_cleanup.pubsubs.lock().await;
        if subs.get(&sub_key).map(|(sid, _)| *sid) == Some(sub_id) {
            subs.remove(&sub_key);
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn redis_unsubscribe(
    state: State<'_, AppState>,
    id: String,
    channel: String,
    is_pattern: Option<bool>,
) -> Result<(), String> {
    let rc = state.redis.get(&id).await?;
    let sub_key = if is_pattern.unwrap_or(false) && !channel.starts_with('~') {
        format!("~{}", channel)
    } else {
        channel
    };
    let mut subs = rc.pubsubs.lock().await;
    if let Some((_, tx)) = subs.remove(&sub_key) {
        let _ = tx.send(());
    }
    Ok(())
}

#[tauri::command]
pub async fn redis_subscriptions(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<String>, String> {
    let rc = state.redis.get(&id).await?;
    let subs = rc.pubsubs.lock().await;
    Ok(subs.keys().cloned().collect())
}

#[tauri::command]
pub async fn redis_keyspace_notify(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    db: i64,
    event: String,
    confirm_config_set: Option<bool>,
) -> Result<(), String> {
    let rc = state.redis.get(&id).await?;
    let trimmed_event = event.trim();
    if trimmed_event.is_empty() || trimmed_event == "off" {
        {
            let mut ks = rc.kssub.lock().await;
            if let Some(old_tx) = ks.take() {
                let _ = old_tx.send(());
            }
        }
        let orig_val = {
            let mut orig = rc.original_ks_events.lock().await;
            orig.take()
        };
        if let Some(val) = orig_val {
            let mut cfg_restore = redis::cmd("CONFIG");
            cfg_restore.arg("SET").arg("notify-keyspace-events").arg(&val);
            rc.exec_cmd(&cfg_restore).await.map_err(|e| {
                format!(
                    "已停止键事件监听，但恢复 notify-keyspace-events 为 \"{}\" 失败: {}",
                    val, e
                )
            })?;
        }
        return Ok(());
    }

    let mut cfg_get = redis::cmd("CONFIG");
    cfg_get.arg("GET").arg("notify-keyspace-events");
    let get_res = rc
        .exec_cmd(&cfg_get)
        .await
        .map_err(|e| format!("读取 Redis 配置 notify-keyspace-events 失败: {}", e))?;
    let current = extract_config_value(&get_res, "notify-keyspace-events").unwrap_or_default();

    let already_enabled = current.contains('E')
        && (current.contains('A') || (trimmed_event == "expired" && current.contains('x')));

    let mut changed_config = false;
    if !already_enabled {
        if !confirm_config_set.unwrap_or(false) {
            return Err(format!(
                "CONFIG_CONFIRM_REQUIRED:当前 notify-keyspace-events 为 \"{}\"，开启键事件监听需要修改 Redis 全局配置为 \"KEA\"",
                current
            ));
        }
        let mut cfg_set = redis::cmd("CONFIG");
        cfg_set.arg("SET").arg("notify-keyspace-events").arg("KEA");
        rc.exec_cmd(&cfg_set)
            .await
            .map_err(|e| format!("修改 Redis 全局配置 notify-keyspace-events 失败: {}", e))?;
        changed_config = true;
        let mut orig = rc.original_ks_events.lock().await;
        if orig.is_none() {
            *orig = Some(current.clone());
        }
    }

    let restore_on_err = |rc: Arc<crate::db::redis::manager::RedisClientEntry>,
                          prev: String,
                          changed: bool| async move {
        if changed {
            let mut cfg_restore = redis::cmd("CONFIG");
            cfg_restore.arg("SET").arg("notify-keyspace-events").arg(&prev);
            let _ = rc.exec_cmd(&cfg_restore).await;
            let mut orig = rc.original_ks_events.lock().await;
            if orig.as_deref() == Some(prev.as_str()) {
                *orig = None;
            }
        }
    };

    let cli = match rc.single_client.as_ref().cloned() {
        Some(c) => c,
        None => {
            restore_on_err(Arc::clone(&rc), current, changed_config).await;
            return Err("当前连接模式不支持独立 Keyspace PubSub 通道".to_string());
        }
    };

    let mut pubsub = match cli.get_async_pubsub().await {
        Ok(p) => p,
        Err(e) => {
            restore_on_err(Arc::clone(&rc), current, changed_config).await;
            return Err(format!("建立 Keyspace PubSub 连接失败: {}", e));
        }
    };

    let pattern = if db >= 0 {
        format!("__keyevent@{}__:{}", db, trimmed_event)
    } else {
        format!("__keyevent@*__:{}", trimmed_event)
    };
    if let Err(e) = pubsub.psubscribe(&pattern).await {
        restore_on_err(Arc::clone(&rc), current, changed_config).await;
        return Err(format!("订阅键事件 {} 失败: {}", pattern, e));
    }

    let (tx, mut rx) = oneshot::channel::<()>();
    {
        let mut ks = rc.kssub.lock().await;
        if let Some(old_tx) = ks.take() {
            let _ = old_tx.send(());
        }
        *ks = Some(tx);
    }

    let event_name = format!("redis:keyspace:{}", id);
    tokio::spawn(async move {
        let mut stream = pubsub.into_on_message();
        loop {
            tokio::select! {
                _ = &mut rx => break,
                maybe_msg = stream.next() => {
                    match maybe_msg {
                        Some(msg) => {
                            let ch = msg.get_channel_name().to_string();
                            let key_name: String = msg.get_payload().unwrap_or_default();
                            let ev = ch.split(':').nth(1).unwrap_or("").to_string();
                            let _ = app.emit(&event_name, serde_json::json!({
                                "db": db,
                                "key": key_name,
                                "event": ev,
                                "ts": Utc::now().timestamp_millis(),
                            }));
                        }
                        None => break,
                    }
                }
            }
        }
    });
    Ok(())
}

