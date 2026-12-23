use crate::db::mongo::manager::normalize_bson_value;
use crate::db::mongo::types::{MongoCloneCollReq, MongoCreateCollOptions};
use crate::AppState;
use futures_util::{StreamExt, TryStreamExt};
use mongodb::bson::{doc, Document};
use std::time::Instant;
use tauri::State;

#[tauri::command]
pub async fn mongo_databases(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<serde_json::Value>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let start = Instant::now();
    let res = mc.client.list_databases().await;
    mc.track(start, res.is_err());
    let mut dbs = res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })?;
    dbs.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(dbs
        .into_iter()
        .map(|d| {
            serde_json::json!({
                "name": d.name,
                "sizeOnDisk": d.size_on_disk,
                "empty": d.empty,
            })
        })
        .collect())
}

#[tauri::command]
pub async fn mongo_collections(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
) -> Result<Vec<serde_json::Value>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    if db_name.trim().is_empty() {
        return Err("数据库名不能为空".to_string());
    }
    let start = Instant::now();
    let res = mc.client.database(&db_name).list_collections().await;
    mc.track(start, res.is_err());
    let mut cur = res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })?;

    let mut out = Vec::new();
    while let Some(spec) = cur.try_next().await.map_err(|e| e.to_string())? {
        let mut entry = serde_json::Map::new();
        entry.insert("name".to_string(), serde_json::Value::String(spec.name));
        let type_str = match spec.collection_type {
            mongodb::results::CollectionType::View => "view",
            mongodb::results::CollectionType::Timeseries => "timeseries",
            _ => "collection",
        };
        entry.insert(
            "type".to_string(),
            serde_json::Value::String(type_str.to_string()),
        );
        if spec.options.validator.is_some() {
            entry.insert("hasValidator".to_string(), serde_json::Value::Bool(true));
        }
        if let Some(capped) = spec.options.capped {
            entry.insert("capped".to_string(), serde_json::Value::Bool(capped));
        }
        out.push(serde_json::Value::Object(entry));
    }
    out.sort_by(|a, b| {
        let na = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let nb = b.get("name").and_then(|v| v.as_str()).unwrap_or("");
        na.cmp(nb)
    });
    Ok(out)
}

#[tauri::command]
pub async fn mongo_create_database(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    first_collection: String,
) -> Result<(), String> {
    let coll = if first_collection.trim().is_empty() {
        "default".to_string()
    } else {
        first_collection
    };
    mongo_create_collection(state, id, db_name, coll).await
}

#[tauri::command]
pub async fn mongo_drop_database(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let start = Instant::now();
    let res = mc.client.database(&db_name).drop().await;
    mc.track(start, res.is_err());
    res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_create_collection(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    if coll.trim().is_empty() {
        return Err("集合名不能为空".to_string());
    }
    let start = Instant::now();
    let res = mc.client.database(&db_name).create_collection(&coll).await;
    mc.track(start, res.is_err());
    res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_drop_collection(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let start = Instant::now();
    let res = mc
        .client
        .database(&db_name)
        .collection::<Document>(&coll)
        .drop()
        .await;
    mc.track(start, res.is_err());
    res.map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_rename_collection(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
    new_name: String,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    if new_name.trim().is_empty() {
        return Err("新集合名不能为空".to_string());
    }
    let cmd = doc! {
        "renameCollection": format!("{}.{}", db_name, coll),
        "to": format!("{}.{}", db_name, new_name),
    };
    let start = Instant::now();
    let res = mc.client.database("admin").run_command(cmd).await;
    mc.track(start, res.is_err());
    res.map(|_| ()).map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_collection_stats(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
) -> Result<Option<serde_json::Value>, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let start = Instant::now();
    let pipeline = vec![doc! {
        "$collStats": {
            "storageStats": {},
            "count": {},
        }
    }];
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

    let mut out = serde_json::Map::new();
    if let Some(doc_res) = cur.next().await {
        let res = doc_res.map_err(|e| e.to_string())?;
        if let Ok(ss) = res.get_document("storageStats") {
            for key in [
                "count",
                "size",
                "avgObjSize",
                "storageSize",
                "totalIndexSize",
                "nindexes",
            ] {
                if let Some(v) = ss.get(key) {
                    out.insert(key.to_string(), normalize_bson_value(v));
                }
            }
        }
    }
    Ok(Some(serde_json::Value::Object(out)))
}

#[tauri::command]
pub async fn mongo_create_collection_advanced(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    opt: serde_json::Value,
) -> Result<(), String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let o: MongoCreateCollOptions =
        serde_json::from_value(opt).map_err(|e| format!("参数解析失败: {}", e))?;
    let name = o.name.trim();
    if name.is_empty() {
        return Err("集合名不能为空".to_string());
    }

    let mut cmd = doc! { "create": name };
    if o.capped {
        cmd.insert("capped", true);
        let size = if o.size <= 0 { 10_485_760 } else { o.size };
        cmd.insert("size", size);
        if o.max > 0 {
            cmd.insert("max", o.max);
        }
    }
    if o.is_timeseries && !o.time_field.trim().is_empty() {
        let mut ts_doc = doc! {
            "timeField": o.time_field.trim(),
        };
        if !o.meta_field.trim().is_empty() {
            ts_doc.insert("metaField", o.meta_field.trim());
        }
        let g = if o.granularity.trim().is_empty() {
            "seconds"
        } else {
            o.granularity.trim()
        };
        ts_doc.insert("granularity", g);
        cmd.insert("timeseries", ts_doc);
    }

    let start = Instant::now();
    let res = mc.client.database(&db_name).run_command(cmd).await;
    mc.track(start, res.is_err());
    res.map(|_| ()).map_err(|e| {
        mc.check_transport_error(&e);
        e.to_string()
    })
}

#[tauri::command]
pub async fn mongo_clone_collection(
    state: State<'_, AppState>,
    id: String,
    req: serde_json::Value,
) -> Result<i64, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    let r: MongoCloneCollReq =
        serde_json::from_value(req).map_err(|e| format!("参数解析失败: {}", e))?;
    let s_coll = r.source_coll.trim();
    let t_coll = r.target_coll.trim();
    if s_coll.is_empty() || t_coll.is_empty() {
        return Err("源集合名和目标集合名不能为空".to_string());
    }
    let s_db = r.source_db.trim();
    let t_db = if r.target_db.trim().is_empty() {
        s_db
    } else {
        r.target_db.trim()
    };
    if s_db == t_db && s_coll == t_coll {
        return Err("目标集合不能与源集合相同".to_string());
    }

    let start = Instant::now();
    let target_db_handle = mc.client.database(t_db);
    let existing = target_db_handle
        .list_collection_names()
        .filter(doc! { "name": t_coll })
        .await
        .map_err(|e| {
            mc.track(start, true);
            mc.check_transport_error(&e);
            format!("检查目标集合是否存在失败: {}", e)
        })?;
    let target_exists = !existing.is_empty();
    if target_exists && !r.overwrite {
        mc.track(start, true);
        return Err(format!("目标集合 {}.{} 已存在，未允许覆盖", t_db, t_coll));
    }

    let src_coll = mc.client.database(s_db).collection::<Document>(s_coll);
    let tgt_coll = target_db_handle.collection::<Document>(t_coll);

    if !target_exists {
        target_db_handle
            .create_collection(t_coll)
            .await
            .map_err(|e| {
                mc.track(start, true);
                mc.check_transport_error(&e);
                format!("创建目标集合失败: {}", e)
            })?;
    }

    let mut idx_cur = src_coll.list_indexes().await.map_err(|e| {
        mc.track(start, true);
        mc.check_transport_error(&e);
        format!("读取源集合索引失败: {}", e)
    })?;
    let mut new_models = Vec::new();
    while let Some(idx_res) = idx_cur.next().await {
        let idx = idx_res.map_err(|e| {
            mc.track(start, true);
            format!("解析源集合索引失败: {}", e)
        })?;
        let is_id = idx
            .options
            .as_ref()
            .and_then(|o| o.name.as_deref())
            .map(|n| n == "_id_")
            .unwrap_or(false);
        if !is_id {
            new_models.push(idx);
        }
    }
    if !new_models.is_empty() {
        tgt_coll.create_indexes(new_models).await.map_err(|e| {
            mc.track(start, true);
            mc.check_transport_error(&e);
            format!("复制索引到目标集合失败: {}", e)
        })?;
    }

    let mut copied_count = 0i64;
    if r.copy_data {
        let mut cur_docs = src_coll.find(Document::new()).await.map_err(|e| {
            mc.track(start, true);
            mc.check_transport_error(&e);
            format!("读取源数据失败: {}", e)
        })?;
        let mut batch = Vec::with_capacity(1000);
        while let Some(doc_res) = cur_docs.next().await {
            let doc = doc_res.map_err(|e| {
                mc.track(start, true);
                format!("解析文档失败（已拷贝 {} 条）: {}", copied_count, e)
            })?;
            batch.push(doc);
            if batch.len() >= 1000 {
                let res = tgt_coll.insert_many(&batch).await.map_err(|e| {
                    mc.track(start, true);
                    format!("插入目标集合失败（已拷贝 {} 条）: {}", copied_count, e)
                })?;
                copied_count += res.inserted_ids.len() as i64;
                batch.clear();
            }
        }
        if !batch.is_empty() {
            let res = tgt_coll.insert_many(&batch).await.map_err(|e| {
                mc.track(start, true);
                format!("插入目标集合失败（已拷贝 {} 条）: {}", copied_count, e)
            })?;
            copied_count += res.inserted_ids.len() as i64;
        }
    }

    mc.track(start, false);
    Ok(copied_count)
}
