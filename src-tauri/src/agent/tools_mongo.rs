use async_trait::async_trait;
use futures_util::TryStreamExt;
use mongodb::bson::{doc, Document};
use mongodb::IndexModel;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::{Arc, RwLock};
use std::time::Instant;

use crate::agent::approval::authorize_mongo_op;
use crate::agent::model::ModelProfile;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::tools_ssh::truncate_head_tail;
use crate::agent::AgentRuntime;
use crate::db::mongo::{
    bson_to_json, collect_fields, doc_to_json, ensure_update_operators,
    parse_json_array, parse_json_doc, MongoManager,
};

fn doc_to_value(doc: &Document) -> Value {
    let raw = doc_to_json(doc);
    serde_json::from_str::<Value>(&raw).unwrap_or(Value::String(raw))
}

fn bson_to_value(b: &mongodb::bson::Bson) -> Value {
    let raw = bson_to_json(b);
    serde_json::from_str::<Value>(&raw).unwrap_or(Value::String(raw))
}

// A non-string filter used to silently fall back to {}, broadening writes and reads.
fn validate_mongo_args(op: &str, args: &Value) -> Result<(), String> {
    let mut parsed_filter: Option<Document> = None;
    for field in ["filter", "projection", "sort", "update", "document", "pipeline"] {
        if let Some(value) = args.get(field) {
            let raw = value.as_str().filter(|s| !s.trim().is_empty())
                .ok_or_else(|| format!("{field} must be a non-empty JSON string"))?;
            if field == "pipeline" || (field == "document" && op == "insert_many") {
                parse_json_array(raw)?;
            } else {
                let doc = parse_json_doc(raw)?;
                if field == "filter" {
                    parsed_filter = Some(doc);
                }
            }
        }
    }
    if matches!(op, "delete_one" | "delete_many" | "update_one" | "update_many" | "replace_one") {
        let filter_doc = parsed_filter.ok_or_else(|| {
            "An explicit filter is required for updates and deletes. Check the matching documents first.".to_string()
        })?;
        if filter_doc.is_empty() {
            if matches!(op, "delete_one" | "update_one" | "replace_one") {
                return Err("Refusing single-document write/delete with empty filter {}".into());
            }
            let allow_empty = args
                .get("allow_empty_filter")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if !allow_empty {
                return Err(
                    "Refusing unscoped multi-document write/delete with empty filter {}. Pass allow_empty_filter=true explicitly if you intend to affect every document.".into(),
                );
            }
        }
    }
    let required = match op {
        "update_one" | "update_many" => "update",
        "insert_one" | "insert_many" | "create_index" => "document",
        "aggregate" => "pipeline",
        _ => return Ok(()),
    };
    if args.get(required).is_none() {
        return Err(format!("{required} is required for {op}"));
    }
    Ok(())
}

/// Read-only MongoDB metadata & schema sampling explorer.
pub struct MongoSchemaTool {
    pub server_id: String,
    pub mongo: Arc<MongoManager>,
}

#[async_trait]
impl AgentTool for MongoSchemaTool {
    fn name(&self) -> &str {
        "mongo_schema"
    }

    fn description(&self) -> &str {
        "Read-only MongoDB metadata explorer: list databases, list collections (with estimated counts), or inspect collection indexes, stats, validator, and sampled field schema (up to 20 documents)."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["databases", "collections", "inspect"],
                    "description": "Metadata action: 'databases', 'collections', or 'inspect'."
                },
                "database": {
                    "type": "string",
                    "description": "Database name (required for 'collections' and 'inspect')."
                },
                "collection": {
                    "type": "string",
                    "description": "Collection name (required for 'inspect')."
                }
            },
            "required": ["action"]
        })
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments: {}", e)),
        };
        let action = args.get("action").and_then(|v| v.as_str()).unwrap_or("").trim();
        let entry = match self.mongo.must_mongo(&self.server_id).await {
            Ok(e) => e,
            Err(e) => return ToolResult::err(e),
        };

        match action {
            "databases" => match entry.client.list_database_names().await {
                Ok(names) => ToolResult::success(json!({ "databases": names })),
                Err(e) => ToolResult::err(format!("Failed to list databases: {}", e)),
            },
            "collections" => {
                let db_name = args.get("database").and_then(|v| v.as_str()).unwrap_or("").trim();
                if db_name.is_empty() {
                    return ToolResult::err("database is required for action='collections'");
                }
                let db = entry.client.database(db_name);
                let names = match db.list_collection_names().await {
                    Ok(n) => n,
                    Err(e) => return ToolResult::err(format!("Failed to list collections: {}", e)),
                };
                let mut items = Vec::with_capacity(names.len());
                for name in names {
                    let count = db
                        .collection::<Document>(&name)
                        .estimated_document_count()
                        .await
                        .ok();
                    items.push(json!({
                        "name": name,
                        "estimatedCount": count,
                    }));
                }
                ToolResult::success(json!({
                    "database": db_name,
                    "count": items.len(),
                    "collections": items,
                }))
            }
            "inspect" => {
                let db_name = args.get("database").and_then(|v| v.as_str()).unwrap_or("").trim();
                let coll_name = args.get("collection").and_then(|v| v.as_str()).unwrap_or("").trim();
                if db_name.is_empty() || coll_name.is_empty() {
                    return ToolResult::err("database and collection are required for action='inspect'");
                }
                let db = entry.client.database(db_name);
                let coll = db.collection::<Document>(coll_name);

                let stats_val = db
                    .run_command(doc! { "collStats": coll_name })
                    .await
                    .ok()
                    .map(|d| doc_to_value(&d));

                let indexes_val = match db.run_command(doc! { "listIndexes": coll_name }).await {
                    Ok(d) => d
                        .get_document("cursor")
                        .ok()
                        .and_then(|c| c.get_array("firstBatch").ok())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|b| b.as_document().map(doc_to_value))
                                .collect::<Vec<_>>()
                        })
                        .unwrap_or_default(),
                    Err(_) => Vec::new(),
                };

                let mut field_map: BTreeMap<String, (std::collections::BTreeSet<String>, u64)> =
                    BTreeMap::new();
                let mut sampled = 0usize;
                if let Ok(mut cursor) = coll.find(doc! {}).limit(20).await {
                    while let Ok(Some(d)) = cursor.try_next().await {
                        collect_fields("", &d, &mut |path, typ| {
                            let entry = field_map
                                .entry(path)
                                .or_insert_with(|| (std::collections::BTreeSet::new(), 0));
                            entry.0.insert(typ.to_string());
                            entry.1 += 1;
                        });
                        sampled += 1;
                    }
                }
                let schema_fields: Vec<Value> = field_map
                    .into_iter()
                    .map(|(path, (types, count))| {
                        let types_vec: Vec<String> = types.into_iter().collect();
                        json!({
                            "field": path,
                            "types": types_vec,
                            "seenInDocs": count,
                        })
                    })
                    .collect();

                ToolResult::success(json!({
                    "database": db_name,
                    "collection": coll_name,
                    "sampledDocs": sampled,
                    "schemaFields": schema_fields,
                    "indexes": indexes_val,
                    "stats": stats_val,
                }))
            }
            other => ToolResult::err(format!("Unsupported action: {}", other)),
        }
    }
}

/// Structured MongoDB query & mutation tool gated by operation risk classification.
pub struct MongoQueryTool {
    pub server_id: String,
    pub mongo: Arc<MongoManager>,
    pub runtime: Arc<AgentRuntime>,
    pub main_profile: ModelProfile,
    pub user_goal: String,
    pub plan_summary: Arc<RwLock<String>>,
}

#[async_trait]
impl AgentTool for MongoQueryTool {
    fn name(&self) -> &str {
        "mongo_query"
    }

    fn description(&self) -> &str {
        "Execute structured MongoDB operations (find, count, distinct, explain, aggregate, insert_one, insert_many, update_one, update_many, delete_one, delete_many, create_index, drop_index, drop_collection, drop_database). Read ops run directly (find capped at 100 docs); mutations and drops are gated by risk approval."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "operation": {
                    "type": "string",
                    "enum": [
                        "find", "count", "distinct", "explain", "aggregate",
                        "insert_one", "insert_many", "update_one", "update_many",
                        "delete_one", "delete_many", "create_index", "drop_index",
                        "drop_collection", "drop_database"
                    ],
                    "description": "MongoDB operation type."
                },
                "database": {
                    "type": "string",
                    "description": "Target database name."
                },
                "collection": {
                    "type": "string",
                    "description": "Target collection name (required for all operations except drop_database)."
                },
                "filter": {
                    "type": "string",
                    "description": "JSON filter document string, mandatory and non-empty for updates and deletes (e.g. '{\"status\": \"active\"}')."
                },
                "allow_empty_filter": {
                    "type": "boolean",
                    "description": "Explicitly allow an empty '{}' filter on update_many or delete_many only (never allowed on single-document write/delete)."
                },
                "projection": {
                    "type": "string",
                    "description": "Optional JSON projection document string for find."
                },
                "sort": {
                    "type": "string",
                    "description": "Optional JSON sort document string for find (e.g. '{\"createdAt\": -1}')."
                },
                "limit": {
                    "type": "integer",
                    "description": "Max documents to return for find (default 20, max 100)."
                },
                "field": {
                    "type": "string",
                    "description": "Field name for operation='distinct'."
                },
                "pipeline": {
                    "type": "string",
                    "description": "JSON array string of aggregation stages for operation='aggregate'."
                },
                "document": {
                    "type": "string",
                    "description": "JSON document (or array of documents for insert_many) for insert operations, or index keys document for create_index."
                },
                "update": {
                    "type": "string",
                    "description": "JSON update document (e.g. '{\"$set\": {\"status\": \"done\"}}') for update_one/update_many."
                },
                "index_name": {
                    "type": "string",
                    "description": "Index name for operation='drop_index'."
                },
                "reason": {
                    "type": "string",
                    "description": "Short explanation for approval and audit trail."
                },
                "risk_self": {
                    "type": "string",
                    "enum": ["read", "modify", "danger"],
                    "description": "Self-assessed risk level."
                }
            },
            "required": ["operation", "database"]
        })
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = match serde_json::from_str(arguments) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(format!("Invalid arguments: {}", e)),
        };
        let op = args.get("operation").and_then(|v| v.as_str()).unwrap_or("").trim().to_ascii_lowercase();
        let db_name = args.get("database").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let coll_name = args.get("collection").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if op.is_empty() || db_name.is_empty() {
            return ToolResult::err("operation and database are required");
        }
        if op != "drop_database" && coll_name.is_empty() {
            return ToolResult::err("collection is required for this operation");
        }

        if let Err(e) = validate_mongo_args(&op, &args) {
            return ToolResult::err(e);
        }
        let filter_str = args.get("filter").and_then(|v| v.as_str());
        let allow_empty_filter = args.get("allow_empty_filter").and_then(Value::as_bool).unwrap_or(false);
        let pipeline_str = args.get("pipeline").and_then(|v| v.as_str());
        let doc_str = args.get("document").and_then(|v| v.as_str());
        let update_str = args.get("update").and_then(|v| v.as_str());
        let reason = args.get("reason").and_then(|v| v.as_str()).unwrap_or("执行 MongoDB 操作").trim().to_string();
        let risk_self = args.get("risk_self").and_then(|v| v.as_str()).unwrap_or("read");

        let preview = match op.as_str() {
            "aggregate" => pipeline_str,
            "update_one" | "update_many" => update_str,
            "insert_one" | "insert_many" | "create_index" => doc_str,
            "drop_index" => args.get("index_name").and_then(Value::as_str),
            _ => None,
        };
        let plan_summary = self.plan_summary.read().map(|g| g.clone()).unwrap_or_default();
        if let Err(e) = authorize_mongo_op(
            &self.runtime,
            &self.main_profile,
            &self.user_goal,
            &plan_summary,
            &self.server_id,
            &db_name,
            &coll_name,
            &op,
            filter_str,
            pipeline_str,
            preview,
            &reason,
            risk_self,
            ctx,
        )
        .await
        {
            return ToolResult::err(e);
        }

        if ctx.cancel.is_cancelled() {
            return ToolResult::err("MongoDB 操作已取消");
        }

        let entry = match self.mongo.must_mongo(&self.server_id).await {
            Ok(e) => e,
            Err(e) => return ToolResult::err(e),
        };
        let db = entry.client.database(&db_name);
        let coll = db.collection::<Document>(&coll_name);
        let started = Instant::now();

        let op_fut = async {
            match op.as_str() {
                "find" => {
                    let filter = parse_json_doc(filter_str.unwrap_or("{}"))?;
                    let limit = args.get("limit").and_then(|v| v.as_i64()).unwrap_or(20).clamp(1, 100);
                    let mut find = coll.find(filter).limit(limit + 1);
                    if let Some(proj_s) = args.get("projection").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                        find = find.projection(parse_json_doc(proj_s)?);
                    }
                    if let Some(sort_s) = args.get("sort").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                        find = find.sort(parse_json_doc(sort_s)?);
                    }
                    let mut cursor = find.await.map_err(|e| format!("find failed: {}", e))?;
                    let mut docs = Vec::new();
                    while let Some(d) = cursor.try_next().await.map_err(|e| format!("cursor error: {}", e))? {
                        docs.push(doc_to_value(&d));
                    }
                    let has_more = docs.len() > limit as usize;
                    docs.truncate(limit as usize);
                    let json_text = serde_json::to_string_pretty(&docs).unwrap_or_default();
                    let (clipped, truncated) = truncate_head_tail(&json_text, 16_000);
                    Ok(json!({
                        "operation": "find",
                        "count": docs.len(),
                        "hasMore": has_more,
                        "truncated": truncated || has_more,
                        "documents": if truncated { Value::String(clipped) } else { Value::Array(docs) },
                    }))
                }
                "count" => {
                    let filter = parse_json_doc(filter_str.unwrap_or("{}"))?;
                    let count = coll
                        .count_documents(filter)
                        .await
                        .map_err(|e| format!("count failed: {}", e))?;
                    Ok(json!({ "operation": "count", "count": count }))
                }
                "distinct" => {
                    let field = args.get("field").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if field.is_empty() {
                        return Err("field is required for operation='distinct'".to_string());
                    }
                    let filter = parse_json_doc(filter_str.unwrap_or("{}"))?;
                    let vals = coll
                        .distinct(field, filter)
                        .await
                        .map_err(|e| format!("distinct failed: {}", e))?;
                    let truncated = vals.len() > 200;
                    let json_vals: Vec<Value> = vals.iter().take(200).map(bson_to_value).collect();
                    Ok(json!({
                        "operation": "distinct",
                        "field": field,
                        "count": json_vals.len(),
                        "truncated": truncated,
                        "values": json_vals,
                    }))
                }
                "explain" => {
                    let filter = parse_json_doc(filter_str.unwrap_or("{}"))?;
                    let out = db
                        .run_command(doc! {
                            "explain": { "find": &coll_name, "filter": filter },
                            "verbosity": "executionStats",
                        })
                        .await
                        .map_err(|e| format!("explain failed: {}", e))?;
                    let pretty = serde_json::to_string_pretty(&doc_to_value(&out)).unwrap_or_default();
                    let (clipped, truncated) = truncate_head_tail(&pretty, 14_000);
                    Ok(json!({
                        "operation": "explain",
                        "truncated": truncated,
                        "plan": clipped,
                    }))
                }
                "aggregate" => {
                    let p_str = pipeline_str.unwrap_or("").trim();
                    if p_str.is_empty() {
                        return Err("pipeline is required for operation='aggregate'".to_string());
                    }
                    let pipeline = parse_json_array(p_str)?;
                    let mut cursor = coll
                        .aggregate(pipeline)
                        .await
                        .map_err(|e| format!("aggregate failed: {}", e))?;
                    let mut docs = Vec::new();
                    while let Some(d) = cursor.try_next().await.map_err(|e| format!("cursor error: {}", e))? {
                        docs.push(doc_to_value(&d));
                        if docs.len() > 100 {
                            break;
                        }
                    }
                    let has_more = docs.len() > 100;
                    docs.truncate(100);
                    let pretty = serde_json::to_string_pretty(&docs).unwrap_or_default();
                    let (clipped, truncated) = truncate_head_tail(&pretty, 16_000);
                    Ok(json!({
                        "operation": "aggregate",
                        "count": docs.len(),
                        "hasMore": has_more,
                        "truncated": truncated || has_more,
                        "documents": if truncated { Value::String(clipped) } else { Value::Array(docs) },
                    }))
                }
                "insert_one" => {
                    let d = parse_json_doc(doc_str.unwrap_or(""))?;
                    let r = coll.insert_one(d).await.map_err(|e| format!("insert_one failed: {}", e))?;
                    Ok(json!({ "operation": "insert_one", "insertedId": bson_to_json(&r.inserted_id) }))
                }
                "insert_many" => {
                    let docs = parse_json_array(doc_str.unwrap_or(""))?;
                    let r = coll.insert_many(docs).await.map_err(|e| format!("insert_many failed: {}", e))?;
                    Ok(json!({ "operation": "insert_many", "insertedCount": r.inserted_ids.len() }))
                }
                "update_one" => {
                    let raw_filter = filter_str.ok_or_else(|| "filter is required for update_one".to_string())?;
                    let filter = parse_json_doc(raw_filter)?;
                    if filter.is_empty() {
                        return Err("Refusing single-document write/delete with empty filter {}".to_string());
                    }
                    let update_raw = parse_json_doc(update_str.unwrap_or(""))?;
                    let update = ensure_update_operators(update_raw);
                    let r = coll
                        .update_one(filter, update)
                        .await
                        .map_err(|e| format!("update_one failed: {}", e))?;
                    Ok(json!({
                        "operation": "update_one",
                        "matchedCount": r.matched_count,
                        "modifiedCount": r.modified_count,
                    }))
                }
                "update_many" => {
                    let raw_filter = filter_str.ok_or_else(|| "filter is required for update_many".to_string())?;
                    let filter = parse_json_doc(raw_filter)?;
                    if filter.is_empty() && !allow_empty_filter {
                        return Err("Refusing unscoped update_many with empty filter {}".to_string());
                    }
                    let update_raw = parse_json_doc(update_str.unwrap_or(""))?;
                    let update = ensure_update_operators(update_raw);
                    let r = coll
                        .update_many(filter, update)
                        .await
                        .map_err(|e| format!("update_many failed: {}", e))?;
                    Ok(json!({
                        "operation": "update_many",
                        "matchedCount": r.matched_count,
                        "modifiedCount": r.modified_count,
                    }))
                }
                "delete_one" => {
                    let raw_filter = filter_str.ok_or_else(|| "filter is required for delete_one".to_string())?;
                    let filter = parse_json_doc(raw_filter)?;
                    if filter.is_empty() {
                        return Err("Refusing single-document write/delete with empty filter {}".to_string());
                    }
                    let r = coll.delete_one(filter).await.map_err(|e| format!("delete_one failed: {}", e))?;
                    Ok(json!({ "operation": "delete_one", "deletedCount": r.deleted_count }))
                }
                "delete_many" => {
                    let raw_filter = filter_str.ok_or_else(|| "filter is required for delete_many".to_string())?;
                    let filter = parse_json_doc(raw_filter)?;
                    if filter.is_empty() && !allow_empty_filter {
                        return Err("Refusing unscoped delete_many with empty filter {}".to_string());
                    }
                    let r = coll.delete_many(filter).await.map_err(|e| format!("delete_many failed: {}", e))?;
                    Ok(json!({ "operation": "delete_many", "deletedCount": r.deleted_count }))
                }
                "create_index" => {
                    let keys = parse_json_doc(doc_str.unwrap_or(""))?;
                    let idx_model = IndexModel::builder().keys(keys).build();
                    let r = coll
                        .create_index(idx_model)
                        .await
                        .map_err(|e| format!("create_index failed: {}", e))?;
                    Ok(json!({ "operation": "create_index", "indexName": r.index_name }))
                }
                "drop_index" => {
                    let idx_name = args.get("index_name").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if idx_name.is_empty() {
                        return Err("index_name is required for operation='drop_index'".to_string());
                    }
                    coll.drop_index(idx_name)
                        .await
                        .map_err(|e| format!("drop_index failed: {}", e))?;
                    Ok(json!({ "operation": "drop_index", "indexName": idx_name, "dropped": true }))
                }
                "drop_collection" => {
                    coll.drop().await.map_err(|e| format!("drop_collection failed: {}", e))?;
                    Ok(json!({ "operation": "drop_collection", "collection": coll_name, "dropped": true }))
                }
                "drop_database" => {
                    db.drop().await.map_err(|e| format!("drop_database failed: {}", e))?;
                    Ok(json!({ "operation": "drop_database", "database": db_name, "dropped": true }))
                }
                other => Err(format!("Unsupported operation: {}", other)),
            }
        };

        let res: Result<Value, String> = tokio::select! {
            _ = ctx.cancel.cancelled() => Err("MongoDB 操作已取消".to_string()),
            r = tokio::time::timeout(std::time::Duration::from_secs(30), op_fut) => match r {
                Ok(inner) => inner,
                Err(_) => Err("MongoDB operation timed out after 30s".to_string()),
            },
        };

        entry.track(started, res.is_err());
        match res {
            Ok(mut v) => {
                v["database"] = json!(db_name);
                v["collection"] = json!(coll_name);
                v["durationMs"] = json!(started.elapsed().as_millis() as u64);
                ToolResult::success(v)
            },
            Err(e) => ToolResult::err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_filters_cannot_silently_become_unscoped() {
        for op in ["delete_one", "delete_many", "update_one", "update_many", "replace_one"] {
            for args in [
                json!({}),
                json!({"filter":null}),
                json!({"filter":{"id":1}}),
                json!({"filter":" "}),
                json!({"filter":"[]"}),
                json!({"filter":"oops"}),
                json!({"filter":"{}","update":"{\"state\":2}"}),
                json!({"filter":"{   }","update":"{\"state\":2}"}),
                json!({"filter":"{}","update":"{\"state\":2}","allow_empty_filter":false}),
                json!({"filter":"{}","update":"{\"state\":2}","allow_empty_filter":"true"}),
            ] {
                assert!(validate_mongo_args(op, &args).is_err(), "expected err for {op} with {args}");
            }
            assert!(validate_mongo_args(op, &json!({"filter":"{\"id\":1}","update":"{\"state\":2}"})).is_ok());
        }
        // Single-doc ops reject {} even if allow_empty_filter is true.
        for op in ["delete_one", "update_one", "replace_one"] {
            assert!(validate_mongo_args(op, &json!({"filter":"{}","update":"{\"state\":2}","allow_empty_filter":true})).is_err());
        }
        // Multi-doc ops permit {} only when allow_empty_filter is explicitly true.
        for op in ["delete_many", "update_many"] {
            assert!(validate_mongo_args(op, &json!({"filter":"{}","update":"{\"state\":2}","allow_empty_filter":true})).is_ok());
        }
        assert!(validate_mongo_args("find", &json!({})).is_ok());
        assert!(validate_mongo_args("find", &json!({"projection":{"token":0}})).is_err());
        assert!(validate_mongo_args("insert_one", &json!({})).is_err());
    }
}
