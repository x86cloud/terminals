use crate::AppState;
use mysql_async::prelude::Queryable;
use serde::Serialize;
use tauri::State;

#[derive(Serialize)]
pub struct CatalogObject {
    schema: String,
    name: String,
    view: bool,
}

// Return one extra object to indicate that the caller can request another page.
// LOCATE/strpos treat '%' and '_' as literal characters in object names.
#[tauri::command]
pub async fn db_search_objects(
    state: State<'_, AppState>,
    engine: String,
    server_id: String,
    database: String,
    keyword: String,
    offset: u32,
) -> Result<Vec<CatalogObject>, String> {
    if keyword.trim().is_empty() || database.is_empty() {
        return Ok(vec![]);
    }
    match engine.as_str() {
        "mysql" => {
            let (_, mut conn) = state.mysql.get_conn_with_db(&server_id, "").await?;
            let rows: Vec<(String, String)> = conn
                .exec(
                    "SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.tables
                     WHERE TABLE_SCHEMA = ? AND LOCATE(LOWER(?), LOWER(TABLE_NAME)) > 0
                     ORDER BY BINARY TABLE_NAME LIMIT 101 OFFSET ?",
                    (database, keyword, offset),
                )
                .await
                .map_err(|e| e.to_string())?;
            Ok(rows
                .into_iter()
                .map(|(name, kind)| CatalogObject {
                    schema: String::new(),
                    name,
                    view: kind.contains("VIEW"),
                })
                .collect())
        }
        "postgres" => {
            let client = state.postgres.client_for(&server_id, &database, false).await?;
            let rows = client
                .query(
                    "SELECT table_schema::text, table_name::text, table_type = 'VIEW'
                     FROM information_schema.tables
                     WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
                       AND strpos(lower(table_name), lower($1)) > 0
                     ORDER BY table_schema, table_name LIMIT 101 OFFSET $2",
                    &[&keyword, &i64::from(offset)],
                )
                .await
                .map_err(|e| e.as_db_error().map_or_else(|| e.to_string(), |db| db.message().to_owned()))?;
            Ok(rows
                .into_iter()
                .map(|row| CatalogObject {
                    schema: row.get(0),
                    name: row.get(1),
                    view: row.get(2),
                })
                .collect())
        }
        _ => Err("Unsupported database".into()),
    }
}
