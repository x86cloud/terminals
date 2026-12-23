use super::models::{AgentMessageRecord, AgentSessionRecord, KnowledgeCitation};
use super::{truncate_chars, AgentBrainStore};
use crate::agent::types::StepNode;
use chrono::Local;
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

const SESSION_SELECT_COLS: &str = r#"
    SELECT
        s.id,
        s.title,
        s.model_id,
        s.mode,
        s.web_search,
        s.use_knowledge,
        s.workspace_dir,
        s.created_at,
        s.updated_at,
        (SELECT COUNT(*) FROM agent_messages m WHERE m.session_id = s.id) AS msg_cnt,
        COALESCE((
            SELECT m2.content FROM agent_messages m2
            WHERE m2.session_id = s.id
            ORDER BY m2.created_at DESC, m2.rowid DESC
            LIMIT 1
        ), '') AS last_preview
    FROM agent_sessions s
"#;

fn map_session_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<AgentSessionRecord> {
    let raw_preview: String = row.get(10)?;
    Ok(AgentSessionRecord {
        id: row.get(0)?,
        title: row.get(1)?,
        model_id: row.get(2)?,
        mode: row.get::<_, String>(3).unwrap_or_else(|_| "default".to_string()),
        web_search: row.get::<_, i64>(4)? != 0,
        use_knowledge: row.get::<_, i64>(5)? != 0,
        workspace_dir: row.get::<_, String>(6).unwrap_or_default(),
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
        message_count: row.get::<_, i64>(9)?.max(0) as usize,
        preview: truncate_chars(&raw_preview.replace('\n', " "), 60),
    })
}

impl AgentBrainStore {
    pub fn list_sessions(&self) -> Result<Vec<AgentSessionRecord>, String> {
        let conn = self.lock_conn()?;
        let sql = format!("{} ORDER BY s.updated_at DESC, s.rowid DESC", SESSION_SELECT_COLS);
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("查询会话列表失败: {}", e))?;

        let rows = stmt
            .query_map([], map_session_row)
            .map_err(|e| format!("读取会话记录失败: {}", e))?;

        let mut list = Vec::new();
        for item in rows {
            if let Ok(rec) = item {
                list.push(rec);
            }
        }
        Ok(list)
    }

    pub fn get_session(&self, session_id: &str) -> Result<Option<AgentSessionRecord>, String> {
        let conn = self.lock_conn()?;
        let sql = format!("{} WHERE s.id = ?1 LIMIT 1", SESSION_SELECT_COLS);
        conn.query_row(&sql, params![session_id], map_session_row)
            .optional()
            .map_err(|e| format!("查询会话失败: {}", e))
    }

    pub fn create_session(
        &self,
        title: Option<String>,
        model_id: Option<String>,
        mode: Option<String>,
        web_search: Option<bool>,
        use_knowledge: Option<bool>,
        workspace_dir: Option<String>,
    ) -> Result<AgentSessionRecord, String> {
        let now = Local::now().timestamp_millis();
        let id = Uuid::new_v4().to_string();
        let clean_title = title
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "新对话".to_string());
        let model = model_id.unwrap_or_default();
        let clean_mode = match mode.as_deref() {
            Some("planning") => "planning".to_string(),
            _ => "default".to_string(),
        };
        let ws = web_search.unwrap_or(true);
        let uk = use_knowledge.unwrap_or(true);
        let wd = workspace_dir
            .map(|s| s.trim().to_string())
            .unwrap_or_default();

        let conn = self.lock_conn()?;
        conn.execute(
            r#"
            INSERT INTO agent_sessions (id, title, model_id, mode, web_search, use_knowledge, workspace_dir, created_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            "#,
            params![
                id,
                clean_title,
                model,
                clean_mode,
                if ws { 1 } else { 0 },
                if uk { 1 } else { 0 },
                wd,
                now,
                now
            ],
        )
        .map_err(|e| format!("创建对话失败: {}", e))?;

        Ok(AgentSessionRecord {
            id,
            title: clean_title,
            model_id: model,
            mode: clean_mode,
            web_search: ws,
            use_knowledge: uk,
            workspace_dir: wd,
            created_at: now,
            updated_at: now,
            message_count: 0,
            preview: String::new(),
        })
    }

    pub fn rename_session(&self, session_id: &str, title: &str) -> Result<(), String> {
        let clean = title.trim();
        if clean.is_empty() {
            return Err("对话标题不能为空".to_string());
        }
        let now = Local::now().timestamp_millis();
        let conn = self.lock_conn()?;
        conn.execute(
            "UPDATE agent_sessions SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![clean, now, session_id],
        )
        .map_err(|e| format!("重命名对话失败: {}", e))?;
        Ok(())
    }

    pub fn update_session_prefs(
        &self,
        session_id: &str,
        model_id: Option<String>,
        mode: Option<String>,
        web_search: Option<bool>,
        use_knowledge: Option<bool>,
        workspace_dir: Option<String>,
    ) -> Result<(), String> {
        let now = Local::now().timestamp_millis();
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启事务失败: {}", e))?;
        let mut updated = false;
        if let Some(m) = model_id {
            tx.execute(
                "UPDATE agent_sessions SET model_id = ?1 WHERE id = ?2",
                params![m, session_id],
            )
            .map_err(|e| format!("更新会话模型失败: {}", e))?;
            updated = true;
        }
        if let Some(md) = mode {
            let clean_mode = if md == "planning" { "planning" } else { "default" };
            tx.execute(
                "UPDATE agent_sessions SET mode = ?1 WHERE id = ?2",
                params![clean_mode, session_id],
            )
            .map_err(|e| format!("更新会话模式失败: {}", e))?;
            updated = true;
        }
        if let Some(ws) = web_search {
            tx.execute(
                "UPDATE agent_sessions SET web_search = ?1 WHERE id = ?2",
                params![if ws { 1 } else { 0 }, session_id],
            )
            .map_err(|e| format!("更新会话搜索配置失败: {}", e))?;
            updated = true;
        }
        if let Some(uk) = use_knowledge {
            tx.execute(
                "UPDATE agent_sessions SET use_knowledge = ?1 WHERE id = ?2",
                params![if uk { 1 } else { 0 }, session_id],
            )
            .map_err(|e| format!("更新会话知识库配置失败: {}", e))?;
            updated = true;
        }
        if let Some(wd) = workspace_dir {
            tx.execute(
                "UPDATE agent_sessions SET workspace_dir = ?1 WHERE id = ?2",
                params![wd.trim(), session_id],
            )
            .map_err(|e| format!("更新会话工作目录失败: {}", e))?;
            updated = true;
        }
        if updated {
            tx.execute(
                "UPDATE agent_sessions SET updated_at = ?1 WHERE id = ?2",
                params![now, session_id],
            )
            .map_err(|e| format!("更新会话时间失败: {}", e))?;
        }
        tx.commit()
            .map_err(|e| format!("提交会话配置事务失败: {}", e))?;
        Ok(())
    }

    pub fn delete_session(&self, session_id: &str) -> Result<(), String> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启事务失败: {}", e))?;
        tx.execute(
            "DELETE FROM agent_messages WHERE session_id = ?1",
            params![session_id],
        )
        .map_err(|e| format!("删除消息记录失败: {}", e))?;
        tx.execute(
            "DELETE FROM agent_sessions WHERE id = ?1",
            params![session_id],
        )
        .map_err(|e| format!("删除会话失败: {}", e))?;
        tx.commit()
            .map_err(|e| format!("提交删除会话事务失败: {}", e))?;
        Ok(())
    }

    pub fn list_messages(&self, session_id: &str) -> Result<Vec<AgentMessageRecord>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT id, session_id, role, content, reasoning_content, steps_json, citations_json, images_json, created_at
                FROM agent_messages
                WHERE session_id = ?1
                ORDER BY created_at ASC, rowid ASC
                "#,
            )
            .map_err(|e| format!("查询消息记录失败: {}", e))?;

        let rows = stmt
            .query_map(params![session_id], |row| {
                let steps_json: String = row.get(5)?;
                let citations_json: String = row.get(6)?;
                let images_json: String = row.get(7).unwrap_or_else(|_| "[]".to_string());
                Ok(AgentMessageRecord {
                    id: row.get(0)?,
                    session_id: row.get(1)?,
                    role: row.get(2)?,
                    content: row.get(3)?,
                    reasoning_content: row.get(4)?,
                    steps: serde_json::from_str(&steps_json).unwrap_or_default(),
                    citations: serde_json::from_str(&citations_json).unwrap_or_default(),
                    images: serde_json::from_str(&images_json).unwrap_or_default(),
                    created_at: row.get(8)?,
                })
            })
            .map_err(|e| format!("解析消息记录失败: {}", e))?;

        let mut list = Vec::new();
        for item in rows {
            if let Ok(m) = item {
                list.push(m);
            }
        }
        Ok(list)
    }

    /// Lightweight query for LLM context building: selects only `(role, content, images)`
    /// for the latest `limit` messages without deserializing `steps_json` or `citations_json`.
    pub fn list_recent_chat_messages(
        &self,
        session_id: &str,
        limit: usize,
    ) -> Result<Vec<(String, String, Vec<String>)>, String> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT role, content, images_json
                FROM agent_messages
                WHERE session_id = ?1
                ORDER BY created_at DESC, rowid DESC
                LIMIT ?2
                "#,
            )
            .map_err(|e| format!("查询最近消息失败: {}", e))?;

        let rows = stmt
            .query_map(params![session_id, limit as i64], |row| {
                let role: String = row.get(0)?;
                let content: String = row.get(1)?;
                let images_json: String = row.get(2).unwrap_or_else(|_| "[]".to_string());
                let images: Vec<String> = serde_json::from_str(&images_json).unwrap_or_default();
                Ok((role, content, images))
            })
            .map_err(|e| format!("读取最近消息失败: {}", e))?;

        let mut list = Vec::new();
        for item in rows {
            if let Ok(m) = item {
                list.push(m);
            }
        }
        list.reverse();
        Ok(list)
    }

    pub fn append_message(
        &self,
        session_id: &str,
        role: &str,
        content: &str,
        reasoning_content: &str,
        steps: &[StepNode],
        citations: &[KnowledgeCitation],
    ) -> Result<AgentMessageRecord, String> {
        self.append_message_with_images(
            session_id,
            role,
            content,
            reasoning_content,
            steps,
            citations,
            &[],
        )
    }

    pub fn append_message_with_images(
        &self,
        session_id: &str,
        role: &str,
        content: &str,
        reasoning_content: &str,
        steps: &[StepNode],
        citations: &[KnowledgeCitation],
        images: &[String],
    ) -> Result<AgentMessageRecord, String> {
        let now = Local::now().timestamp_millis();
        let id = Uuid::new_v4().to_string();
        let steps_json = serde_json::to_string(steps).unwrap_or_else(|_| "[]".to_string());
        let citations_json = serde_json::to_string(citations).unwrap_or_else(|_| "[]".to_string());
        let images_json = serde_json::to_string(images).unwrap_or_else(|_| "[]".to_string());

        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启事务失败: {}", e))?;
        tx.execute(
            r#"
            INSERT INTO agent_messages (id, session_id, role, content, reasoning_content, steps_json, citations_json, images_json, created_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            "#,
            params![
                id,
                session_id,
                role,
                content,
                reasoning_content,
                steps_json,
                citations_json,
                images_json,
                now
            ],
        )
        .map_err(|e| format!("保存消息失败: {}", e))?;

        tx.execute(
            "UPDATE agent_sessions SET updated_at = ?1 WHERE id = ?2",
            params![now, session_id],
        )
        .map_err(|e| format!("更新会话时间失败: {}", e))?;

        tx.commit()
            .map_err(|e| format!("提交保存消息事务失败: {}", e))?;

        Ok(AgentMessageRecord {
            id,
            session_id: session_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            reasoning_content: reasoning_content.to_string(),
            steps: steps.to_vec(),
            citations: citations.to_vec(),
            images: images.to_vec(),
            created_at: now,
        })
    }

    pub fn load_messages_by_ids(
        &self,
        message_ids: &[String],
    ) -> Result<Vec<(String, String, AgentMessageRecord)>, String> {
        if message_ids.is_empty() {
            return Ok(Vec::new());
        }
        let placeholders = (1..=message_ids.len())
            .map(|i| format!("?{}", i))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            r#"
            SELECT m.id, m.session_id, s.title, m.role, m.content, m.reasoning_content, m.steps_json, m.citations_json, m.images_json, m.created_at
            FROM agent_messages m
            JOIN agent_sessions s ON s.id = m.session_id
            WHERE m.id IN ({})
            ORDER BY m.created_at ASC, m.rowid ASC
            "#,
            placeholders
        );

        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("查询选中消息失败: {}", e))?;

        let params_vec: Vec<&dyn rusqlite::ToSql> = message_ids
            .iter()
            .map(|s| s as &dyn rusqlite::ToSql)
            .collect();
        let rows = stmt
            .query_map(params_vec.as_slice(), |row| {
                let id: String = row.get(0)?;
                let sid: String = row.get(1)?;
                let stitle: String = row.get(2)?;
                let steps_json: String = row.get(6)?;
                let citations_json: String = row.get(7)?;
                let images_json: String = row.get(8).unwrap_or_else(|_| "[]".to_string());
                Ok((
                    sid.clone(),
                    stitle,
                    AgentMessageRecord {
                        id,
                        session_id: sid,
                        role: row.get(3)?,
                        content: row.get(4)?,
                        reasoning_content: row.get(5)?,
                        steps: serde_json::from_str(&steps_json).unwrap_or_default(),
                        citations: serde_json::from_str(&citations_json).unwrap_or_default(),
                        images: serde_json::from_str(&images_json).unwrap_or_default(),
                        created_at: row.get(9)?,
                    },
                ))
            })
            .map_err(|e| format!("读取选中消息失败: {}", e))?;

        let mut out = Vec::new();
        for item in rows {
            if let Ok(pair) = item {
                out.push(pair);
            }
        }
        Ok(out)
    }
}
