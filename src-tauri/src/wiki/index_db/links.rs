use super::{CachedPageMeta, WikiIndexDb};
use crate::wiki::{WikiGraphData, WikiGraphEdge, WikiGraphNode, WikiLinkRef};
use rusqlite::params;
use std::collections::{HashMap, HashSet};
use std::path::Path;

struct LinkLookupMaps {
    exact: HashMap<String, String>,
    stem: HashMap<String, String>,
    title: HashMap<String, String>,
}

impl LinkLookupMaps {
    fn from_pages(pages: &[CachedPageMeta]) -> Self {
        let mut exact = HashMap::with_capacity(pages.len());
        let mut stem = HashMap::with_capacity(pages.len());
        let mut title = HashMap::with_capacity(pages.len());
        for p in pages {
            exact
                .entry(p.rel_path.to_lowercase())
                .or_insert_with(|| p.rel_path.clone());
            if let Some(s) = Path::new(&p.rel_path)
                .file_stem()
                .and_then(|s| s.to_str())
            {
                stem.entry(s.to_lowercase())
                    .or_insert_with(|| p.rel_path.clone());
            }
            if !p.title.is_empty() {
                title
                    .entry(p.title.to_lowercase())
                    .or_insert_with(|| p.rel_path.clone());
            }
        }
        Self { exact, stem, title }
    }

    fn resolve(&self, raw_target: &str) -> String {
        let clean = raw_target
            .trim()
            .replace('\\', "/")
            .trim_start_matches("./")
            .to_string();
        if clean.is_empty() {
            return String::new();
        }
        let lower = clean.to_lowercase();
        let lower_md = if lower.ends_with(".md") {
            lower.clone()
        } else {
            format!("{}.md", lower)
        };

        if let Some(p) = self.exact.get(&lower).or_else(|| self.exact.get(&lower_md)) {
            return p.clone();
        }
        let wiki_prefixed = format!("wiki/{}", lower_md);
        if let Some(p) = self.exact.get(&wiki_prefixed) {
            return p.clone();
        }
        if let Some(p) = self.stem.get(&lower).or_else(|| self.title.get(&lower)) {
            return p.clone();
        }
        String::new()
    }
}

impl WikiIndexDb {
    pub(super) fn resolve_links_in_tx(
        tx: &rusqlite::Transaction<'_>,
        vkey: &str,
    ) -> Result<(), String> {
        let mut pages = Vec::new();
        {
            let mut stmt = tx
                .prepare("SELECT rel_path, title FROM wiki_pages WHERE vault_root = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![vkey], |r| {
                    Ok(CachedPageMeta {
                        rel_path: r.get(0)?,
                        title: r.get(1)?,
                    })
                })
                .map_err(|e| e.to_string())?;
            for r in rows.flatten() {
                pages.push(r);
            }
        }

        let maps = LinkLookupMaps::from_pages(&pages);

        let mut link_rows: Vec<(i64, String)> = Vec::new();
        {
            let mut stmt = tx
                .prepare("SELECT rowid, target_raw FROM wiki_links WHERE vault_root = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![vkey], |r| {
                    Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(|e| e.to_string())?;
            for r in rows.flatten() {
                link_rows.push(r);
            }
        }

        let mut update_stmt = tx
            .prepare_cached("UPDATE wiki_links SET target_path = ?1 WHERE rowid = ?2")
            .map_err(|e| e.to_string())?;
        for (rowid, raw) in link_rows {
            let resolved = maps.resolve(&raw);
            update_stmt
                .execute(params![resolved, rowid])
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn get_links_for_page(
        &self,
        root: &Path,
        rel_path: &str,
    ) -> Result<(Vec<WikiLinkRef>, Vec<WikiLinkRef>), String> {
        let vkey = Self::vault_key(root);
        let conn = self.lock_conn()?;

        let mut out_stmt = conn
            .prepare(
                r#"
                SELECT l.target_raw, l.target_path, COALESCE(p.title, '')
                FROM wiki_links l
                LEFT JOIN wiki_pages p
                    ON p.vault_root = l.vault_root AND p.rel_path = l.target_path
                WHERE l.vault_root = ?1 AND l.source_path = ?2
                "#,
            )
            .map_err(|e| e.to_string())?;
        let outbound: Vec<WikiLinkRef> = out_stmt
            .query_map(params![&vkey, rel_path], |r| {
                let raw: String = r.get(0)?;
                let target_path: String = r.get(1)?;
                let title: String = r.get(2)?;
                Ok(WikiLinkRef {
                    broken: target_path.is_empty(),
                    rel_path: target_path,
                    title: if title.is_empty() { raw.clone() } else { title },
                    raw,
                })
            })
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();

        let mut back_stmt = conn
            .prepare(
                r#"
                SELECT DISTINCT l.source_path, COALESCE(p.title, l.source_path), l.target_raw
                FROM wiki_links l
                LEFT JOIN wiki_pages p
                    ON p.vault_root = l.vault_root AND p.rel_path = l.source_path
                WHERE l.vault_root = ?1 AND l.target_path = ?2 AND l.source_path != ?2
                ORDER BY l.source_path ASC
                "#,
            )
            .map_err(|e| e.to_string())?;
        let backlinks: Vec<WikiLinkRef> = back_stmt
            .query_map(params![&vkey, rel_path], |r| {
                Ok(WikiLinkRef {
                    rel_path: r.get(0)?,
                    title: r.get(1)?,
                    raw: r.get(2)?,
                    broken: false,
                })
            })
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();

        Ok((outbound, backlinks))
    }

    pub fn get_graph(&self, root: &Path) -> Result<WikiGraphData, String> {
        self.sync_vault(root, false)?;
        let vkey = Self::vault_key(root);
        let conn = self.lock_conn()?;

        let mut pages: HashMap<String, (String, String, Vec<String>)> = HashMap::new();
        {
            let mut stmt = conn
                .prepare("SELECT rel_path, title, category, sources_json FROM wiki_pages WHERE vault_root = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![&vkey], |r| {
                    let sources_json: String = r.get(3)?;
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        serde_json::from_str::<Vec<String>>(&sources_json).unwrap_or_default(),
                    ))
                })
                .map_err(|e| e.to_string())?;
            for (rel, title, cat, sources) in rows.flatten() {
                pages.insert(rel, (title, cat, sources));
            }
        }

        let mut edges: Vec<WikiGraphEdge> = Vec::new();
        let mut degree_map: HashMap<String, usize> = HashMap::new();
        let mut edge_seen: HashSet<(String, String)> = HashSet::new();
        let mut missing_nodes: HashMap<String, String> = HashMap::new();

        {
            let mut stmt = conn
                .prepare(
                    "SELECT source_path, target_raw, target_path FROM wiki_links WHERE vault_root = ?1",
                )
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
                if src == "SCHEMA.md" || src == "log.md" {
                    continue;
                }
                let broken = tgt.is_empty();
                let target_id = if broken {
                    let mid = format!("missing::{}", raw);
                    missing_nodes.entry(mid.clone()).or_insert_with(|| raw.clone());
                    mid
                } else {
                    tgt.clone()
                };
                if src == target_id || !edge_seen.insert((src.clone(), target_id.clone())) {
                    continue;
                }
                *degree_map.entry(src.clone()).or_insert(0) += 1;
                *degree_map.entry(target_id.clone()).or_insert(0) += 1;
                edges.push(WikiGraphEdge {
                    source: src,
                    target: target_id,
                    raw,
                    broken,
                });
            }
        }

        for (rel, (_, _, sources)) in &pages {
            for src_ref in sources {
                let clean = src_ref.trim().replace('\\', "/");
                if pages.contains_key(&clean) && edge_seen.insert((rel.clone(), clean.clone())) {
                    *degree_map.entry(rel.clone()).or_insert(0) += 1;
                    *degree_map.entry(clean.clone()).or_insert(0) += 1;
                    edges.push(WikiGraphEdge {
                        source: rel.clone(),
                        target: clean.clone(),
                        raw: clean,
                        broken: false,
                    });
                }
            }
        }

        let mut nodes: Vec<WikiGraphNode> = Vec::new();
        for (rel, (title, cat, _)) in &pages {
            if rel == "SCHEMA.md" || rel == "log.md" {
                continue;
            }
            if rel.starts_with("raw/") && degree_map.get(rel).copied().unwrap_or(0) == 0 {
                continue;
            }
            nodes.push(WikiGraphNode {
                id: rel.clone(),
                title: title.clone(),
                category: cat.clone(),
                degree: degree_map.get(rel).copied().unwrap_or(0),
            });
        }
        for (mid, raw_title) in missing_nodes {
            nodes.push(WikiGraphNode {
                id: mid.clone(),
                title: raw_title,
                category: "missing".to_string(),
                degree: degree_map.get(&mid).copied().unwrap_or(0),
            });
        }
        nodes.sort_by(|a, b| a.id.cmp(&b.id));

        Ok(WikiGraphData { nodes, edges })
    }
}
