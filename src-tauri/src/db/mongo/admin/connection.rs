use crate::core::ServerConfig;
use crate::db::mongo::manager::{
    build_mongo_options, detect_topology, doc_to_json, normalize_bson_value, parse_mongo_uri_inner,
    server_version,
};
use crate::storage;
use crate::AppState;
use futures_util::TryStreamExt;
use mongodb::bson::{doc, Bson, Document};
use mongodb::Client;
use std::time::{Duration, Instant};
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn mongo_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, String> {
    let cfg = state
        .store
        .get(&id)
        .ok_or_else(|| "服务器配置不存在".to_string())?;
    storage::log_info(format!(
        "正在发起 MongoDB 连接: ID={}, 名称={}, 主机={}:{}",
        cfg.id, cfg.name, cfg.host, cfg.port
    ));
    state
        .mongo
        .open_with_app(id.clone(), cfg.clone(), Some(app.clone()))
        .await?;
    storage::log_info(format!(
        "MongoDB 连接成功: ID={}, 主机={}:{}",
        id, cfg.host, cfg.port
    ));
    state
        .agent
        .emit_subagents_sync(&app, &state.conn_managers())
        .await;
    Ok(true)
}

#[tauri::command]
pub async fn mongo_close(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    storage::log_info(format!("关闭 MongoDB 连接: ID={}", id));
    state.mongo.close(&id).await;
    state.agent.on_proto_disconnected(&app, "mongo", &id).await;
    state
        .agent
        .emit_subagents_sync(&app, &state.conn_managers())
        .await;
    Ok(())
}

#[tauri::command]
pub async fn mongo_parse_uri(uri: String) -> Result<serde_json::Value, String> {
    let info = parse_mongo_uri_inner(&uri)?;
    serde_json::to_value(info).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn mongo_test_connection(cfg: ServerConfig) -> Result<serde_json::Value, String> {
    let (opts, _temp_pem) = build_mongo_options(&cfg).await?;
    let start = Instant::now();
    let client = Client::with_options(opts).map_err(|e| format!("连接失败: {}", e))?;

    tokio::time::timeout(
        Duration::from_secs(10),
        client.database("admin").run_command(doc! { "ping": 1 }),
    )
    .await
    .map_err(|_| "探活超时".to_string())?
    .map_err(|e| format!("探活失败: {}", e))?;

    let latency_ms = start.elapsed().as_millis() as i64;
    let hello = client
        .database("admin")
        .run_command(doc! { "hello": 1 })
        .await
        .unwrap_or_default();
    let version = server_version(&client).await;

    Ok(serde_json::json!({
        "ok": true,
        "latencyMs": latency_ms,
        "topology": detect_topology(&hello),
        "version": version,
    }))
}

#[tauri::command]
pub async fn mongo_health_check(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<serde_json::Value>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let start = Instant::now();
    let ping_res = mc
        .client
        .database("admin")
        .run_command(doc! { "ping": 1 })
        .await;
    let latency = start.elapsed().as_millis() as i64;
    mc.track(start, ping_res.is_err());

    if let Err(e) = ping_res {
        mc.check_transport_error(&e);
        return Ok(Some(serde_json::json!({
            "ok": false,
            "latencyMs": latency,
            "error": e.to_string(),
        })));
    }

    let mut res = serde_json::Map::new();
    res.insert("ok".to_string(), serde_json::Value::Bool(true));
    res.insert("latencyMs".to_string(), serde_json::json!(latency));

    if let Ok(hello) = mc
        .client
        .database("admin")
        .run_command(doc! { "hello": 1 })
        .await
    {
        res.insert(
            "topology".to_string(),
            serde_json::Value::String(detect_topology(&hello)),
        );
        if let Some(p) = hello.get("primary") {
            res.insert("primary".to_string(), normalize_bson_value(p));
        }
        if let Some(s) = hello.get("setName") {
            res.insert("setName".to_string(), normalize_bson_value(s));
        }
        if let Some(w) = hello.get("isWritablePrimary") {
            res.insert("isWritablePrimary".to_string(), normalize_bson_value(w));
        }
        if let Ok(hosts) = hello.get_array("hosts") {
            let list: Vec<String> = hosts
                .iter()
                .filter_map(|h| h.as_str().map(|s| s.to_string()))
                .collect();
            res.insert("hosts".to_string(), serde_json::json!(list));
        }
    }
    res.insert(
        "version".to_string(),
        serde_json::Value::String(server_version(&mc.client).await),
    );

    Ok(Some(serde_json::Value::Object(res)))
}

#[tauri::command]
pub async fn mongo_server_status(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<serde_json::Value>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let start = Instant::now();
    let mut res = mc
        .client
        .database("admin")
        .run_command(doc! { "serverStatus": 1 })
        .await;
    if res.is_err() && !mc.cfg.database.is_empty() && mc.cfg.database != "admin" {
        res = mc
            .client
            .database(&mc.cfg.database)
            .run_command(doc! { "serverStatus": 1 })
            .await;
    }
    mc.track(start, res.is_err());
    let st = res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })?;
    let mut norm = match normalize_bson_value(&Bson::Document(st)) {
        serde_json::Value::Object(m) => m,
        _ => serde_json::Map::new(),
    };
    norm.insert("client".to_string(), mc.stats.snapshot());
    Ok(Some(serde_json::Value::Object(norm)))
}

#[tauri::command]
pub async fn mongo_client_stats(
    state: State<'_, AppState>,
    id: String,
) -> Result<serde_json::Value, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let mut out = mc.stats.snapshot();
    if let Some(obj) = out.as_object_mut() {
        obj.insert(
            "maxPoolSize".to_string(),
            serde_json::json!(mc.cfg.mongo_max_pool_size),
        );
        obj.insert(
            "minPoolSize".to_string(),
            serde_json::json!(mc.cfg.mongo_min_pool_size),
        );
    }
    Ok(out)
}

#[tauri::command]
pub async fn mongo_current_ops(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<String>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let pipeline = vec![
        doc! { "$currentOp": { "allUsers": true } },
        doc! { "$match": { "active": true } },
        doc! { "$limit": 50 },
    ];
    let cur = mc
        .client
        .database("admin")
        .aggregate(pipeline)
        .await
        .map_err(|e| {
            mc.check_transport_error(&e);
            e.to_string()
        })?;
    let docs: Vec<Document> = cur.try_collect().await.map_err(|e| e.to_string())?;
    Ok(docs.iter().map(doc_to_json).collect())
}
