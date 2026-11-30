use super::WikiIndexDb;
use crate::wiki::{WikiBrokenLink, WikiInfo, WikiLintReport, WikiSearchHit, WikiTreeNode};
use chrono::Local;
use rusqlite::params;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

fn insert_nested_wiki_node(
    children: &mut Vec<WikiTreeNode>,
    parts: &[&str],
    prefix: &str,
    leaf: WikiTreeNode,
) {
    if parts.len() <= 1 {
        children.push(leaf);
        return;
    }
    let dir_name = parts[0];
    let dir_rel = format!("{}/{}", prefix, dir_name);
    let pos = children
        .iter()
        .position(|n| n.kind == "dir" && n.rel_path == dir_rel);
    let idx = match pos {
        Some(i) => i,
        None => {
            children.push(WikiTreeNode {
                id: dir_rel.clone(),
                name: dir_name.to_string(),
                rel_path: dir_rel.clone(),
                kind: "dir".to_string(),
                category: dir_name.to_string(),
                title: String::new(),
                children: Vec::new(),
            });
            children.len() - 1
        }
    };
    insert_nested_wiki_node(&mut children[idx].children, &parts[1..], &dir_rel, leaf);
}

fn ensure_std_wiki_dir(children: &mut Vec<WikiTreeNode>, dir_name: &str) {
    let dir_rel = format!("wiki/{}", dir_name);
    if !children.iter().any(|n| n.kind == "dir" && n.rel_path == dir_rel) {
        children.push(WikiTreeNode {
            id: dir_rel.clone(),
            name: dir_name.to_string(),
            rel_path: dir_rel,
            kind: "dir".to_string(),
            category: dir_name.to_string(),
            title: String::new(),
            children: Vec::new(),
        });
    }
}

fn sort_tree_children(nodes: &mut [WikiTreeNode]) {
    nodes.sort_by(|a, b| {
        let a_is_dir = a.kind == "dir";
        let b_is_dir = b.kind == "dir";
        b_is_dir
            .cmp(&a_is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    for n in nodes.iter_mut() {
        if !n.children.is_empty() {
            sort_tree_children(&mut n.children);
        }
    }
}

impl WikiIndexDb {
    pub fn get_info(&self, root: &Path, is_custom_dir: bool) -> Result<WikiInfo, String> {
        self.sync_vault(root, false)?;
        let vkey = Self::vault_key(root);
        let conn = self.lock_conn()?;
        let wiki_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM wiki_pages WHERE vault_root = ?1 AND rel_path LIKE 'wiki/%'",
                params![&vkey],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let raw_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM wiki_pages WHERE vault_root = ?1 AND rel_path LIKE 'raw/%'",
                params![&vkey],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let link_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM wiki_links WHERE vault_root = ?1 AND target_path != ''",
                params![&vkey],
                |r| r.get(0),
            )
            .unwrap_or(0);

        Ok(WikiInfo {
            vault_root: vkey,
            is_custom_dir,
            wiki_count: wiki_count.max(0) as usize,
            raw_count: raw_count.max(0) as usize,
            link_count: link_count.max(0) as usize,
            updated_at: Local::now().timestamp_millis(),
        })
    }

    pub fn list_tree(&self, root: &Path) -> Result<Vec<WikiTreeNode>, String> {
        self.sync_vault(root, false)?;
        let vkey = Self::vault_key(root);
        let conn = self.lock_conn()?;

        let mut stmt = conn
            .prepare(
                "SELECT rel_path, title, category FROM wiki_pages WHERE vault_root = ?1 ORDER BY rel_path ASC",
            )
            .map_err(|e| e.to_string())?;
        let mut entries: Vec<(String, String, String)> = stmt
            .query_map(params![&vkey], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();

        let rank = |p: &str| -> (u8, String) {
            match p {
                "index.md" => (0, p.to_string()),
                "log.md" => (1, p.to_string()),
                "SCHEMA.md" => (2, p.to_string()),
                _ if p.starts_with("wiki/") => (3, p.to_lowercase()),
                _ if p.starts_with("raw/") => (4, p.to_lowercase()),
                _ => (5, p.to_lowercase()),
            }
        };
        entries.sort_by(|a, b| rank(&a.0).cmp(&rank(&b.0)));

        let mut tree: Vec<WikiTreeNode> = Vec::new();
        let mut wiki_children: Vec<WikiTreeNode> = Vec::new();
        let mut raw_files: Vec<WikiTreeNode> = Vec::new();

        for (rel, title, category) in entries {
            let file_name = Path::new(&rel)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(&rel)
                .to_string();
            let node = WikiTreeNode {
                id: rel.clone(),
                name: file_name,
                rel_path: rel.clone(),
                kind: "file".to_string(),
                category,
                title,
                children: Vec::new(),
            };

            if rel == "index.md" || rel == "log.md" || rel == "SCHEMA.md" {
                tree.push(node);
            } else if let Some(rest) = rel.strip_prefix("wiki/") {
                let parts: Vec<&str> = rest.split('/').collect();
                insert_nested_wiki_node(&mut wiki_children, &parts, "wiki", node);
            } else if rel.starts_with("raw/") {
                raw_files.push(node);
            } else {
                tree.push(node);
            }
        }

        for std_dir in ["entities", "concepts", "runbooks", "summaries"] {
            ensure_std_wiki_dir(&mut wiki_children, std_dir);
        }
        sort_tree_children(&mut wiki_children);

        tree.push(WikiTreeNode {
            id: "wiki".to_string(),
            name: "wiki".to_string(),
            rel_path: "wiki".to_string(),
            kind: "dir".to_string(),
            category: "wiki".to_string(),
            title: "Wiki".to_string(),
            children: wiki_children,
        });

        tree.push(WikiTreeNode {
            id: "raw".to_string(),
            name: "raw".to_string(),
            rel_path: "raw".to_string(),
            kind: "dir".to_string(),
            category: "raw".to_string(),
            title: "Raw".to_string(),
            children: raw_files,
        });

        Ok(tree)
    }

    pub fn search(
        &self,
        root: &Path,
        query: &str,
        scope: &str,
        limit: usize,
    ) -> Result<Vec<WikiSearchHit>, String> {
        self.sync_vault(root, false)?;
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let vkey = Self::vault_key(root);
        let conn = self.lock_conn()?;
        let scope_prefix = match scope {
            "wiki" => Some("wiki/%"),
            "raw" => Some("raw/%"),
            _ => None,
        };
        let mut hits: Vec<WikiSearchHit> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();

        let fts_query = q
            .split_whitespace()
            .map(|tok| format!("\"{}\"*", tok.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(" ");
        if !fts_query.is_empty() {
            let sql = if scope_prefix.is_some() {
                r#"
                SELECT f.rel_path, p.title, p.category, p.tags_json,
                       snippet(wiki_fts, 4, '[', ']', '...', 18) AS snip
                FROM wiki_fts f
                JOIN wiki_pages p ON p.vault_root = f.vault_root AND p.rel_path = f.rel_path
                WHERE f.vault_root = ?1 AND f.rel_path LIKE ?2 AND wiki_fts MATCH ?3
                LIMIT ?4
                "#
            } else {
                r#"
                SELECT f.rel_path, p.title, p.category, p.tags_json,
                       snippet(wiki_fts, 4, '[', ']', '...', 18) AS snip
                FROM wiki_fts f
                JOIN wiki_pages p ON p.vault_root = f.vault_root AND p.rel_path = f.rel_path
                WHERE f.vault_root = ?1 AND wiki_fts MATCH ?2
                LIMIT ?3
                "#
            };
            if let Ok(mut stmt) = conn.prepare(sql) {
                let mapper = |r: &rusqlite::Row<'_>| -> rusqlite::Result<WikiSearchHit> {
                    let tags_json: String = r.get(3)?;
                    Ok(WikiSearchHit {
                        rel_path: r.get(0)?,
                        title: r.get(1)?,
                        category: r.get(2)?,
                        tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                        snippet: r.get(4)?,
                    })
                };
                let rows = if let Some(sp) = scope_prefix {
                    stmt.query_map(params![&vkey, sp, &fts_query, limit as i64], mapper)
                } else {
                    stmt.query_map(params![&vkey, &fts_query, limit as i64], mapper)
                };
                if let Ok(iter) = rows {
                    for hit in iter.flatten() {
                        if seen.insert(hit.rel_path.clone()) {
                            hits.push(hit);
                        }
                    }
                }
            }
        }

        if hits.len() < limit {
            let like_pat = format!("%{}%", q.to_lowercase());
            let remaining = (limit - hits.len()) as i64;
            let sql = r#"
                SELECT p.rel_path, p.title, p.category, p.tags_json, p.summary
                FROM wiki_pages p
                LEFT JOIN wiki_fts f ON f.vault_root = p.vault_root AND f.rel_path = p.rel_path
                WHERE p.vault_root = ?1
                  AND (?2 = '' OR p.rel_path LIKE ?2)
                  AND (
                      lower(p.title) LIKE ?3
                      OR lower(p.tags_json) LIKE ?3
                      OR lower(p.rel_path) LIKE ?3
                      OR lower(COALESCE(f.body, '')) LIKE ?3
                  )
                ORDER BY p.mtime_ms DESC
                LIMIT ?4
            "#;
            let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(
                    params![&vkey, scope_prefix.unwrap_or(""), &like_pat, remaining + 10],
                    |r| {
                        let tags_json: String = r.get(3)?;
                        Ok(WikiSearchHit {
                            rel_path: r.get(0)?,
                            title: r.get(1)?,
                            category: r.get(2)?,
                            tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                            snippet: r.get(4)?,
                        })
                    },
                )
                .map_err(|e| e.to_string())?;
            for hit in rows.flatten() {
                if seen.insert(hit.rel_path.clone()) {
                    hits.push(hit);
                    if hits.len() >= limit {
                        break;
                    }
                }
            }
        }

        Ok(hits)
    }

    pub fn lint_vault(&self, root: &Path) -> Result<WikiLintReport, String> {
        self.sync_vault(root, false)?;
        let vkey = Self::vault_key(root);
        let conn = self.lock_conn()?;

        let index_content = fs::read_to_string(root.join("index.md")).unwrap_or_default();

        let mut wiki_pages: Vec<(String, Vec<String>)> = Vec::new();
        let mut raw_pages: Vec<String> = Vec::new();

        {
            let mut stmt = conn
                .prepare("SELECT rel_path, sources_json FROM wiki_pages WHERE vault_root = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![&vkey], |r| {
                    let s: String = r.get(1)?;
                    Ok((
                        r.get::<_, String>(0)?,
                        serde_json::from_str::<Vec<String>>(&s).unwrap_or_default(),
                    ))
                })
                .map_err(|e| e.to_string())?;
            for (rel, sources) in rows.flatten() {
                if rel.starts_with("wiki/") {
                    wiki_pages.push((rel, sources));
                } else if rel.starts_with("raw/") {
                    raw_pages.push(rel);
                }
            }
        }

        let mut broken_links = Vec::new();
        let mut inbound_counts: HashMap<String, usize> = HashMap::new();
        let mut linked_targets: HashSet<String> = HashSet::new();
        let mut index_linked_targets: HashSet<String> = HashSet::new();
        let mut stale_index_links = Vec::new();

        {
            let mut stmt = conn
                .prepare("SELECT source_path, target_raw, target_path FROM wiki_links WHERE vault_root = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![&vkey], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for (src, raw, tgt) in rows.flatten() {
                if tgt.is_empty() {
                    if src == "index.md" {
                        stale_index_links.push(raw.clone());
                    } else if src != "SCHEMA.md" && src != "log.md" {
                        broken_links.push(WikiBrokenLink {
                            source_path: src,
                            target_raw: raw,
                        });
                    }
                } else {
                    if src == "index.md" {
                        index_linked_targets.insert(tgt.clone());
                    }
                    linked_targets.insert(tgt.clone());
                    if src != tgt && src != "index.md" && src != "SCHEMA.md" && src != "log.md" {
                        *inbound_counts.entry(tgt).or_insert(0) += 1;
                    }
                }
            }
        }

        let mut orphan_pages = Vec::new();
        let mut unindexed_pages = Vec::new();
        let mut referenced_raws: HashSet<String> = HashSet::new();

        for (rel, sources) in &wiki_pages {
            if inbound_counts.get(rel).copied().unwrap_or(0) == 0 {
                orphan_pages.push(rel.clone());
            }
            let stem = Path::new(rel)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("");
            let in_index = index_linked_targets.contains(rel)
                || index_content.contains(rel)
                || (!stem.is_empty() && index_content.contains(stem));
            if !in_index {
                unindexed_pages.push(rel.clone());
            }
            for s in sources {
                referenced_raws.insert(s.trim().replace('\\', "/"));
            }
        }

        let uncompiled_raws: Vec<String> = raw_pages
            .into_iter()
            .filter(|r| !referenced_raws.contains(r) && !linked_targets.contains(r))
            .collect();

        Ok(WikiLintReport {
            broken_links,
            orphan_pages,
            unindexed_pages,
            stale_index_links,
            uncompiled_raws,
        })
    }

    pub fn read_index_summary(&self, root: &Path, max_bytes: usize) -> String {
        let idx = root.join("index.md");
        let Ok(raw) = fs::read_to_string(&idx) else {
            return String::new();
        };
        if raw.len() <= max_bytes {
            return raw;
        }
        let mut out = String::new();
        for ch in raw.chars() {
            if out.len() + ch.len_utf8() > max_bytes {
                break;
            }
            out.push(ch);
        }
        out.push_str("\n\n...(目录已按 3KB 截断，请调用 `wiki_index` 或 `wiki_search` 查阅完整内容)");
        out
    }
}
