mod links;
mod queries;

use crate::wiki::vault::{
    collect_vault_files, parse_wiki_page, read_text_file_safe, strip_win_verbatim,
};
use rusqlite::{params, Connection};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};

const SYNC_DEBOUNCE_TTL: Duration = Duration::from_millis(1500);

pub struct WikiIndexDb {
    pub(super) conn: Mutex<Connection>,
    last_sync: Mutex<HashMap<String, Instant>>,
}

#[derive(Clone)]
pub(super) struct CachedPageMeta {
    pub(super) rel_path: String,
    pub(super) title: String,
}

impl WikiIndexDb {
    pub fn open_at(db_path: std::path::PathBuf) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("创建 Wiki 缓存目录失败: {}", e))?;
        }
        let conn = Connection::open(&db_path)
            .map_err(|e| format!("打开 Wiki 缓存数据库失败: {}", e))?;
        let _ = conn.execute_batch("PRAGMA journal_mode=WAL;");

        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS wiki_pages (
                vault_root TEXT NOT NULL,
                rel_path TEXT NOT NULL,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                tags_json TEXT NOT NULL,
                sources_json TEXT NOT NULL,
                summary TEXT NOT NULL,
                updated TEXT NOT NULL,
                mtime_ms INTEGER NOT NULL,
                byte_size INTEGER NOT NULL,
                PRIMARY KEY (vault_root, rel_path)
            );

            CREATE TABLE IF NOT EXISTS wiki_links (
                vault_root TEXT NOT NULL,
                source_path TEXT NOT NULL,
                target_raw TEXT NOT NULL,
                target_path TEXT NOT NULL DEFAULT ''
            );

            CREATE INDEX IF NOT EXISTS idx_wiki_links_src
                ON wiki_links (vault_root, source_path);
            CREATE INDEX IF NOT EXISTS idx_wiki_links_tgt
                ON wiki_links (vault_root, target_path);

            CREATE VIRTUAL TABLE IF NOT EXISTS wiki_fts USING fts5(
                vault_root UNINDEXED,
                rel_path UNINDEXED,
                title,
                tags,
                body,
                tokenize='unicode61'
            );
            "#,
        )
        .map_err(|e| format!("初始化 Wiki 索引表失败: {}", e))?;

        Ok(Self {
            conn: Mutex::new(conn),
            last_sync: Mutex::new(HashMap::new()),
        })
    }

    pub(super) fn lock_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.conn
            .lock()
            .map_err(|_| "Wiki 索引数据库锁异常".to_string())
    }

    pub(super) fn vault_key(root: &Path) -> String {
        strip_win_verbatim(root)
    }

    fn file_mtime_size(path: &Path) -> (i64, i64) {
        let Ok(meta) = fs::metadata(path) else {
            return (0, 0);
        };
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        (mtime, meta.len() as i64)
    }

    pub fn sync_vault(&self, root: &Path, force: bool) -> Result<(), String> {
        let vkey = Self::vault_key(root);
        if !force {
            if let Ok(guard) = self.last_sync.lock() {
                if let Some(prev) = guard.get(&vkey) {
                    if prev.elapsed() < SYNC_DEBOUNCE_TTL {
                        return Ok(());
                    }
                }
            }
        }

        let disk_files = collect_vault_files(root);
        let disk_set: HashSet<String> = disk_files.iter().cloned().collect();

        let mut conn = self.lock_conn()?;
        let mut cached: HashMap<String, (i64, i64)> = HashMap::new();
        {
            let mut stmt = conn
                .prepare("SELECT rel_path, mtime_ms, byte_size FROM wiki_pages WHERE vault_root = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![&vkey], |r| {
                    Ok((r.get::<_, String>(0)?, (r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)))
                })
                .map_err(|e| e.to_string())?;
            for r in rows.flatten() {
                cached.insert(r.0, r.1);
            }
        }

        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let mut dirty = force;

        for old_rel in cached.keys() {
            if !disk_set.contains(old_rel) {
                tx.execute(
                    "DELETE FROM wiki_pages WHERE vault_root = ?1 AND rel_path = ?2",
                    params![&vkey, old_rel],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "DELETE FROM wiki_links WHERE vault_root = ?1 AND source_path = ?2",
                    params![&vkey, old_rel],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "DELETE FROM wiki_fts WHERE vault_root = ?1 AND rel_path = ?2",
                    params![&vkey, old_rel],
                )
                .map_err(|e| e.to_string())?;
                dirty = true;
            }
        }

        for rel in &disk_files {
            let full = root.join(rel);
            let (mtime_ms, byte_size) = Self::file_mtime_size(&full);
            if !force {
                if let Some((cm, cs)) = cached.get(rel) {
                    if *cm == mtime_ms && *cs == byte_size {
                        continue;
                    }
                }
            }
            if let Ok(raw_text) = read_text_file_safe(&full) {
                Self::index_page_in_tx(&tx, &vkey, rel, &raw_text, mtime_ms, byte_size)?;
                dirty = true;
            }
        }

        if dirty {
            Self::resolve_links_in_tx(&tx, &vkey)?;
        }
        tx.commit().map_err(|e| e.to_string())?;

        if let Ok(mut guard) = self.last_sync.lock() {
            guard.insert(vkey, Instant::now());
        }
        Ok(())
    }

    pub fn upsert_single_page(&self, root: &Path, rel_path: &str, content: &str) -> Result<(), String> {
        let vkey = Self::vault_key(root);
        let full = root.join(rel_path);
        let (mtime_ms, byte_size) = Self::file_mtime_size(&full);
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        Self::index_page_in_tx(&tx, &vkey, rel_path, content, mtime_ms, byte_size)?;
        Self::resolve_links_in_tx(&tx, &vkey)?;
        tx.commit().map_err(|e| e.to_string())?;
        if let Ok(mut guard) = self.last_sync.lock() {
            guard.insert(vkey, Instant::now());
        }
        Ok(())
    }

    pub fn remove_single_page(&self, root: &Path, rel_path: &str) -> Result<(), String> {
        let vkey = Self::vault_key(root);
        let mut conn = self.lock_conn()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM wiki_pages WHERE vault_root = ?1 AND rel_path = ?2",
            params![&vkey, rel_path],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM wiki_links WHERE vault_root = ?1 AND source_path = ?2",
            params![&vkey, rel_path],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM wiki_fts WHERE vault_root = ?1 AND rel_path = ?2",
            params![&vkey, rel_path],
        )
        .map_err(|e| e.to_string())?;
        Self::resolve_links_in_tx(&tx, &vkey)?;
        tx.commit().map_err(|e| e.to_string())?;
        if let Ok(mut guard) = self.last_sync.lock() {
            guard.insert(vkey, Instant::now());
        }
        Ok(())
    }

    fn index_page_in_tx(
        tx: &rusqlite::Transaction<'_>,
        vkey: &str,
        rel_path: &str,
        raw_content: &str,
        mtime_ms: i64,
        byte_size: i64,
    ) -> Result<(), String> {
        let parsed = parse_wiki_page(rel_path, raw_content);
        let tags_json = serde_json::to_string(&parsed.tags).unwrap_or_else(|_| "[]".to_string());
        let sources_json = serde_json::to_string(&parsed.sources).unwrap_or_else(|_| "[]".to_string());

        tx.execute(
            r#"
            INSERT INTO wiki_pages (vault_root, rel_path, title, category, tags_json, sources_json, summary, updated, mtime_ms, byte_size)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(vault_root, rel_path) DO UPDATE SET
                title = excluded.title,
                category = excluded.category,
                tags_json = excluded.tags_json,
                sources_json = excluded.sources_json,
                summary = excluded.summary,
                updated = excluded.updated,
                mtime_ms = excluded.mtime_ms,
                byte_size = excluded.byte_size
            "#,
            params![
                vkey,
                rel_path,
                parsed.title,
                parsed.category,
                tags_json,
                sources_json,
                parsed.summary,
                parsed.updated,
                mtime_ms,
                byte_size
            ],
        )
        .map_err(|e| e.to_string())?;

        tx.execute(
            "DELETE FROM wiki_fts WHERE vault_root = ?1 AND rel_path = ?2",
            params![vkey, rel_path],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO wiki_fts (vault_root, rel_path, title, tags, body) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                vkey,
                rel_path,
                parsed.title,
                parsed.tags.join(" "),
                parsed.body
            ],
        )
        .map_err(|e| e.to_string())?;

        tx.execute(
            "DELETE FROM wiki_links WHERE vault_root = ?1 AND source_path = ?2",
            params![vkey, rel_path],
        )
        .map_err(|e| e.to_string())?;
        for raw_link in &parsed.links {
            tx.execute(
                "INSERT INTO wiki_links (vault_root, source_path, target_raw, target_path) VALUES (?1, ?2, ?3, '')",
                params![vkey, rel_path, raw_link],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}
