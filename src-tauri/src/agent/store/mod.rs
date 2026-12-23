pub mod knowledge;
pub mod models;
pub mod sessions;

pub use models::*;

use crate::core::storage;
use rusqlite::Connection;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

pub struct AgentBrainStore {
    pub(crate) conn: Mutex<Connection>,
    pub(crate) knowledge_dir: PathBuf,
    pub(crate) fts_enabled: bool,
}

impl AgentBrainStore {
    pub fn open_default() -> Result<Self, String> {
        let _ = storage::ensure_dirs();
        let db_path = storage::agent_db_path();
        let kb_dir = storage::knowledge_dir();
        Self::open_at(db_path, kb_dir)
    }

    pub fn open_at(db_path: PathBuf, knowledge_dir: PathBuf) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("创建数据库目录失败 [{}]: {}", parent.display(), e))?;
        }
        fs::create_dir_all(&knowledge_dir)
            .map_err(|e| format!("创建知识库目录失败 [{}]: {}", knowledge_dir.display(), e))?;

        let conn = Connection::open(&db_path)
            .map_err(|e| format!("打开 Agent 数据库失败 [{}]: {}", db_path.display(), e))?;
        let _ = conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");

        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS agent_sessions (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                model_id TEXT NOT NULL DEFAULT '',
                web_search INTEGER NOT NULL DEFAULT 1,
                use_knowledge INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS agent_messages (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                reasoning_content TEXT NOT NULL DEFAULT '',
                steps_json TEXT NOT NULL DEFAULT '[]',
                citations_json TEXT NOT NULL DEFAULT '[]',
                created_at INTEGER NOT NULL,
                FOREIGN KEY (session_id) REFERENCES agent_sessions(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id, created_at);

            CREATE TABLE IF NOT EXISTS knowledge_notes (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                tags_json TEXT NOT NULL DEFAULT '[]',
                content TEXT NOT NULL,
                source_type TEXT NOT NULL DEFAULT 'manual',
                source_refs_json TEXT NOT NULL DEFAULT '[]',
                file_path TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_knowledge_notes_updated ON knowledge_notes(updated_at DESC);
            "#,
        )
        .map_err(|e| format!("初始化 Agent 数据表失败: {}", e))?;

        let _ = conn.execute(
            "ALTER TABLE agent_sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'default'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE agent_sessions ADD COLUMN workspace_dir TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE agent_messages ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'",
            [],
        );

        let fts_enabled = conn
            .execute_batch(
                r#"
                CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
                    note_id UNINDEXED,
                    title,
                    summary,
                    tags,
                    content,
                    tokenize='unicode61'
                );
                "#,
            )
            .is_ok();

        Ok(Self {
            conn: Mutex::new(conn),
            knowledge_dir,
            fts_enabled,
        })
    }

    pub(crate) fn lock_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.conn
            .lock()
            .map_err(|_| "Agent 数据库锁异常".to_string())
    }

    pub(crate) fn note_md_path(&self, id: &str) -> PathBuf {
        let safe_id: String = id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        let file_stem = if safe_id.is_empty() { "note" } else { &safe_id };
        self.knowledge_dir.join(format!("{}.md", file_stem))
    }

    pub(crate) fn sync_markdown_file(&self, note: &KnowledgeNote) -> Result<String, String> {
        let md_path = self.note_md_path(&note.id);
        let tags_yaml = serde_json::to_string(&note.tags).unwrap_or_else(|_| "[]".to_string());
        let id_escaped = escape_yaml_double_quoted(&note.id);
        let title_escaped = escape_yaml_double_quoted(&note.title);
        let summary_escaped = escape_yaml_double_quoted(&note.summary);
        let source_type_escaped = escape_yaml_double_quoted(&note.source_type);
        let markdown = format!(
            "---\nid: \"{}\"\ntitle: \"{}\"\nsummary: \"{}\"\ntags: {}\nsourceType: \"{}\"\ncreatedAt: {}\nupdatedAt: {}\n---\n\n# {}\n\n{}\n",
            id_escaped,
            title_escaped,
            summary_escaped,
            tags_yaml,
            source_type_escaped,
            note.created_at,
            note.updated_at,
            note.title,
            note.content.trim_end()
        );
        storage::write_file_atomic(&md_path, markdown.as_bytes())?;
        Ok(md_path.to_string_lossy().to_string())
    }
}

pub(crate) fn escape_yaml_double_quoted(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\r' => out.push_str("\\r"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            _ => out.push(ch),
        }
    }
    out
}

pub(crate) fn truncate_chars(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let prefix: String = trimmed.chars().take(max_chars).collect();
    format!("{}...", prefix.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn yaml_double_quoted_escapes_special_chars() {
        let raw = "Line 1\\path \"quoted\"\r\nLine\t2";
        let escaped = escape_yaml_double_quoted(raw);
        assert_eq!(escaped, "Line 1\\\\path \\\"quoted\\\"\\r\\nLine\\t2");
        let parsed: serde_yaml::Value =
            serde_yaml::from_str(&format!("title: \"{}\"", escaped)).unwrap();
        assert_eq!(parsed["title"].as_str(), Some(raw));
    }
}
