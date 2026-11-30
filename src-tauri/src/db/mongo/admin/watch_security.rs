use crate::db::mongo::manager::{
    bson_to_json, doc_to_json, normalize_bson_value, parse_json_array,
};
use crate::db::mongo::types::{MongoCreateUserReq, MongoUpdateUserReq};
use crate::AppState;
use chrono::Utc;
use futures_util::{StreamExt, TryStreamExt};
use mongodb::bson::{doc, Bson, Document};
use mongodb::options::FullDocumentType;
use std::time::Instant;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;

#[tauri::command]
pub async fn mongo_watch(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    scope: String,
    db_name: String,
    coll: String,
    pipeline_json: String,
    full_document: String,
) -> Result<String, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let watch_key = format!("{}:{}:{}", scope, db_name, coll);
    {
        let streams = mc.streams.lock().await;
        if streams.contains_key(&watch_key) {
            return Ok(watch_key);
        }
    }

    let pipeline = if !pipeline_json.trim().is_empty() {
        parse_json_array(&pipeline_json)?
    } else {
        Vec::new()
    };

    let fd_type = match full_document.trim().to_lowercase().as_str() {
        "updatelookup" => Some(FullDocumentType::UpdateLookup),
        "whenavailable" => Some(FullDocumentType::WhenAvailable),
        "required" => Some(FullDocumentType::Required),
        _ => None,
    };

    let stream_res = match scope.trim().to_lowercase().as_str() {
        "deployment" => {
            let mut w = mc.client.watch().pipeline(pipeline);
            if let Some(fd) = fd_type {
                w = w.full_document(fd);
            }
            w.await
        }
        "database" => {
            if db_name.trim().is_empty() {
                return Err("监听数据库变更需要指定数据库名".to_string());
            }
            let db_obj = mc.client.database(&db_name);
            let mut w = db_obj.watch().pipeline(pipeline);
            if let Some(fd) = fd_type {
                w = w.full_document(fd);
            }
            w.await
        }
        _ => {
            if db_name.trim().is_empty() || coll.trim().is_empty() {
                return Err("监听集合变更需要指定数据库与集合名".to_string());
            }
            let coll_obj = mc
                .client
                .database(&db_name)
                .collection::<Document>(&coll);
            let mut w = coll_obj.watch().pipeline(pipeline);
            if let Some(fd) = fd_type {
                w = w.full_document(fd);
            }
            w.await
        }
    };

    let raw_stream = stream_res
        .map_err(|e| format!("开启变更流失败（需要副本集或分片集群）: {}", e))?
        .with_type::<Document>();

    let (stop_tx, mut stop_rx) = oneshot::channel::<()>();
    {
        let mut streams = mc.streams.lock().await;
        streams.insert(watch_key.clone(), stop_tx);
    }

    let event_name = format!("mongo:change:{}", id);
    let key_clone = watch_key.clone();
    let mc_clone = mc.clone();
    tokio::spawn(async move {
        let mut stream = raw_stream;
        loop {
            tokio::select! {
                _ = &mut stop_rx => break,
                next_ev = stream.next() => {
                    match next_ev {
                        Some(Ok(evt_doc)) => {
                            let op_type = evt_doc.get_str("operationType").unwrap_or("").to_string();
                            let ns_json = evt_doc.get("ns").map(bson_to_json).unwrap_or_default();
                            let doc_str = doc_to_json(&evt_doc);
                            let evt_val = Bson::Document(evt_doc).into_relaxed_extjson();
                            let _ = app.emit(&event_name, serde_json::json!({
                                "watchKey": key_clone,
                                "operation": op_type,
                                "ns": ns_json,
                                "document": doc_str,
                                "event": evt_val,
                                "error": "",
                                "ts": Utc::now().timestamp_millis(),
                            }));
                        }
                        Some(Err(e)) => {
                            let _ = app.emit(&event_name, serde_json::json!({
                                "watchKey": key_clone,
                                "event": serde_json::Value::Null,
                                "error": e.to_string(),
                                "ts": Utc::now().timestamp_millis(),
                            }));
                            break;
                        }
                        None => break,
                    }
                }
            }
        }
        let mut streams = mc_clone.streams.lock().await;
        streams.remove(&key_clone);
    });

    Ok(watch_key)
}

#[tauri::command]
pub async fn mongo_unwatch(
    state: State<'_, AppState>,
    id: String,
    watch_key: String,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let mut streams = mc.streams.lock().await;
    if let Some(tx) = streams.remove(&watch_key) {
        let _ = tx.send(());
    }
    Ok(())
}

#[tauri::command]
pub async fn mongo_watch_list(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<String>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let streams = mc.streams.lock().await;
    let mut keys: Vec<String> = streams.keys().cloned().collect();
    keys.sort();
    Ok(keys)
}

#[tauri::command]
pub async fn mongo_users(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
) -> Result<Vec<serde_json::Value>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let target_db = if db_name.trim().is_empty() {
        "admin"
    } else {
        db_name.trim()
    };
    let start = Instant::now();
    let res = mc
        .client
        .database(target_db)
        .run_command(doc! { "usersInfo": 1 })
        .await;
    mc.track(start, res.is_err());
    let cmd_res = res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })?;

    let mut out = Vec::new();
    if let Ok(users) = cmd_res.get_array("users") {
        for u in users {
            if let Bson::Document(u_doc) = u {
                let user = u_doc.get_str("user").unwrap_or("").to_string();
                let db = u_doc.get_str("db").unwrap_or("").to_string();
                let mut roles = Vec::new();
                if let Ok(r_arr) = u_doc.get_array("roles") {
                    for r in r_arr {
                        if let Bson::Document(r_doc) = r {
                            roles.push(serde_json::json!({
                                "role": r_doc.get_str("role").unwrap_or(""),
                                "db": r_doc.get_str("db").unwrap_or(""),
                            }));
                        }
                    }
                }
                let mut item = serde_json::Map::new();
                item.insert("user".to_string(), serde_json::Value::String(user));
                item.insert("db".to_string(), serde_json::Value::String(db));
                item.insert("roles".to_string(), serde_json::Value::Array(roles));
                if let Some(cd) = u_doc.get("customData") {
                    item.insert("customData".to_string(), normalize_bson_value(cd));
                }
                out.push(serde_json::Value::Object(item));
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn mongo_create_user(
    state: State<'_, AppState>,
    id: String,
    req: serde_json::Value,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let r: MongoCreateUserReq =
        serde_json::from_value(req).map_err(|e| format!("参数解析失败: {}", e))?;
    if r.user.trim().is_empty() || r.pwd.trim().is_empty() {
        return Err("用户名和密码不能为空".to_string());
    }
    let target_db = if r.db.trim().is_empty() {
        "admin".to_string()
    } else {
        r.db.trim().to_string()
    };
    let roles_bson: Vec<Bson> = r
        .roles
        .into_iter()
        .map(|role| {
            let rdb = if role.db.trim().is_empty() {
                target_db.clone()
            } else {
                role.db.trim().to_string()
            };
            Bson::Document(doc! { "role": role.role, "db": rdb })
        })
        .collect();

    let cmd = doc! {
        "createUser": r.user,
        "pwd": r.pwd,
        "roles": roles_bson,
    };
    let start = Instant::now();
    let res = mc.client.database(&target_db).run_command(cmd).await;
    mc.track(start, res.is_err());
    res.map(|_| ()).map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_update_user(
    state: State<'_, AppState>,
    id: String,
    req: serde_json::Value,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let r: MongoUpdateUserReq =
        serde_json::from_value(req).map_err(|e| format!("参数解析失败: {}", e))?;
    if r.user.trim().is_empty() {
        return Err("用户名不能为空".to_string());
    }
    let target_db = if r.db.trim().is_empty() {
        "admin".to_string()
    } else {
        r.db.trim().to_string()
    };
    let mut cmd = doc! { "updateUser": r.user };
    if !r.pwd.trim().is_empty() {
        cmd.insert("pwd", r.pwd);
    }
    if !r.roles.is_empty() {
        let roles_bson: Vec<Bson> = r
            .roles
            .into_iter()
            .map(|role| {
                let rdb = if role.db.trim().is_empty() {
                    target_db.clone()
                } else {
                    role.db.trim().to_string()
                };
                Bson::Document(doc! { "role": role.role, "db": rdb })
            })
            .collect();
        cmd.insert("roles", roles_bson);
    }
    let start = Instant::now();
    let res = mc.client.database(&target_db).run_command(cmd).await;
    mc.track(start, res.is_err());
    res.map(|_| ()).map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_drop_user(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    username: String,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let target_db = if db_name.trim().is_empty() {
        "admin"
    } else {
        db_name.trim()
    };
    let start = Instant::now();
    let res = mc
        .client
        .database(target_db)
        .run_command(doc! { "dropUser": username })
        .await;
    mc.track(start, res.is_err());
    res.map(|_| ()).map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_get_profiling_status(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
) -> Result<serde_json::Value, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let target_db = if db_name.trim().is_empty() {
        "admin"
    } else {
        db_name.trim()
    };
    let start = Instant::now();
    let res = mc
        .client
        .database(target_db)
        .run_command(doc! { "profile": -1 })
        .await;
    mc.track(start, res.is_err());
    let doc_res = res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })?;
    Ok(normalize_bson_value(&Bson::Document(doc_res)))
}

#[tauri::command]
pub async fn mongo_set_profiling_status(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    level: i64,
    slowms: i64,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let target_db = if db_name.trim().is_empty() {
        "admin"
    } else {
        db_name.trim()
    };
    let slow_ms = if slowms <= 0 { 100 } else { slowms };
    let cmd = doc! {
        "profile": level as i32,
        "slowms": slow_ms as i32,
    };
    let start = Instant::now();
    let res = mc.client.database(target_db).run_command(cmd).await;
    mc.track(start, res.is_err());
    res.map(|_| ()).map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_slow_queries(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    limit: i64,
) -> Result<Vec<String>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let target_db = if db_name.trim().is_empty() {
        "admin"
    } else {
        db_name.trim()
    };
    let lim = if limit <= 0 { 100 } else { limit };
    let start = Instant::now();
    let coll = mc
        .client
        .database(target_db)
        .collection::<Document>("system.profile");
    let cur_res = coll
        .find(Document::new())
        .sort(doc! { "ts": -1 })
        .limit(lim)
        .await;
    mc.track(start, cur_res.is_err());
    let cur = cur_res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })?;
    let raws: Vec<Document> = cur.try_collect().await.map_err(|e| e.to_string())?;
    Ok(raws.iter().map(doc_to_json).collect())
}
