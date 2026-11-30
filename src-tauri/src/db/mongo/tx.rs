use crate::db::mongo::manager::{doc_to_json, ensure_update_operators, parse_json_doc};
use crate::db::mongo::types::{MongoBulkOp, MongoTxOp};
use crate::AppState;
use mongodb::bson::{doc, Document};
use std::time::Instant;
use tauri::State;

#[tauri::command]
pub async fn mongo_bulk_write(
    state: State<'_, AppState>,
    id: String,
    db_name: String,
    coll: String,
    ops: Vec<serde_json::Value>,
    ordered: bool,
) -> Result<serde_json::Value, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    if ops.is_empty() {
        return Err("没有可执行的操作".to_string());
    }
    let parsed_ops: Vec<MongoBulkOp> = ops
        .into_iter()
        .map(serde_json::from_value)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("批量操作解析失败: {}", e))?;

    let c = mc.client.database(&db_name).collection::<Document>(&coll);
    let requested = parsed_ops.len();
    let mut inserted = 0u64;
    let mut matched = 0u64;
    let mut modified = 0u64;
    let mut deleted = 0u64;
    let mut upserted = 0u64;
    let mut last_error = String::new();

    let start = Instant::now();
    for (i, op) in parsed_ops.into_iter().enumerate() {
        let step_res: Result<(), String> = async {
            match op.op_type.to_lowercase().as_str() {
                "insert" => {
                    let doc = parse_json_doc(&op.document)
                        .map_err(|e| format!("第 {} 项 {}", i + 1, e))?;
                    c.insert_one(doc)
                        .await
                        .map_err(|e| format!("第 {} 项插入失败: {}", i + 1, e))?;
                    inserted += 1;
                }
                "update" | "updatemany" => {
                    let filter = parse_json_doc(&op.filter)
                        .map_err(|e| format!("第 {} 项过滤条件 {}", i + 1, e))?;
                    let update = ensure_update_operators(
                        parse_json_doc(&op.document)
                            .map_err(|e| format!("第 {} 项更新内容 {}", i + 1, e))?,
                    );
                    let r = if op.op_type.eq_ignore_ascii_case("updatemany") {
                        c.update_many(filter, update).upsert(op.upsert).await
                    } else {
                        c.update_one(filter, update).upsert(op.upsert).await
                    }
                    .map_err(|e| format!("第 {} 项更新失败: {}", i + 1, e))?;
                    matched += r.matched_count;
                    modified += r.modified_count;
                    if r.upserted_id.is_some() {
                        upserted += 1;
                    }
                }
                "replace" => {
                    let filter = parse_json_doc(&op.filter)
                        .map_err(|e| format!("第 {} 项过滤条件 {}", i + 1, e))?;
                    let doc = parse_json_doc(&op.document)
                        .map_err(|e| format!("第 {} 项替换文档 {}", i + 1, e))?;
                    let r = c
                        .replace_one(filter, doc)
                        .upsert(op.upsert)
                        .await
                        .map_err(|e| format!("第 {} 项替换失败: {}", i + 1, e))?;
                    matched += r.matched_count;
                    modified += r.modified_count;
                    if r.upserted_id.is_some() {
                        upserted += 1;
                    }
                }
                "delete" | "deletemany" => {
                    let filter = parse_json_doc(&op.filter)
                        .map_err(|e| format!("第 {} 项过滤条件 {}", i + 1, e))?;
                    let r = if op.op_type.eq_ignore_ascii_case("deletemany") {
                        c.delete_many(filter).await
                    } else {
                        c.delete_one(filter).await
                    }
                    .map_err(|e| format!("第 {} 项删除失败: {}", i + 1, e))?;
                    deleted += r.deleted_count;
                }
                other => return Err(format!("第 {} 项：不支持的操作类型 {}", i + 1, other)),
            }
            Ok(())
        }
        .await;

        if let Err(e) = step_res {
            last_error = e;
            if ordered {
                break;
            }
        }
    }
    mc.track(start, !last_error.is_empty());

    let mut out = serde_json::json!({
        "requested": requested,
        "inserted": inserted,
        "matched": matched,
        "modified": modified,
        "deleted": deleted,
        "upserted": upserted,
    });
    if !last_error.is_empty() {
        out["error"] = serde_json::Value::String(last_error);
    }
    Ok(out)
}

#[tauri::command]
pub async fn mongo_transaction(
    state: State<'_, AppState>,
    id: String,
    ops: Vec<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let mc = state.mongo.must_mongo(&id).await?;
    if ops.is_empty() {
        return Err("事务中没有可执行的操作".to_string());
    }
    let parsed_ops: Vec<MongoTxOp> = ops
        .into_iter()
        .map(serde_json::from_value)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("事务操作解析失败: {}", e))?;

    let mut session = mc
        .client
        .start_session()
        .await
        .map_err(|e| format!("开启会话失败（事务需要副本集或分片集群）: {}", e))?;

    session
        .start_transaction()
        .await
        .map_err(|e| format!("开启事务失败（事务需要副本集或分片集群）: {}", e))?;

    let start = Instant::now();
    let mut results = Vec::with_capacity(parsed_ops.len());
    let mut tx_err: Option<String> = None;

    for (i, op) in parsed_ops.into_iter().enumerate() {
        let c = mc
            .client
            .database(&op.database)
            .collection::<Document>(&op.collection);
        let mut step = serde_json::Map::new();
        step.insert("index".to_string(), serde_json::json!(i));
        step.insert("type".to_string(), serde_json::Value::String(op.op_type.clone()));

        let res: Result<(), String> = async {
            match op.op_type.to_lowercase().as_str() {
                "insert" => {
                    let doc = parse_json_doc(&op.document)
                        .map_err(|e| format!("第 {} 项 {}", i + 1, e))?;
                    let r = c
                        .insert_one(doc)
                        .session(&mut session)
                        .await
                        .map_err(|e| format!("第 {} 项插入失败: {}", i + 1, e))?;
                    step.insert(
                        "insertedId".to_string(),
                        serde_json::Value::String(doc_to_json(&doc! { "id": r.inserted_id })),
                    );
                }
                "update" | "updatemany" => {
                    let filter = parse_json_doc(&op.filter)
                        .map_err(|e| format!("第 {} 项过滤条件 {}", i + 1, e))?;
                    let update = ensure_update_operators(
                        parse_json_doc(&op.document)
                            .map_err(|e| format!("第 {} 项更新内容 {}", i + 1, e))?,
                    );
                    let r = if op.op_type.eq_ignore_ascii_case("updatemany") {
                        c.update_many(filter, update)
                            .upsert(op.upsert)
                            .session(&mut session)
                            .await
                    } else {
                        c.update_one(filter, update)
                            .upsert(op.upsert)
                            .session(&mut session)
                            .await
                    }
                    .map_err(|e| format!("第 {} 项更新失败: {}", i + 1, e))?;
                    step.insert("matched".to_string(), serde_json::json!(r.matched_count));
                    step.insert("modified".to_string(), serde_json::json!(r.modified_count));
                }
                "replace" => {
                    let filter = parse_json_doc(&op.filter)
                        .map_err(|e| format!("第 {} 项过滤条件 {}", i + 1, e))?;
                    let doc = parse_json_doc(&op.document)
                        .map_err(|e| format!("第 {} 项替换文档 {}", i + 1, e))?;
                    let r = c
                        .replace_one(filter, doc)
                        .upsert(op.upsert)
                        .session(&mut session)
                        .await
                        .map_err(|e| format!("第 {} 项替换失败: {}", i + 1, e))?;
                    step.insert("matched".to_string(), serde_json::json!(r.matched_count));
                    step.insert("modified".to_string(), serde_json::json!(r.modified_count));
                }
                "delete" | "deletemany" => {
                    let filter = parse_json_doc(&op.filter)
                        .map_err(|e| format!("第 {} 项过滤条件 {}", i + 1, e))?;
                    let r = if op.op_type.eq_ignore_ascii_case("deletemany") {
                        c.delete_many(filter).session(&mut session).await
                    } else {
                        c.delete_one(filter).session(&mut session).await
                    }
                    .map_err(|e| format!("第 {} 项删除失败: {}", i + 1, e))?;
                    step.insert("deleted".to_string(), serde_json::json!(r.deleted_count));
                }
                other => return Err(format!("第 {} 项：不支持的操作类型 {}", i + 1, other)),
            }
            Ok(())
        }
        .await;

        match res {
            Ok(()) => results.push(serde_json::Value::Object(step)),
            Err(e) => {
                tx_err = Some(e);
                break;
            }
        }
    }

    if tx_err.is_none() {
        if let Err(e) = session.commit_transaction().await {
            tx_err = Some(format!("提交事务失败: {}", e));
        }
    } else {
        let _ = session.abort_transaction().await;
    }

    mc.track(start, tx_err.is_some());
    let mut out = serde_json::json!({
        "results": results,
        "committed": tx_err.is_none(),
        "durationMs": start.elapsed().as_millis() as i64,
    });
    if let Some(err_str) = tx_err {
        out["error"] = serde_json::Value::String(err_str);
    }
    Ok(out)
}
