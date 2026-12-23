use crate::agent::approval::authorize_wiki_write;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::AgentRuntime;
use crate::core::storage;
use crate::wiki::commands::emit_wiki_changed;
use crate::wiki::vault::{
    append_log_entry, ingest_text_to_raw, is_wiki_writable_rel, normalize_rel_path,
    read_text_file_safe, sandbox_for_vault, MAX_WIKI_FILE_BYTES,
};
use crate::wiki::WikiManager;
use async_trait::async_trait;
use serde_json::{json, Value};
use std::fs;
use std::sync::Arc;

const MAX_TOOL_READ_BYTES: usize = 128 * 1024;

pub struct WikiIndexTool {
    pub wiki: Arc<WikiManager>,
}

#[async_trait]
impl AgentTool for WikiIndexTool {
    fn name(&self) -> &str {
        "wiki_index"
    }

    fn description(&self) -> &str {
        "Read the LLM Wiki global catalog `index.md` (with compiled page navigation) and optionally the `SCHEMA.md` maintenance specification."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "include_schema": {
                    "type": "boolean",
                    "description": "Whether to also return SCHEMA.md maintenance rules (default true)"
                }
            }
        })
    }

    fn format_title(&self, _arguments: &str) -> String {
        "读取 Wiki 目录索引".to_string()
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let include_schema = args
            .get("include_schema")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);

        let wiki = self.wiki.clone();
        match tokio::task::spawn_blocking(move || {
            let (root, _) = wiki.resolve_vault()?;
            let _ = wiki.db().sync_vault(&root, false);

            let index_content = fs::read_to_string(root.join("index.md")).unwrap_or_default();
            let schema_content = if include_schema {
                fs::read_to_string(root.join("SCHEMA.md")).unwrap_or_default()
            } else {
                String::new()
            };

            Ok::<_, String>(json!({
                "index": index_content,
                "schema": if include_schema { Some(schema_content) } else { None },
            }))
        })
        .await
        {
            Ok(Ok(val)) => ToolResult::success(val),
            Ok(Err(e)) => ToolResult::err(e),
            Err(e) => ToolResult::err(format!("Wiki 索引读取异常: {}", e)),
        }
    }
}

pub struct WikiSearchTool {
    pub wiki: Arc<WikiManager>,
}

#[async_trait]
impl AgentTool for WikiSearchTool {
    fn name(&self) -> &str {
        "wiki_search"
    }

    fn description(&self) -> &str {
        "Full-text search across compiled pages (`wiki/`) and raw sources (`raw/`) in the LLM Wiki knowledge base using SQLite FTS5."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Search keywords"
                },
                "scope": {
                    "type": "string",
                    "enum": ["wiki", "raw", "all"],
                    "description": "Search scope (default all)"
                },
                "limit": {
                    "type": "integer",
                    "description": "Maximum number of hits to return (default 10, max 50)"
                }
            },
            "required": ["query"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let q = args.get("query").and_then(|v| v.as_str()).unwrap_or("").trim();
        if q.is_empty() {
            "搜索 Wiki 知识库".to_string()
        } else {
            format!("搜索 Wiki: {}", q)
        }
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let scope = args.get("scope").and_then(|v| v.as_str()).unwrap_or("all").to_string();
        let limit = args
            .get("limit")
            .and_then(|v| v.as_u64())
            .unwrap_or(10)
            .clamp(1, 50) as usize;

        let wiki = self.wiki.clone();
        match tokio::task::spawn_blocking(move || {
            let (root, _) = wiki.resolve_vault()?;
            let hits = wiki.db().search(&root, &query, &scope, limit)?;
            Ok::<_, String>(json!({ "hits": hits }))
        })
        .await
        {
            Ok(Ok(val)) => ToolResult::success(val),
            Ok(Err(e)) => ToolResult::err(e),
            Err(e) => ToolResult::err(format!("Wiki 搜索异常: {}", e)),
        }
    }
}

pub struct WikiReadTool {
    pub wiki: Arc<WikiManager>,
}

#[async_trait]
impl AgentTool for WikiReadTool {
    fn name(&self) -> &str {
        "wiki_read"
    }

    fn description(&self) -> &str {
        "Read the Markdown content (with line numbers) of a specified Wiki page or raw source, along with its outbound links and backlinks."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Path relative to the Wiki root, e.g. wiki/runbooks/nginx-502.md or raw/2026-11-19-log.md"
                },
                "start_line": {
                    "type": "integer",
                    "description": "Optional 1-based start line number"
                },
                "end_line": {
                    "type": "integer",
                    "description": "Optional 1-based end line number"
                }
            },
            "required": ["path"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let p = args.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
        if p.is_empty() {
            "读取 Wiki 页面".to_string()
        } else {
            format!("读取 Wiki: {}", p)
        }
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let rel_req = args.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let start_line = args
            .get("start_line")
            .and_then(|v| v.as_u64())
            .map(|v| v.max(1) as usize);
        let end_line = args
            .get("end_line")
            .and_then(|v| v.as_u64())
            .map(|v| v.max(1) as usize);

        let wiki = self.wiki.clone();
        match tokio::task::spawn_blocking(move || {
            let (root, _) = wiki.resolve_vault()?;
            let _ = wiki.db().sync_vault(&root, false);

            let sandbox = sandbox_for_vault(&root)?;
            let (clean_rel, abs) = sandbox.resolve_existing(&rel_req, false)?;
            let full_text = read_text_file_safe(&abs)?;

            let all_lines: Vec<&str> = full_text.lines().collect();
            let total_lines = all_lines.len();
            let s_idx = start_line.map(|n| n.saturating_sub(1)).unwrap_or(0);
            let e_idx = end_line
                .map(|n| n.min(total_lines))
                .unwrap_or(total_lines);

            let mut snippet = String::new();
            let mut truncated = false;
            if s_idx < e_idx {
                for (offset, line) in all_lines[s_idx..e_idx].iter().enumerate() {
                    let formatted = format!("{:>4} | {}\n", s_idx + offset + 1, line);
                    if snippet.len() + formatted.len() > MAX_TOOL_READ_BYTES {
                        truncated = true;
                        break;
                    }
                    snippet.push_str(&formatted);
                }
            }

            let (outbound, backlinks) = wiki
                .db()
                .get_links_for_page(&root, &clean_rel)
                .unwrap_or_default();

            Ok::<_, String>(json!({
                "path": clean_rel,
                "totalLines": total_lines,
                "truncated": truncated,
                "content": snippet,
                "outboundLinks": outbound,
                "backlinks": backlinks,
            }))
        })
        .await
        {
            Ok(Ok(val)) => ToolResult::success(val),
            Ok(Err(e)) => ToolResult::err(e),
            Err(e) => ToolResult::err(format!("Wiki 页面读取异常: {}", e)),
        }
    }
}

pub struct WikiWriteTool {
    pub wiki: Arc<WikiManager>,
    pub runtime: Arc<AgentRuntime>,
}

#[async_trait]
impl AgentTool for WikiWriteTool {
    fn name(&self) -> &str {
        "wiki_write"
    }

    fn description(&self) -> &str {
        "Create or update a `wiki/**/*.md` page, `index.md`, or `log.md` (modifying read-only `raw/` or `SCHEMA.md` is forbidden). Automatically updates FTS5 full-text index and bidirectional links."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Target relative path, e.g. wiki/runbooks/nginx-502.md or index.md"
                },
                "content": {
                    "type": "string",
                    "description": "Full Markdown content (include YAML frontmatter and [[wikilinks]] where appropriate)"
                },
                "mode": {
                    "type": "string",
                    "enum": ["overwrite", "append"],
                    "description": "Write mode: overwrite (default) or append"
                },
                "log_action": {
                    "type": "string",
                    "description": "Optional action tag automatically appended to log.md when writing a wiki/ page, e.g. ingest / update / lint"
                },
                "log_summary": {
                    "type": "string",
                    "description": "Optional one-line change summary automatically appended to log.md"
                }
            },
            "required": ["path", "content"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let p = args.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
        if p.is_empty() {
            "更新 Wiki 词条".to_string()
        } else {
            format!("写入 Wiki: {}", p)
        }
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let path_req = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("");
        let mode = args.get("mode").and_then(|v| v.as_str()).unwrap_or("overwrite");
        let log_action = args
            .get("log_action")
            .and_then(|v| v.as_str())
            .unwrap_or("update");
        let log_summary = args
            .get("log_summary")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();

        let clean_req = normalize_rel_path(path_req);
        if !is_wiki_writable_rel(&clean_req, false) {
            return ToolResult::err(
                "安全拦截：wiki_write 仅允许写入 wiki/**/*.md、index.md 或 log.md，禁止改写 raw/ 或 SCHEMA.md",
            );
        }
        if content.len() > MAX_WIKI_FILE_BYTES {
            return ToolResult::err("写入内容超出 2MB 上限");
        }
        if ctx.cancel.is_cancelled() {
            return ToolResult::err("任务已取消");
        }

        let wiki_probe = self.wiki.clone();
        let clean_req_probe = clean_req.clone();
        let (vault_key, target_rel, existed) = match tokio::task::spawn_blocking(move || {
            let (root, _) = wiki_probe.resolve_vault()?;
            let sandbox = sandbox_for_vault(&root)?;
            let (clean_rel, _abs, existed) = sandbox.resolve_for_write(&clean_req_probe)?;
            Ok::<_, String>((root.to_string_lossy().to_string(), clean_rel, existed))
        })
        .await
        {
            Ok(Ok(info)) => info,
            Ok(Err(e)) => return ToolResult::err(e),
            Err(e) => return ToolResult::err(format!("Wiki 路径校验异常: {}", e)),
        };

        let approval_reason = if !log_summary.is_empty() {
            format!("{} [{} {}]", log_summary, mode, target_rel)
        } else {
            format!("写入 Wiki 页面 [{} {}]", mode, target_rel)
        };
        if let Err(deny_err) = authorize_wiki_write(
            &self.runtime,
            "wiki_write",
            &vault_key,
            &target_rel,
            mode,
            existed,
            content,
            &approval_reason,
            ctx,
        )
        .await
        {
            return ToolResult::err(deny_err);
        }

        let content_owned = content.to_string();
        let content_len = content_owned.len();
        let mode_owned = mode.to_string();
        let log_action_owned = log_action.to_string();
        let log_summary_owned = log_summary.to_string();
        let wiki = self.wiki.clone();

        let result_path = match tokio::task::spawn_blocking(move || {
            let (root, _) = wiki.resolve_vault()?;
            let _guard = wiki.lock_io()?;
            let sandbox = sandbox_for_vault(&root)?;
            let (clean_rel, abs, existed) = sandbox.resolve_for_write(&clean_req)?;

            let final_content = if mode_owned == "append" && existed {
                let prev = fs::read_to_string(&abs).unwrap_or_default();
                if prev.ends_with('\n') || prev.is_empty() {
                    format!("{}{}", prev, content_owned)
                } else {
                    format!("{}\n{}", prev, content_owned)
                }
            } else {
                content_owned
            };

            if final_content.len() > MAX_WIKI_FILE_BYTES {
                return Err("追加后文件体积超出 2MB 上限".to_string());
            }
            storage::write_file_atomic(&abs, final_content.as_bytes())?;
            wiki.db()
                .upsert_single_page(&root, &clean_rel, &final_content)?;

            if clean_rel.starts_with("wiki/") && !log_summary_owned.is_empty() {
                append_log_entry(&root, &log_action_owned, &clean_rel, &log_summary_owned)?;
                if let Ok(log_text) = fs::read_to_string(root.join("log.md")) {
                    let _ = wiki.db().upsert_single_page(&root, "log.md", &log_text);
                }
            }

            Ok::<_, String>(clean_rel)
        })
        .await
        {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => return ToolResult::err(e),
            Err(e) => return ToolResult::err(format!("Wiki 写入异常: {}", e)),
        };

        if let Some(ref app) = ctx.app {
            emit_wiki_changed(app, "agent_write", Some(&result_path));
        }

        ToolResult::success(json!({
            "path": result_path,
            "mode": mode,
            "bytes": content_len,
        }))
    }
}

pub struct WikiIngestRawTool {
    pub wiki: Arc<WikiManager>,
    pub runtime: Arc<AgentRuntime>,
}

#[async_trait]
impl AgentTool for WikiIngestRawTool {
    fn name(&self) -> &str {
        "wiki_ingest_raw"
    }

    fn description(&self) -> &str {
        "Archive high-value raw text or session findings verbatim into the read-only `raw/` directory (which can then be compiled into `wiki/` via `wiki_write`)."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "title": {
                    "type": "string",
                    "description": "Title of the raw source document"
                },
                "content": {
                    "type": "string",
                    "description": "Body content of the raw source"
                },
                "source_label": {
                    "type": "string",
                    "description": "Source label, e.g. agent-session / web / note"
                }
            },
            "required": ["title", "content"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let t = args.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        if t.is_empty() {
            "归档原始资料到 raw/".to_string()
        } else {
            format!("归档原始资料: {}", t)
        }
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        if ctx.cancel.is_cancelled() {
            return ToolResult::err("任务已取消");
        }
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let title = args.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let source_label = args
            .get("source_label")
            .and_then(|v| v.as_str())
            .unwrap_or("agent-session")
            .to_string();

        if content.len() > MAX_WIKI_FILE_BYTES {
            return ToolResult::err("归档内容超出 2MB 上限");
        }

        let wiki_probe = self.wiki.clone();
        let vault_key = match tokio::task::spawn_blocking(move || {
            let (root, _) = wiki_probe.resolve_vault()?;
            Ok::<_, String>(root.to_string_lossy().to_string())
        })
        .await
        {
            Ok(Ok(k)) => k,
            Ok(Err(e)) => return ToolResult::err(e),
            Err(e) => return ToolResult::err(format!("Wiki 路径校验异常: {}", e)),
        };

        let target_label = format!("raw/{}", if title.trim().is_empty() { "untitled" } else { title.trim() });
        let approval_reason = format!("归档原始资料到 {}（来源: {}）", target_label, source_label);
        if let Err(deny_err) = authorize_wiki_write(
            &self.runtime,
            "wiki_ingest_raw",
            &vault_key,
            &target_label,
            "create",
            false,
            &content,
            &approval_reason,
            ctx,
        )
        .await
        {
            return ToolResult::err(deny_err);
        }

        let wiki = self.wiki.clone();
        let res = match tokio::task::spawn_blocking(move || {
            let (root, _) = wiki.resolve_vault()?;
            let _guard = wiki.lock_io()?;
            let out = ingest_text_to_raw(&root, &title, &content, &source_label, None)?;
            let full = fs::read_to_string(root.join(&out.rel_path)).unwrap_or_default();
            let _ = wiki.db().upsert_single_page(&root, &out.rel_path, &full);
            Ok::<_, String>(out)
        })
        .await
        {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => return ToolResult::err(e),
            Err(e) => return ToolResult::err(format!("Wiki 归档异常: {}", e)),
        };

        if let Some(ref app) = ctx.app {
            emit_wiki_changed(app, "agent_ingest_raw", Some(&res.rel_path));
        }

        ToolResult::success(json!(res))
    }
}

pub struct WikiLintTool {
    pub wiki: Arc<WikiManager>,
}

#[async_trait]
impl AgentTool for WikiLintTool {
    fn name(&self) -> &str {
        "wiki_lint"
    }

    fn description(&self) -> &str {
        "Run a deterministic health check on the LLM Wiki knowledge base, reporting broken links, orphan pages, unindexed wiki pages, stale index links, and uncompiled raw sources."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {}
        })
    }

    fn format_title(&self, _arguments: &str) -> String {
        "巡检 Wiki 健康状态".to_string()
    }

    async fn execute(&self, _ctx: &ToolCtx, _arguments: &str) -> ToolResult {
        let wiki = self.wiki.clone();
        match tokio::task::spawn_blocking(move || {
            let (root, _) = wiki.resolve_vault()?;
            let report = wiki.db().lint_vault(&root)?;
            Ok::<_, String>(json!(report))
        })
        .await
        {
            Ok(Ok(val)) => ToolResult::success(val),
            Ok(Err(e)) => ToolResult::err(e),
            Err(e) => ToolResult::err(format!("Wiki 巡检异常: {}", e)),
        }
    }
}
