use crate::agent::approval::authorize_local_write;
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::AgentRuntime;
use crate::core::storage;
use async_trait::async_trait;
use chrono::{DateTime, Local};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

fn acquire_append_lock(path: &Path) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
    let map = LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .entry(path.to_path_buf())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
}

const MAX_READ_BYTES: usize = 128 * 1024;
const MAX_WRITE_BYTES: usize = 2 * 1024 * 1024;
const IGNORED_TREE_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    "__pycache__",
    ".venv",
    ".next",
];

#[derive(Clone)]
pub struct WorkspaceSandbox {
    canon_root: PathBuf,
    display_root: String,
}

impl WorkspaceSandbox {
    pub fn new(root: &str) -> Result<Self, String> {
        let trimmed = root.trim();
        if trimmed.is_empty() {
            return Err("未指定本地工作目录".to_string());
        }
        let meta = fs::metadata(trimmed)
            .map_err(|e| format!("无法访问工作目录 [{}]: {}", trimmed, e))?;
        if !meta.is_dir() {
            return Err(format!("工作目录路径不是文件夹: {}", trimmed));
        }
        let canon_root = fs::canonicalize(trimmed)
            .map_err(|e| format!("规范化工作目录失败 [{}]: {}", trimmed, e))?;
        let display_root = strip_win_verbatim(&canon_root);
        Ok(Self {
            canon_root,
            display_root,
        })
    }

    pub fn root_key(&self) -> &str {
        &self.display_root
    }

    fn clean_relative(raw: &str, allow_empty: bool) -> Result<PathBuf, String> {
        let normalized = raw.trim().replace('\\', "/");
        if normalized.is_empty() || normalized == "." {
            return if allow_empty {
                Ok(PathBuf::new())
            } else {
                Err("文件路径不能为空，且不能指向工作目录本身".to_string())
            };
        }
        let p = Path::new(&normalized);
        if p.is_absolute() {
            return Err("仅允许传入工作目录内的相对路径，不允许绝对路径".to_string());
        }
        let mut clean = PathBuf::new();
        for comp in p.components() {
            match comp {
                Component::CurDir => {}
                Component::Normal(seg) => clean.push(seg),
                Component::ParentDir => {
                    return Err("安全拦截：路径不允许包含 '..'".to_string());
                }
                Component::RootDir | Component::Prefix(_) => {
                    return Err("仅允许传入工作目录内的相对路径".to_string());
                }
            }
        }
        if clean.as_os_str().is_empty() && !allow_empty {
            return Err("文件路径不能为空".to_string());
        }
        Ok(clean)
    }

    fn rel_display(rel: &Path) -> String {
        let s = rel.to_string_lossy().replace('\\', "/");
        if s.is_empty() {
            ".".to_string()
        } else {
            s
        }
    }

    /// Resolves an existing file or directory inside the sandbox, blocking symlink escapes.
    pub fn resolve_existing(&self, raw: &str, allow_root: bool) -> Result<(String, PathBuf), String> {
        let rel = Self::clean_relative(raw, allow_root)?;
        let joined = if rel.as_os_str().is_empty() {
            self.canon_root.clone()
        } else {
            self.canon_root.join(&rel)
        };
        let canon = fs::canonicalize(&joined)
            .map_err(|e| format!("路径不存在或无法访问 [{}]: {}", Self::rel_display(&rel), e))?;
        if !canon.starts_with(&self.canon_root) {
            return Err(format!(
                "安全拦截：路径 [{}] 指向工作目录之外",
                Self::rel_display(&rel)
            ));
        }
        Ok((Self::rel_display(&rel), canon))
    }

    /// Resolves a target file path for writing, verifying that any existing target or nearest
    /// existing ancestor directory resolves strictly inside `canon_root`.
    pub fn resolve_for_write(&self, raw: &str) -> Result<(String, PathBuf, bool), String> {
        let rel = Self::clean_relative(raw, false)?;
        if rel.components().any(|c| c.as_os_str() == ".git") {
            return Err("安全拦截：禁止写入 .git 目录".to_string());
        }
        let rel_str = Self::rel_display(&rel);
        let target = self.canon_root.join(&rel);

        if let Ok(meta) = fs::symlink_metadata(&target) {
            if meta.is_dir() {
                return Err(format!("目标路径是目录而非文件: {}", rel_str));
            }
            let canon = fs::canonicalize(&target)
                .map_err(|e| format!("校验目标文件失败 [{}]: {}", rel_str, e))?;
            if !canon.starts_with(&self.canon_root) {
                return Err(format!("安全拦截：目标文件 [{}] 指向工作目录之外", rel_str));
            }
            return Ok((rel_str, canon, true));
        }

        // Walk up to the nearest existing ancestor to prevent writing through external symlinks.
        let mut probe = target.parent();
        let mut suffix_parts: Vec<std::ffi::OsString> = Vec::new();
        if let Some(name) = target.file_name() {
            suffix_parts.push(name.to_os_string());
        }
        while let Some(cur) = probe {
            if cur.exists() {
                let canon_anc = fs::canonicalize(cur)
                    .map_err(|e| format!("校验父目录失败 [{}]: {}", rel_str, e))?;
                if !canon_anc.starts_with(&self.canon_root) {
                    return Err(format!("安全拦截：父目录 [{}] 指向工作目录之外", rel_str));
                }
                if !canon_anc.is_dir() {
                    return Err(format!("父路径不是目录: {}", rel_str));
                }
                let mut rebuilt = canon_anc;
                for part in suffix_parts.into_iter().rev() {
                    rebuilt.push(part);
                }
                return Ok((rel_str, rebuilt, false));
            }
            if let Some(name) = cur.file_name() {
                suffix_parts.push(name.to_os_string());
            }
            probe = cur.parent();
        }

        Err(format!("无法解析写入路径: {}", rel_str))
    }
}

fn strip_win_verbatim(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

fn format_mtime(meta: &fs::Metadata) -> String {
    meta.modified()
        .ok()
        .map(|st| {
            let dt: DateTime<Local> = st.into();
            dt.format("%Y-%m-%d %H:%M:%S").to_string()
        })
        .unwrap_or_default()
}

// ============================================================================
// local_list
// ============================================================================

pub struct LocalListTool {
    pub sandbox: WorkspaceSandbox,
}

#[async_trait]
impl AgentTool for LocalListTool {
    fn name(&self) -> &str {
        "local_list"
    }

    fn description(&self) -> &str {
        "List direct files and subdirectories inside a specified relative directory of the bound local workspace (with type, size, and modified time)."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Relative path inside the workspace, default \".\" for the root directory"
                },
                "show_hidden": {
                    "type": "boolean",
                    "description": "Whether to include hidden entries starting with '.', default false"
                },
                "max_entries": {
                    "type": "integer",
                    "description": "Maximum number of entries to return, default 200, max 500"
                }
            }
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let p = args.get("path").and_then(|v| v.as_str()).unwrap_or(".").trim();
        format!("Listed local directory \"{}\"", if p.is_empty() { "." } else { p })
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let raw_path = args.get("path").and_then(|v| v.as_str()).unwrap_or(".").to_string();
        let show_hidden = args
            .get("show_hidden")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let max_entries = args
            .get("max_entries")
            .and_then(|v| v.as_u64())
            .unwrap_or(200)
            .clamp(1, 500) as usize;

        let sandbox = self.sandbox.clone();
        match tokio::task::spawn_blocking(move || {
            let (rel_dir, full_dir) = sandbox.resolve_existing(&raw_path, true)?;
            if !full_dir.is_dir() {
                return Err(format!("路径不是目录: {}", rel_dir));
            }
            let rd = fs::read_dir(&full_dir)
                .map_err(|e| format!("读取目录失败 [{}]: {}", rel_dir, e))?;

            let mut items: Vec<(bool, String, Value)> = Vec::new();
            for entry in rd.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if !show_hidden && name.starts_with('.') {
                    continue;
                }
                let meta = match entry.metadata() {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                let is_dir = meta.is_dir();
                let kind = if is_dir { "dir" } else { "file" };
                let size = if is_dir { 0 } else { meta.len() };
                let mtime = format_mtime(&meta);
                items.push((
                    is_dir,
                    name.to_lowercase(),
                    json!({
                        "name": name,
                        "kind": kind,
                        "size": size,
                        "modifiedAt": mtime,
                    }),
                ));
            }

            items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
            let total = items.len();
            let truncated = total > max_entries;
            let entries: Vec<Value> = items.into_iter().take(max_entries).map(|x| x.2).collect();

            Ok(json!({
                "path": rel_dir,
                "total": total,
                "truncated": truncated,
                "entries": entries,
            }))
        })
        .await
        {
            Ok(Ok(val)) => ToolResult::success(val),
            Ok(Err(e)) => ToolResult::err(e),
            Err(e) => ToolResult::err(format!("目录读取任务异常: {}", e)),
        }
    }
}

// ============================================================================
// local_read
// ============================================================================

pub struct LocalReadTool {
    pub sandbox: WorkspaceSandbox,
}

#[async_trait]
impl AgentTool for LocalReadTool {
    fn name(&self) -> &str {
        "local_read"
    }

    fn description(&self) -> &str {
        "Read the content of a text file inside the bound local workspace (with line numbers). Supports `start_line` / `end_line` for large files and blocks binary files."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Relative file path inside the workspace"
                },
                "start_line": {
                    "type": "integer",
                    "description": "Optional 1-based start line number"
                },
                "end_line": {
                    "type": "integer",
                    "description": "Optional 1-based inclusive end line number"
                }
            },
            "required": ["path"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let p = args.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
        format!("Read local file \"{}\"", p)
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let raw_path = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let start_line = args
            .get("start_line")
            .and_then(|v| v.as_u64())
            .map(|n| n.max(1) as usize);
        let end_line = args
            .get("end_line")
            .and_then(|v| v.as_u64())
            .map(|n| n.max(1) as usize);

        let sandbox = self.sandbox.clone();
        let raw_path_owned = raw_path.to_string();
        match tokio::task::spawn_blocking(move || {
            use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};

            let (rel_path, full_path) = sandbox.resolve_existing(&raw_path_owned, false)?;
            if full_path.is_dir() {
                return Err(format!("路径是目录而非文件: {}", rel_path));
            }

            let mut file = fs::File::open(&full_path)
                .map_err(|e| format!("读取文件失败 [{}]: {}", rel_path, e))?;
            let mut probe = [0u8; 8192];
            let probe_n = file
                .read(&mut probe)
                .map_err(|e| format!("读取文件失败 [{}]: {}", rel_path, e))?;
            if probe[..probe_n].contains(&0) {
                return Err(format!("检测到二进制文件，不支持文本读取: {}", rel_path));
            }
            file.seek(SeekFrom::Start(0))
                .map_err(|e| format!("重置文件游标失败 [{}]: {}", rel_path, e))?;

            let from = start_line.unwrap_or(1);
            let mut reader = BufReader::new(file);
            let mut raw_buf = Vec::new();
            let mut line_no = 0usize;
            let mut out_lines = Vec::new();
            let mut acc_bytes = 0usize;
            let mut truncated = false;
            let mut actual_end = from.saturating_sub(1);
            let mut stopped_early = false;

            loop {
                raw_buf.clear();
                let n = reader
                    .read_until(b'\n', &mut raw_buf)
                    .map_err(|e| format!("读取文件失败 [{}]: {}", rel_path, e))?;
                if n == 0 {
                    break;
                }
                line_no += 1;
                if let Some(to) = end_line {
                    if line_no > to {
                        stopped_early = true;
                        break;
                    }
                }
                if line_no < from {
                    continue;
                }
                while matches!(raw_buf.last(), Some(b'\n' | b'\r')) {
                    raw_buf.pop();
                }
                let line_str = String::from_utf8_lossy(&raw_buf);
                let formatted = format!("{}: {}", line_no, line_str);
                if acc_bytes + formatted.len() + 1 > MAX_READ_BYTES {
                    truncated = true;
                    stopped_early = true;
                    break;
                }
                acc_bytes += formatted.len() + 1;
                actual_end = line_no;
                out_lines.push(formatted);
            }

            const MAX_COUNT_LINES: usize = 200_000;
            let mut total_lines = line_no;
            let mut total_lines_exact = true;
            if stopped_early {
                let mut skip_buf = Vec::new();
                while total_lines < MAX_COUNT_LINES {
                    skip_buf.clear();
                    let n = reader
                        .read_until(b'\n', &mut skip_buf)
                        .map_err(|e| format!("读取文件失败 [{}]: {}", rel_path, e))?;
                    if n == 0 {
                        break;
                    }
                    total_lines += 1;
                }
                if total_lines >= MAX_COUNT_LINES {
                    total_lines_exact = false;
                }
            }

            let lines_returned = out_lines.len();
            Ok(json!({
                "path": rel_path,
                "totalLines": total_lines,
                "totalLinesExact": total_lines_exact,
                "linesReturned": lines_returned,
                "startLine": if total_lines == 0 || lines_returned == 0 { 0 } else { from.min(total_lines) },
                "endLine": actual_end,
                "truncated": truncated,
                "content": out_lines.join("\n"),
            }))
        })
        .await
        {
            Ok(Ok(val)) => ToolResult::success(val),
            Ok(Err(e)) => ToolResult::err(e),
            Err(e) => ToolResult::err(format!("文件读取任务异常: {}", e)),
        }
    }
}

// ============================================================================
// local_tree
// ============================================================================

pub struct LocalTreeTool {
    pub sandbox: WorkspaceSandbox,
}

#[async_trait]
impl AgentTool for LocalTreeTool {
    fn name(&self) -> &str {
        "local_tree"
    }

    fn description(&self) -> &str {
        "View the bound local workspace structure as a compact directory tree. Skips large build/dependency directories such as .git, node_modules, target, and dist by default."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Relative starting path inside the workspace, default \".\""
                },
                "max_depth": {
                    "type": "integer",
                    "description": "Maximum recursion depth (default 3, max 6)"
                },
                "max_entries": {
                    "type": "integer",
                    "description": "Maximum entries to display (default 300, max 500)"
                },
                "include_ignored": {
                    "type": "boolean",
                    "description": "Whether to include ignored directories (.git / node_modules / target / dist, etc.), default false"
                }
            }
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let p = args.get("path").and_then(|v| v.as_str()).unwrap_or(".").trim();
        format!("Viewed local tree \"{}\"", if p.is_empty() { "." } else { p })
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let raw_path = args.get("path").and_then(|v| v.as_str()).unwrap_or(".");
        let max_depth = args
            .get("max_depth")
            .and_then(|v| v.as_u64())
            .unwrap_or(3)
            .clamp(1, 6) as usize;
        let max_entries = args
            .get("max_entries")
            .and_then(|v| v.as_u64())
            .unwrap_or(300)
            .clamp(1, 500) as usize;
        let include_ignored = args
            .get("include_ignored")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        let sandbox = self.sandbox.clone();
        let raw_path_owned = raw_path.to_string();
        match tokio::task::spawn_blocking(move || {
            let (rel_root, full_root) = sandbox.resolve_existing(&raw_path_owned, true)?;
            if !full_root.is_dir() {
                return Err(format!("路径不是目录: {}", rel_root));
            }

            let mut lines = vec![format!("{}/", rel_root)];
            let mut shown = 0usize;
            let mut truncated = false;

            fn walk(
                dir: &Path,
                prefix: &str,
                depth: usize,
                max_depth: usize,
                max_entries: usize,
                include_ignored: bool,
                lines: &mut Vec<String>,
                shown: &mut usize,
                truncated: &mut bool,
            ) {
                if depth > max_depth || *truncated {
                    return;
                }
                let Ok(rd) = fs::read_dir(dir) else {
                    return;
                };
                let mut entries: Vec<(bool, String, PathBuf)> = Vec::new();
                for entry in rd.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    let Ok(ft) = entry.file_type() else {
                        continue;
                    };
                    if ft.is_symlink() {
                        continue;
                    }
                    let is_dir = ft.is_dir();
                    if is_dir && !include_ignored && IGNORED_TREE_DIRS.contains(&name.as_str()) {
                        continue;
                    }
                    entries.push((is_dir, name, entry.path()));
                }
                entries.sort_by(|a, b| {
                    b.0.cmp(&a.0)
                        .then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase()))
                });

                let len = entries.len();
                for (idx, (is_dir, name, path)) in entries.into_iter().enumerate() {
                    if *shown >= max_entries {
                        *truncated = true;
                        return;
                    }
                    let is_last = idx + 1 == len;
                    let branch = if is_last { "└── " } else { "├── " };
                    let suffix = if is_dir { "/" } else { "" };
                    lines.push(format!("{}{}{}{}", prefix, branch, name, suffix));
                    *shown += 1;

                    if is_dir && depth < max_depth {
                        let child_prefix =
                            format!("{}{}", prefix, if is_last { "    " } else { "│   " });
                        walk(
                            &path,
                            &child_prefix,
                            depth + 1,
                            max_depth,
                            max_entries,
                            include_ignored,
                            lines,
                            shown,
                            truncated,
                        );
                    }
                }
            }

            walk(
                &full_root,
                "",
                1,
                max_depth,
                max_entries,
                include_ignored,
                &mut lines,
                &mut shown,
                &mut truncated,
            );

            Ok(json!({
                "root": rel_root,
                "shownEntries": shown,
                "truncated": truncated,
                "tree": lines.join("\n"),
            }))
        })
        .await
        {
            Ok(Ok(val)) => ToolResult::success(val),
            Ok(Err(e)) => ToolResult::err(e),
            Err(e) => ToolResult::err(format!("目录树遍历异常: {}", e)),
        }
    }
}

// ============================================================================
// local_write
// ============================================================================

pub struct LocalWriteTool {
    pub sandbox: WorkspaceSandbox,
    pub runtime: Arc<AgentRuntime>,
}

#[async_trait]
impl AgentTool for LocalWriteTool {
    fn name(&self) -> &str {
        "local_write"
    }

    fn description(&self) -> &str {
        "Write text content to a relative file path inside the bound local workspace (creates parent directories automatically; requires user approval before execution). Supports `overwrite` (default), `append`, and `create_only`."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Relative file path inside the workspace"
                },
                "content": {
                    "type": "string",
                    "description": "Text content to write (max 2MB per call)"
                },
                "mode": {
                    "type": "string",
                    "enum": ["overwrite", "append", "create_only"],
                    "description": "Write mode: overwrite (create or replace, default), append, or create_only"
                },
                "reason": {
                    "type": "string",
                    "description": "Purpose of writing this file (shown on the user approval card)"
                }
            },
            "required": ["path", "content", "reason"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let p = args.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
        format!("Wrote local file \"{}\"", p)
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        if ctx.cancel.is_cancelled() {
            return ToolResult::err("任务已取消");
        }

        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let raw_path = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("");
        let mode = args
            .get("mode")
            .and_then(|v| v.as_str())
            .unwrap_or("overwrite")
            .trim()
            .to_ascii_lowercase();
        let reason = args
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("写入本地工作目录文件")
            .trim()
            .to_string();

        if content.len() > MAX_WRITE_BYTES {
            return ToolResult::err(format!(
                "单次写入内容超出 2MB 上限（当前 {} 字节）",
                content.len()
            ));
        }
        if !matches!(mode.as_str(), "overwrite" | "append" | "create_only") {
            return ToolResult::err(format!("不支持的写入模式: {}", mode));
        }

        let (rel_path, full_path, existed) = match self.sandbox.resolve_for_write(raw_path) {
            Ok(v) => v,
            Err(e) => return ToolResult::err(e),
        };

        if mode == "create_only" && existed {
            return ToolResult::err(format!(
                "文件已存在且写入模式为 create_only: {}",
                rel_path
            ));
        }

        if let Err(deny_err) = authorize_local_write(
            &self.runtime,
            self.sandbox.root_key(),
            &rel_path,
            &mode,
            existed,
            content,
            &reason,
            ctx,
        )
        .await
        {
            return ToolResult::err(deny_err);
        }

        let content_owned = content.to_string();
        let mode_owned = mode.clone();
        let full_path_owned = full_path.clone();
        if let Err(e) = match tokio::task::spawn_blocking(move || -> Result<(), String> {
            use std::io::Write;
            if mode_owned == "append" {
                let lock = acquire_append_lock(&full_path_owned);
                let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
                if existed || full_path_owned.exists() {
                    let mut f = fs::OpenOptions::new()
                        .append(true)
                        .open(&full_path_owned)
                        .map_err(|e| format!("打开原文件以追加失败: {}", e))?;
                    f.write_all(content_owned.as_bytes())
                        .map_err(|e| format!("追加写入失败: {}", e))?;
                    f.flush().map_err(|e| format!("刷新写入失败: {}", e))?;
                    Ok(())
                } else {
                    storage::write_file_atomic(&full_path_owned, content_owned.as_bytes())
                }
            } else {
                storage::write_file_atomic(&full_path_owned, content_owned.as_bytes())
            }
        })
        .await
        {
            Ok(res) => res,
            Err(e) => Err(format!("写入任务异常: {}", e)),
        } {
            return ToolResult::err(e);
        }

        ToolResult::success(json!({
            "path": rel_path,
            "mode": mode,
            "existed": existed,
            "bytesWritten": content.len(),
        }))
    }
}
