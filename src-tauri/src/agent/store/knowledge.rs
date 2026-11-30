use super::models::{KnowledgeNote, KnowledgeSearchHit};
use super::{truncate_chars, AgentBrainStore};
use chrono::Local;
use rusqlite::params;
use std::collections::{HashMap, HashSet};
use std::fs;
use uuid::Uuid;

impl AgentBrainStore {
    pub fn list_notes(&self, tag_filter: Option<&str>) -> Result<Vec<KnowledgeNote>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT id, title, summary, tags_json, content, source_type, source_refs_json, file_path, created_at, updated_at
                FROM knowledge_notes
                ORDER BY updated_at DESC
                "#,
            )
            .map_err(|e| format!("查询知识库失败: {}", e))?;

        let rows = stmt
            .query_map([], |row| {
                let tags_json: String = row.get(3)?;
                let refs_json: String = row.get(6)?;
                Ok(KnowledgeNote {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    summary: row.get(2)?,
                    tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                    content: row.get(4)?,
                    source_type: row.get(5)?,
                    source_refs: serde_json::from_str(&refs_json).unwrap_or_default(),
                    file_path: row.get(7)?,
                    created_at: row.get(8)?,
                    updated_at: row.get(9)?,
                })
            })
            .map_err(|e| format!("读取知识条目失败: {}", e))?;

        let filter_tag = tag_filter
            .map(|t| t.trim().to_lowercase())
            .filter(|t| !t.is_empty());
        let mut out = Vec::new();
        for item in rows {
            if let Ok(note) = item {
                if let Some(ref ft) = filter_tag {
                    if !note.tags.iter().any(|t| t.to_lowercase() == *ft) {
                        continue;
                    }
                }
                out.push(note);
            }
        }
        Ok(out)
    }

    pub fn get_note(&self, id: &str) -> Result<Option<KnowledgeNote>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT id, title, summary, tags_json, content, source_type, source_refs_json, file_path, created_at, updated_at
                FROM knowledge_notes
                WHERE id = ?1
                "#,
            )
            .map_err(|e| format!("查询知识条目失败: {}", e))?;

        let mut rows = stmt
            .query_map(params![id], |row| {
                let tags_json: String = row.get(3)?;
                let refs_json: String = row.get(6)?;
                Ok(KnowledgeNote {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    summary: row.get(2)?,
                    tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                    content: row.get(4)?,
                    source_type: row.get(5)?,
                    source_refs: serde_json::from_str(&refs_json).unwrap_or_default(),
                    file_path: row.get(7)?,
                    created_at: row.get(8)?,
                    updated_at: row.get(9)?,
                })
            })
            .map_err(|e| format!("读取知识条目失败: {}", e))?;

        if let Some(res) = rows.next() {
            res.map(Some).map_err(|e| format!("解析知识条目失败: {}", e))
        } else {
            Ok(None)
        }
    }

    pub fn save_note(&self, mut note: KnowledgeNote) -> Result<KnowledgeNote, String> {
        let now = Local::now().timestamp_millis();
        note.title = note.title.trim().to_string();
        if note.title.is_empty() {
            return Err("知识条目名称不能为空".to_string());
        }
        if note.id.trim().is_empty() {
            note.id = Uuid::new_v4().to_string();
        }
        if note.created_at <= 0 {
            note.created_at = now;
        }
        note.updated_at = now;
        if note.source_type.trim().is_empty() {
            note.source_type = "manual".to_string();
        }

        let mut seen = HashSet::new();
        let mut clean_tags = Vec::new();
        for t in note.tags.drain(..) {
            let trimmed = t.trim().to_string();
            if !trimmed.is_empty() && seen.insert(trimmed.to_lowercase()) {
                clean_tags.push(trimmed);
            }
        }
        note.tags = clean_tags;

        if note.summary.trim().is_empty() {
            let single_line = note
                .content
                .lines()
                .map(|l| l.trim())
                .filter(|l| !l.is_empty() && !l.starts_with('#'))
                .collect::<Vec<_>>()
                .join(" ");
            note.summary = truncate_chars(&single_line, 120);
        }

        let file_path = self.sync_markdown_file(&note)?;
        note.file_path = file_path;

        let tags_json = serde_json::to_string(&note.tags).unwrap_or_else(|_| "[]".to_string());
        let refs_json =
            serde_json::to_string(&note.source_refs).unwrap_or_else(|_| "[]".to_string());
        let tags_flat = note.tags.join(" ");

        let conn = self.lock_conn()?;
        conn.execute(
            r#"
            INSERT INTO knowledge_notes (id, title, summary, tags_json, content, source_type, source_refs_json, file_path, created_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                summary = excluded.summary,
                tags_json = excluded.tags_json,
                content = excluded.content,
                source_type = excluded.source_type,
                source_refs_json = excluded.source_refs_json,
                file_path = excluded.file_path,
                updated_at = excluded.updated_at
            "#,
            params![
                note.id,
                note.title,
                note.summary,
                tags_json,
                note.content,
                note.source_type,
                refs_json,
                note.file_path,
                note.created_at,
                note.updated_at
            ],
        )
        .map_err(|e| format!("保存知识条目失败: {}", e))?;

        if self.fts_enabled {
            let _ = conn.execute(
                "DELETE FROM knowledge_fts WHERE note_id = ?1",
                params![note.id],
            );
            let _ = conn.execute(
                "INSERT INTO knowledge_fts (note_id, title, summary, tags, content) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![note.id, note.title, note.summary, tags_flat, note.content],
            );
        }

        Ok(note)
    }

    pub fn delete_note(&self, id: &str) -> Result<(), String> {
        let md_path = {
            let conn = self.lock_conn()?;
            let existing_path: Option<String> = conn
                .query_row(
                    "SELECT file_path FROM knowledge_notes WHERE id = ?1",
                    params![id],
                    |r| r.get(0),
                )
                .ok();
            conn.execute("DELETE FROM knowledge_notes WHERE id = ?1", params![id])
                .map_err(|e| format!("删除知识条目失败: {}", e))?;
            if self.fts_enabled {
                let _ = conn.execute("DELETE FROM knowledge_fts WHERE note_id = ?1", params![id]);
            }
            existing_path
        };

        if let Some(p) = md_path {
            if !p.is_empty() {
                let _ = fs::remove_file(p);
            }
        }
        let fallback_md = self.note_md_path(id);
        if fallback_md.exists() {
            let _ = fs::remove_file(fallback_md);
        }
        Ok(())
    }

    /// Hybrid FTS5 + CJK-aware multi-term search across title, tags, summary, and content.
    pub fn search_notes(
        &self,
        query: &str,
        tag_filter: Option<&str>,
        limit: usize,
    ) -> Result<Vec<KnowledgeSearchHit>, String> {
        let limit = limit.clamp(1, 50);
        let q_trim = query.trim();
        let all_notes = self.list_notes(tag_filter)?;
        if q_trim.is_empty() {
            return Ok(all_notes
                .into_iter()
                .take(limit)
                .map(|n| KnowledgeSearchHit {
                    id: n.id,
                    title: n.title,
                    summary: n.summary,
                    tags: n.tags,
                    excerpt: build_excerpt(&n.content, &[]),
                    score: 0.0,
                    updated_at: n.updated_at,
                })
                .collect());
        }

        let mut fts_scores: HashMap<String, f64> = HashMap::new();
        if self.fts_enabled {
            let fts_tokens: Vec<String> = q_trim
                .split_whitespace()
                .map(|w| w.replace('"', ""))
                .filter(|w| !w.is_empty())
                .map(|w| format!("\"{}\"*", w))
                .collect();
            if !fts_tokens.is_empty() {
                let fts_query = fts_tokens.join(" OR ");
                if let Ok(conn) = self.lock_conn() {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT note_id, bm25(knowledge_fts) AS rank FROM knowledge_fts WHERE knowledge_fts MATCH ?1 ORDER BY rank LIMIT ?2",
                    ) {
                        if let Ok(rows) = stmt.query_map(params![fts_query, (limit * 3) as i64], |r| {
                            Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?))
                        }) {
                            for (nid, rank) in rows.flatten() {
                                fts_scores.insert(nid, (-rank).max(0.1) + 5.0);
                            }
                        }
                    }
                }
            }
        }

        let terms = extract_search_terms(q_trim);
        let q_lower = q_trim.to_lowercase();
        let mut hits: Vec<KnowledgeSearchHit> = Vec::new();

        for note in all_notes {
            let title_l = note.title.to_lowercase();
            let summary_l = note.summary.to_lowercase();
            let tags_l = note.tags.join(" ").to_lowercase();
            let content_l = note.content.to_lowercase();

            let mut score = fts_scores.get(&note.id).copied().unwrap_or(0.0);

            if title_l.contains(&q_lower) {
                score += 12.0;
            }
            if tags_l.contains(&q_lower) {
                score += 9.0;
            }
            if summary_l.contains(&q_lower) {
                score += 7.0;
            }
            if content_l.contains(&q_lower) {
                score += 5.0;
            }

            for term in &terms {
                if title_l.contains(term) {
                    score += 4.0;
                }
                if tags_l.contains(term) {
                    score += 3.0;
                }
                if summary_l.contains(term) {
                    score += 2.0;
                }
                if content_l.contains(term) {
                    score += 1.0;
                }
            }

            if score > 0.0 {
                let excerpt = build_excerpt(&note.content, &terms);
                hits.push(KnowledgeSearchHit {
                    id: note.id,
                    title: note.title,
                    summary: note.summary,
                    tags: note.tags,
                    excerpt,
                    score,
                    updated_at: note.updated_at,
                });
            }
        }

        hits.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.updated_at.cmp(&a.updated_at))
        });
        hits.truncate(limit);
        Ok(hits)
    }
}

fn extract_search_terms(query: &str) -> Vec<String> {
    let mut terms = Vec::new();
    let mut seen = HashSet::new();

    for raw in query.split(|c: char| {
        c.is_whitespace()
            || matches!(
                c,
                ',' | '，' | '。' | '？' | '?' | '!' | '！' | ';' | '；' | ':' | '：' | '/' | '\\' | '(' | ')' | '（' | '）'
            )
    }) {
        let token = raw.trim().to_lowercase();
        if token.is_empty() {
            continue;
        }
        if token.chars().count() >= 2 && seen.insert(token.clone()) {
            terms.push(token.clone());
        }
        let cjk_chars: Vec<char> = token.chars().filter(|c| is_cjk(*c)).collect();
        if cjk_chars.len() >= 2 {
            for win in cjk_chars.windows(2) {
                let bg: String = win.iter().collect();
                if seen.insert(bg.clone()) {
                    terms.push(bg);
                }
            }
        }
    }
    terms
}

fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3040..=0x30FF | 0xAC00..=0xD7AF
    )
}

fn build_excerpt(content: &str, terms: &[String]) -> String {
    let clean = content.trim();
    if clean.is_empty() {
        return String::new();
    }
    if !terms.is_empty() {
        for line in clean.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let lower = trimmed.to_lowercase();
            if terms.iter().any(|t| lower.contains(t)) {
                return truncate_chars(trimmed, 180);
            }
        }
    }
    truncate_chars(&clean.replace('\n', " "), 180)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_session_and_knowledge_crud_and_cjk_search() {
        let base = std::env::temp_dir().join(format!("xterminal_agent_test_{}", Uuid::new_v4()));
        let db_path = base.join("brain.db");
        let kb_dir = base.join("knowledge");

        let store = AgentBrainStore::open_at(db_path, kb_dir.clone()).unwrap();
        let sess = store
            .create_session(
                Some("测试对话".to_string()),
                None,
                None,
                Some(true),
                Some(true),
                None,
            )
            .unwrap();
        store
            .append_message(&sess.id, "user", "如何配置 Redis 持久化？", "", &[], &[])
            .unwrap();

        let note = store
            .save_note(KnowledgeNote {
                title: "Redis 持久化 RDB 与 AOF 策略".to_string(),
                summary: "总结 Redis RDB 快照和 AOF 追加日志的适用场景".to_string(),
                tags: vec!["Redis".to_string(), "数据库".to_string()],
                content: "Redis 支持 RDB 和 AOF 两种持久化方式。生产环境推荐同时开启。".to_string(),
                source_type: "distill".to_string(),
                ..Default::default()
            })
            .unwrap();

        assert!(std::path::Path::new(&note.file_path).exists());

        let hits = store.search_notes("Redis持久化怎么选", None, 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, note.id);

        store.delete_note(&note.id).unwrap();
        assert!(!std::path::Path::new(&note.file_path).exists());
        let _ = fs::remove_dir_all(base);
    }
}
