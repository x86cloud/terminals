use crate::db::postgres::codec::{row_bool, row_i32, row_str};
use crate::db::postgres::manager::PostgresManager;
use crate::db::postgres::types::{PgColumn, PgConstraint, PgIndex};
use std::collections::HashMap;

impl PostgresManager {
    pub async fn describe_internal(
        &self,
        server_id: &str,
        db_name: &str,
        schema: &str,
        table: &str,
    ) -> Result<(Vec<PgColumn>, Vec<PgConstraint>, Vec<PgIndex>, HashMap<String, bool>), String>
    {
        let client = self.get_client(server_id, db_name).await?;
        let schema = if schema.trim().is_empty() {
            "public"
        } else {
            schema.trim()
        };

        let col_query = r#"
            SELECT 
                c.column_name,
                c.ordinal_position,
                pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
                c.udt_name,
                c.is_nullable = 'YES' AS is_nullable,
                COALESCE(c.column_default, '') AS column_default,
                COALESCE(c.character_maximum_length, 0) AS char_max_len,
                COALESCE(c.numeric_precision, 0) AS num_precision,
                COALESCE(c.numeric_scale, 0) AS num_scale,
                COALESCE(pg_catalog.col_description(cls.oid, c.ordinal_position::int), '') AS comment
            FROM information_schema.columns c
            JOIN pg_catalog.pg_namespace n ON n.nspname = c.table_schema
            JOIN pg_catalog.pg_class cls ON cls.relname = c.table_name AND cls.relnamespace = n.oid
            LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = cls.oid AND a.attname = c.column_name
            WHERE c.table_schema = $1
              AND c.table_name = $2
            ORDER BY c.ordinal_position ASC;
        "#;

        let constraint_query = r#"
            SELECT
                con.conname AS constraint_name,
                CASE con.contype
                    WHEN 'p' THEN 'PRIMARY KEY'
                    WHEN 'f' THEN 'FOREIGN KEY'
                    WHEN 'u' THEN 'UNIQUE'
                    WHEN 'c' THEN 'CHECK'
                    WHEN 'x' THEN 'EXCLUDE'
                    ELSE con.contype::text
                END AS constraint_type,
                pg_catalog.pg_get_constraintdef(con.oid, true) AS def,
                COALESCE(frel.relname, '') AS foreign_table,
                COALESCE(fnsp.nspname, '') AS foreign_schema,
                COALESCE(
                    (SELECT string_agg(fa.attname, ', ' ORDER BY k.ord)
                     FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
                     JOIN pg_catalog.pg_attribute fa ON fa.attrelid = con.confrelid AND fa.attnum = k.attnum),
                    ''
                ) AS foreign_column,
                COALESCE(
                    (SELECT string_agg(la.attname, ',' ORDER BY k.ord)
                     FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
                     JOIN pg_catalog.pg_attribute la ON la.attrelid = con.conrelid AND la.attnum = k.attnum),
                    ''
                ) AS local_columns
            FROM pg_catalog.pg_constraint con
            JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
            JOIN pg_catalog.pg_namespace nsp ON nsp.oid = rel.relnamespace
            LEFT JOIN pg_catalog.pg_class frel ON frel.oid = con.confrelid
            LEFT JOIN pg_catalog.pg_namespace fnsp ON fnsp.oid = frel.relnamespace
            WHERE nsp.nspname = $1
              AND rel.relname = $2
            ORDER BY con.contype ASC, con.conname ASC;
        "#;

        let idx_query = r#"
            SELECT
                i.relname AS index_name,
                pg_get_indexdef(i.oid) AS index_def,
                ix.indisprimary AS is_primary,
                ix.indisunique AS is_unique,
                pg_size_pretty(pg_relation_size(i.oid)) AS index_size,
                ARRAY(
                    SELECT COALESCE(a.attname::text, pg_catalog.pg_get_indexdef(i.oid, k.ord::int, true), '')
                    FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
                    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
                    ORDER BY k.ord
                ) AS index_cols
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_catalog.pg_index ix ON ix.indrelid = c.oid
            JOIN pg_catalog.pg_class i ON i.oid = ix.indexrelid
            WHERE n.nspname = $1
              AND c.relname = $2
            ORDER BY i.relname ASC;
        "#;

        let params: [&(dyn tokio_postgres::types::ToSql + Sync); 2] = [&schema, &table];
        let (col_res, cons_res, idx_res) = tokio::join!(
            client.query(col_query, &params),
            client.query(constraint_query, &params),
            client.query(idx_query, &params),
        );

        let col_rows = col_res.map_err(|e| format!("查询列结构失败: {}", e))?;

        let mut pk_map = HashMap::new();
        let mut fk_map = HashMap::new();
        let mut constraints = Vec::new();
        if let Ok(cons_rows) = cons_res {
            for r in cons_rows {
                let ctype = row_str(&r, 1);
                let local_cols = row_str(&r, 6);
                if ctype == "PRIMARY KEY" {
                    for col in local_cols.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
                        pk_map.insert(col.to_string(), true);
                    }
                } else if ctype == "FOREIGN KEY" {
                    for col in local_cols.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
                        fk_map.insert(col.to_string(), true);
                    }
                }
                constraints.push(PgConstraint {
                    name: row_str(&r, 0),
                    constraint_type: ctype,
                    def: row_str(&r, 2),
                    foreign_table: row_str(&r, 3),
                    foreign_schema: row_str(&r, 4),
                    foreign_column: row_str(&r, 5),
                });
            }
        }

        let mut columns = Vec::with_capacity(col_rows.len());
        for r in col_rows {
            let name = row_str(&r, 0);
            let is_pk = pk_map.get(&name).copied().unwrap_or(false);
            let is_fk = fk_map.get(&name).copied().unwrap_or(false);
            columns.push(PgColumn {
                name,
                ordinal_pos: row_i32(&r, 1),
                data_type: row_str(&r, 2),
                udt_name: row_str(&r, 3),
                is_nullable: row_bool(&r, 4),
                default_val: row_str(&r, 5),
                is_primary_key: is_pk,
                is_foreign_key: is_fk,
                char_max_length: row_i32(&r, 6),
                num_precision: row_i32(&r, 7),
                num_scale: row_i32(&r, 8),
                comment: row_str(&r, 9),
            });
        }

        let mut indexes = Vec::new();
        if let Ok(idx_rows) = idx_res {
            for r in idx_rows {
                let idx_cols: Vec<String> = r
                    .try_get::<_, Vec<String>>(5)
                    .unwrap_or_default()
                    .into_iter()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                indexes.push(PgIndex {
                    name: row_str(&r, 0),
                    table: table.to_string(),
                    schema: schema.to_string(),
                    def: row_str(&r, 1),
                    is_primary: row_bool(&r, 2),
                    is_unique: row_bool(&r, 3),
                    columns: idx_cols,
                    size: row_str(&r, 4),
                });
            }
        }

        Ok((columns, constraints, indexes, pk_map))
    }
}
