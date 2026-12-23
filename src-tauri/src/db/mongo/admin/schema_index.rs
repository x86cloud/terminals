use crate::db::mongo::manager::{
    bson_to_json, collect_fields, detect_topology, doc_to_json, parse_json_doc,
};
use crate::AppState;
use futures_util::{StreamExt, TryStreamExt};
use mongodb::bson::{doc, Bson, Document};
use mongodb::options::IndexOptions;
use mongodb::IndexModel;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tauri::State;

#[tauri::command]
pub async fn mongo_infer_schema(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
    sample_size: i64,
) -> Result<Vec<serde_json::Value>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let sz = if sample_size <= 0 { 200 } else { sample_size };
    let start = Instant::now();
    let pipeline = vec![doc! { "$sample": { "size": sz } }];
    let cur_res = mc
        .client
        .database(&db_name)
        .collection::<Document>(&coll)
        .aggregate(pipeline)
        .await;
    mc.track(start, cur_res.is_err());
    let mut cur = cur_res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })?;

    struct FieldInfo {
        count: usize,
        types: HashMap<&'static str, usize>,
    }

    let mut fields: HashMap<String, FieldInfo> = HashMap::new();
    let mut total = 0usize;

    while let Some(Ok(doc)) = cur.next().await {
        total += 1;
        collect_fields("", &doc, &mut |path, typ| {
            let entry = fields.entry(path).or_insert_with(|| FieldInfo {
                count: 0,
                types: HashMap::new(),
            });
            entry.count += 1;
            *entry.types.entry(typ).or_insert(0) += 1;
        });
    }

    let mut out = Vec::with_capacity(fields.len());
    for (path, fi) in fields {
        let mut main_type = "";
        let mut best = 0usize;
        let mut type_list: Vec<&str> = Vec::with_capacity(fi.types.len());
        for (t, c) in &fi.types {
            type_list.push(t);
            if *c > best {
                best = *c;
                main_type = t;
            }
        }
        type_list.sort_unstable();
        let ratio = if total > 0 {
            (fi.count as f64) / (total as f64)
        } else {
            0.0
        };
        out.push(serde_json::json!({
            "field": path,
            "type": main_type,
            "types": type_list,
            "count": fi.count,
            "presence": ratio,
            "required": ratio >= 0.999,
        }));
    }
    out.sort_by(|a, b| {
        let fa = a.get("field").and_then(|v| v.as_str()).unwrap_or("");
        let fb = b.get("field").and_then(|v| v.as_str()).unwrap_or("");
        fa.cmp(fb)
    });
    Ok(out)
}

#[tauri::command]
pub async fn mongo_get_validator(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
) -> Result<serde_json::Value, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let mut cur = mc
        .client
        .database(&db_name)
        .list_collections()
        .filter(doc! { "name": &coll })
        .await
        .map_err(|e| {
            mc.check_transport_error(&e);
            e.to_string()
        })?;

    let mut validator = String::new();
    let mut validation_level = String::new();
    let mut validation_action = String::new();

    if let Some(spec) = cur.try_next().await.map_err(|e| e.to_string())? {
        if let Some(v) = spec.options.validator {
            validator = doc_to_json(&v);
        }
        if let Some(l) = spec.options.validation_level {
            validation_level = format!("{:?}", l).to_lowercase();
        }
        if let Some(a) = spec.options.validation_action {
            validation_action = format!("{:?}", a).to_lowercase();
        }
    }

    Ok(serde_json::json!({
        "validator": validator,
        "validationLevel": validation_level,
        "validationAction": validation_action,
    }))
}

#[tauri::command]
pub async fn mongo_set_validator(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
    validator_json: String,
    level: String,
    action: String,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let validator = parse_json_doc(&validator_json)?;
    let lv = if level.trim().is_empty() {
        "strict".to_string()
    } else {
        level
    };
    let act = if action.trim().is_empty() {
        "error".to_string()
    } else {
        action
    };
    let cmd = doc! {
        "collMod": coll,
        "validator": validator,
        "validationLevel": lv,
        "validationAction": act,
    };
    let start = Instant::now();
    let res = mc.client.database(&db_name).run_command(cmd).await;
    mc.track(start, res.is_err());
    res.map(|_| ()).map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_validate_document(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
    doc_json: String,
) -> Result<Option<serde_json::Value>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let doc = parse_json_doc(&doc_json)?;
    let db = mc.client.database(&db_name);
    let collection = db.collection::<Document>(&coll);

    // Detect standalone topology first so we never send a doomed transactional write.
    let is_standalone = mc
        .client
        .database("admin")
        .run_command(doc! { "hello": 1 })
        .await
        .map(|h| detect_topology(&h) == "standalone")
        .unwrap_or(false);

    if is_standalone {
        let mut cur = db
            .list_collections()
            .filter(doc! { "name": &coll })
            .await
            .map_err(|e| e.to_string())?;
        let has_validator = match cur.try_next().await.map_err(|e| e.to_string())? {
            Some(spec) => spec
                .options
                .validator
                .as_ref()
                .map(|v| !v.is_empty())
                .unwrap_or(false),
            None => false,
        };
        if !has_validator {
            return Ok(Some(serde_json::json!({
                "valid": true,
                "mode": "no_validator",
                "note": "当前集合未配置校验规则（独立节点无需事务写入校验）",
            })));
        }
        return Ok(Some(serde_json::json!({
            "valid": false,
            "unsupported": true,
            "error": "当前 MongoDB 为独立节点（不支持事务），为避免向集合写入脏数据及触发 ChangeStream，无法执行非事务写入校验",
        })));
    }

    if let Ok(mut session) = mc.client.start_session().await {
        if session.start_transaction().await.is_ok() {
            match collection.insert_one(doc).session(&mut session).await {
                Ok(_) => {
                    let _ = session.abort_transaction().await;
                    return Ok(Some(serde_json::json!({ "valid": true })));
                }
                Err(e) => {
                    let _ = session.abort_transaction().await;
                    let msg = e.to_string();
                    if msg.contains("Transaction numbers are only allowed")
                        || msg.contains("does not support retryable writes")
                    {
                        return Ok(Some(serde_json::json!({
                            "valid": false,
                            "unsupported": true,
                            "error": "当前 MongoDB 不支持事务，为避免向集合写入脏数据及触发 ChangeStream，已拒绝非事务写入校验",
                        })));
                    }
                    return Ok(Some(serde_json::json!({
                        "valid": false,
                        "error": msg,
                    })));
                }
            }
        }
    }

    Ok(Some(serde_json::json!({
        "valid": false,
        "unsupported": true,
        "error": "当前 MongoDB 不支持事务，为避免向线上集合写入脏数据及触发 ChangeStream，已拒绝非事务写入校验",
    })))
}

#[tauri::command]
pub async fn mongo_indexes(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
) -> Result<Vec<serde_json::Value>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let start = Instant::now();
    let res = mc
        .client
        .database(&db_name)
        .collection::<Document>(&coll)
        .list_indexes()
        .await;
    mc.track(start, res.is_err());
    let mut cur = res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })?;

    let mut out = Vec::new();
    while let Some(idx) = cur.try_next().await.map_err(|e| e.to_string())? {
        let opts = idx.options.as_ref();
        let name = opts.and_then(|o| o.name.clone()).unwrap_or_default();
        let key_json = doc_to_json(&idx.keys);
        let unique = opts.and_then(|o| o.unique).unwrap_or(false);
        let sparse = opts.and_then(|o| o.sparse).unwrap_or(false);
        let mut entry = serde_json::Map::new();
        entry.insert("name".to_string(), serde_json::Value::String(name));
        entry.insert("key".to_string(), serde_json::Value::String(key_json));
        entry.insert("unique".to_string(), serde_json::Value::Bool(unique));
        entry.insert("sparse".to_string(), serde_json::Value::Bool(sparse));
        if let Some(exp) = opts.and_then(|o| o.expire_after) {
            entry.insert(
                "expireAfterSeconds".to_string(),
                serde_json::json!(exp.as_secs()),
            );
        }
        if let Some(pfe) = opts.and_then(|o| o.partial_filter_expression.as_ref()) {
            entry.insert(
                "partialFilterExpression".to_string(),
                serde_json::Value::String(bson_to_json(&Bson::Document(pfe.clone()))),
            );
        }
        out.push(serde_json::Value::Object(entry));
    }
    Ok(out)
}

#[tauri::command]
pub async fn mongo_create_index(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
    keys_json: String,
    name: String,
    unique: bool,
    sparse: bool,
    expire_after_seconds: i64,
) -> Result<String, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let keys = parse_json_doc(&keys_json).map_err(|e| format!("索引键 {}", e))?;
    if keys.is_empty() {
        return Err("索引键不能为空".to_string());
    }
    let mut idx_opts = IndexOptions::default();
    idx_opts.unique = Some(unique);
    idx_opts.sparse = Some(sparse);
    if !name.trim().is_empty() {
        idx_opts.name = Some(name.trim().to_string());
    }
    if expire_after_seconds > 0 {
        idx_opts.expire_after = Some(Duration::from_secs(expire_after_seconds as u64));
    }
    let model = IndexModel::builder().keys(keys).options(idx_opts).build();
    let start = Instant::now();
    let res = mc
        .client
        .database(&db_name)
        .collection::<Document>(&coll)
        .create_index(model)
        .await;
    mc.track(start, res.is_err());
    res.map(|r| r.index_name).map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_drop_index(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
    name: String,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    if name == "_id_" {
        return Err("_id 索引不可删除".to_string());
    }
    let start = Instant::now();
    let res = mc
        .client
        .database(&db_name)
        .collection::<Document>(&coll)
        .drop_index(&name)
        .await;
    mc.track(start, res.is_err());
    res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_index_stats(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
) -> Result<Vec<String>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let start = Instant::now();
    let cur_res = mc
        .client
        .database(&db_name)
        .collection::<Document>(&coll)
        .aggregate(vec![doc! { "$indexStats": {} }])
        .await;
    mc.track(start, cur_res.is_err());
    let cur = cur_res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })?;
    let docs: Vec<Document> = cur.try_collect().await.map_err(|e| e.to_string())?;
    Ok(docs.iter().map(doc_to_json).collect())
}
