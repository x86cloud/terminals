use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use async_trait::async_trait;
use futures_util::StreamExt;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::OnceLock;
use std::time::Duration;
use url::Url;

const MAX_FETCH_BYTES: usize = 1024 * 1024;
const MAX_REDIRECTS: usize = 5;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebSearchItem {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

fn search_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .pool_idle_timeout(Duration::from_secs(90))
                .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
                .build()
                .map_err(|e| format!("创建 HTTP 客户端失败: {}", e))
        })
        .as_ref()
        .map_err(|e| e.clone())
}

fn build_pinned_fetch_client(host: &str, addrs: &[SocketAddr]) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36");
    let host_clean = host.trim_matches(['[', ']']);
    if host_clean.parse::<IpAddr>().is_err() && !addrs.is_empty() {
        builder = builder.resolve_to_addrs(host_clean, addrs);
    }
    builder
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {}", e))
}

fn re_tags() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]+>").expect("valid tag regex"))
}

fn re_ws() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s+").expect("valid ws regex"))
}

fn re_ddg_block() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?s)<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>.*?(?:<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</div>)?"#,
        )
        .expect("valid ddg regex")
    })
}

fn re_bing_item() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?s)<li[^>]*class="[^"]*b_algo[^"]*"[^>]*>.*?<h2[^>]*>.*?<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>.*?</h2>.*?(?:<p[^>]*>(.*?)</p>)?.*?</li>"#,
        )
        .expect("valid bing regex")
    })
}

fn re_title() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").expect("valid title regex"))
}

fn re_noise_tags() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?is)<(script|style|noscript|svg|nav|footer)[^>]*>.*?</(?:script|style|noscript|svg|nav|footer)>",
        )
        .expect("valid noise tag regex")
    })
}

fn decode_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
}

fn strip_html_tags(input: &str) -> String {
    let without_tags = re_tags().replace_all(input, " ");
    let decoded = decode_html_entities(&without_tags);
    re_ws().replace_all(decoded.trim(), " ").to_string()
}

fn clean_ddg_url(raw_href: &str) -> String {
    let href = decode_html_entities(raw_href.trim());
    let full = if href.starts_with("//") {
        format!("https:{}", href)
    } else if href.starts_with('/') {
        format!("https://duckduckgo.com{}", href)
    } else {
        href
    };
    if let Ok(parsed) = Url::parse(&full) {
        if parsed.host_str().unwrap_or("").contains("duckduckgo.com") {
            for (k, v) in parsed.query_pairs() {
                if k == "uddg" && !v.is_empty() {
                    return v.to_string();
                }
            }
        }
    }
    full
}

fn is_forbidden_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    let is_cgnat = octets[0] == 100 && (octets[1] & 0b1100_0000) == 64;
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || is_cgnat
}

fn is_forbidden_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_forbidden_ipv4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_forbidden_ipv4(v4);
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_unique_local()
                || v6.is_unicast_link_local()
                || v6.is_multicast()
        }
    }
}

async fn validate_public_url(url: &Url) -> Result<Vec<SocketAddr>, String> {
    let scheme = url.scheme().to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err("仅支持抓取 http:// 或 https:// 协议的网页".to_string());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "URL 缺少合法的主机名".to_string())?;
    let host_lower = host.trim_end_matches('.').to_ascii_lowercase();
    if host_lower == "localhost" || host_lower.ends_with(".localhost") {
        return Err("安全拦截：禁止访问本地或内网地址".to_string());
    }
    let port = url
        .port_or_known_default()
        .unwrap_or(if scheme == "https" { 443 } else { 80 });
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        if is_forbidden_ip(ip) {
            return Err("安全拦截：禁止访问回环、链路本地或内网 IP 地址".to_string());
        }
        return Ok(vec![SocketAddr::new(ip, port)]);
    }
    let addrs = tokio::net::lookup_host((host, port))
        .await
        .map_err(|e| format!("DNS 解析失败: {}", e))?;
    let mut validated = Vec::new();
    for addr in addrs {
        if is_forbidden_ip(addr.ip()) {
            return Err("安全拦截：目标域名解析到内网或保留 IP 地址".to_string());
        }
        validated.push(addr);
    }
    if validated.is_empty() {
        return Err("DNS 解析未返回任何可用地址".to_string());
    }
    Ok(validated)
}

async fn search_duckduckgo_html(
    client: &reqwest::Client,
    query: &str,
    max_results: usize,
) -> Result<Vec<WebSearchItem>, String> {
    let resp = client
        .get("https://html.duckduckgo.com/html/")
        .query(&[("q", query)])
        .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
        .send()
        .await
        .map_err(|e| format!("DuckDuckGo 搜索请求失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("DuckDuckGo 返回状态: {}", resp.status()));
    }
    let html = resp
        .text()
        .await
        .map_err(|e| format!("读取 DuckDuckGo 响应失败: {}", e))?;

    let mut items = Vec::new();
    for cap in re_ddg_block().captures_iter(&html) {
        let raw_href = cap.get(1).map(|m| m.as_str()).unwrap_or("");
        let title_raw = cap.get(2).map(|m| m.as_str()).unwrap_or("");
        let snip_raw = cap
            .get(3)
            .or_else(|| cap.get(4))
            .map(|m| m.as_str())
            .unwrap_or("");

        let url = clean_ddg_url(raw_href);
        let title = strip_html_tags(title_raw);
        let snippet = strip_html_tags(snip_raw);
        if !title.is_empty() && (url.starts_with("http://") || url.starts_with("https://")) {
            items.push(WebSearchItem {
                title,
                url,
                snippet,
            });
            if items.len() >= max_results {
                break;
            }
        }
    }
    Ok(items)
}

async fn search_bing_html(
    client: &reqwest::Client,
    query: &str,
    max_results: usize,
) -> Result<Vec<WebSearchItem>, String> {
    let resp = client
        .get("https://www.bing.com/search")
        .query(&[("q", query), ("setlang", "zh-CN")])
        .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
        .send()
        .await
        .map_err(|e| format!("Bing 搜索请求失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Bing 返回状态: {}", resp.status()));
    }
    let html = resp
        .text()
        .await
        .map_err(|e| format!("读取 Bing 响应失败: {}", e))?;

    let mut items = Vec::new();
    for cap in re_bing_item().captures_iter(&html) {
        let url = decode_html_entities(cap.get(1).map(|m| m.as_str()).unwrap_or("").trim());
        let title = strip_html_tags(cap.get(2).map(|m| m.as_str()).unwrap_or(""));
        let snippet = strip_html_tags(cap.get(3).map(|m| m.as_str()).unwrap_or(""));
        if !title.is_empty() && (url.starts_with("http://") || url.starts_with("https://")) {
            items.push(WebSearchItem {
                title,
                url,
                snippet,
            });
            if items.len() >= max_results {
                break;
            }
        }
    }
    Ok(items)
}

#[derive(Default)]
pub struct WebSearchTool;

impl WebSearchTool {
    pub fn new() -> Self {
        Self
    }
}

#[async_trait]
impl AgentTool for WebSearchTool {
    fn name(&self) -> &str {
        "web_search"
    }

    fn description(&self) -> &str {
        "Search the internet for real-time web pages and return titles, URLs, and snippets. Pair with `web_fetch` when you need to read the full page content."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Search keywords or query string"
                },
                "max_results": {
                    "type": "integer",
                    "description": "Maximum number of results to return (default 6, max 10)"
                }
            },
            "required": ["query"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let q = args
            .get("query")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if q.is_empty() {
            "Searched the web".to_string()
        } else {
            format!("Searched the web for \"{}\"", q)
        }
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let query = args
            .get("query")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if query.is_empty() {
            return ToolResult::err("搜索关键词 query 不能为空");
        }
        let max_results = args
            .get("max_results")
            .and_then(|v| v.as_u64())
            .unwrap_or(6)
            .clamp(1, 10) as usize;

        let client = match search_http_client() {
            Ok(c) => c,
            Err(e) => return ToolResult::err(e),
        };

        if let Ok(items) = search_duckduckgo_html(client, &query, max_results).await {
            if !items.is_empty() {
                return ToolResult::success(json!({
                    "provider": "duckduckgo",
                    "results": items,
                }));
            }
        }
        match search_bing_html(client, &query, max_results).await {
            Ok(items) => ToolResult::success(json!({
                "provider": "bing",
                "results": items,
            })),
            Err(e) => ToolResult::err(format!("联网搜索失败: {}", e)),
        }
    }
}

/// Fetched and stripped web page content shared by WebFetchTool and Wiki URL ingest.
pub struct FetchedWebPage {
    pub url: String,
    pub title: String,
    pub content: String,
}

/// Fetches an HTTP/HTTPS web page with SSRF protection (pinned DNS per hop) and streaming 1MB cap.
pub async fn fetch_url_text(raw_url: &str, max_chars: usize) -> Result<FetchedWebPage, String> {
    let trimmed = raw_url.trim().to_string();
    let mut current_url =
        Url::parse(&trimmed).map_err(|e| format!("URL 格式无效: {}", e))?;

    let mut resp = None;
    for _ in 0..=MAX_REDIRECTS {
        let validated_addrs = validate_public_url(&current_url).await?;
        let host = current_url
            .host_str()
            .ok_or_else(|| "URL 缺少合法的主机名".to_string())?;
        let client = build_pinned_fetch_client(host, &validated_addrs)?;
        let r = client
            .get(current_url.clone())
            .header(
                "Accept",
                "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
            )
            .send()
            .await
            .map_err(|e| format!("请求网页失败: {}", e))?;

        if r.status().is_redirection() {
            let loc = r
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "重定向响应缺少 Location 头".to_string())?;
            current_url = current_url
                .join(loc)
                .map_err(|e| format!("重定向 URL 无效: {}", e))?;
            continue;
        }
        resp = Some(r);
        break;
    }

    let resp = resp.ok_or_else(|| "网页重定向次数过多".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("网页返回异常状态: {}", resp.status()));
    }

    let mut buf: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("读取网页内容失败: {}", e))?;
        let remaining = MAX_FETCH_BYTES.saturating_sub(buf.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        buf.extend_from_slice(&chunk[..take]);
        if buf.len() >= MAX_FETCH_BYTES {
            break;
        }
    }
    let raw_html = String::from_utf8_lossy(&buf).to_string();

    let title = re_title()
        .captures(&raw_html)
        .and_then(|c| c.get(1))
        .map(|m| strip_html_tags(m.as_str()))
        .unwrap_or_default();

    let cleaned_html = re_noise_tags().replace_all(&raw_html, " ");
    let mut text = strip_html_tags(&cleaned_html);

    if max_chars > 0 && text.chars().count() > max_chars {
        let prefix: String = text.chars().take(max_chars).collect();
        text = format!("{}...(正文已截断)", prefix);
    }

    Ok(FetchedWebPage {
        url: current_url.to_string(),
        title,
        content: text,
    })
}

pub struct WebFetchTool;

#[async_trait]
impl AgentTool for WebFetchTool {
    fn name(&self) -> &str {
        "web_fetch"
    }

    fn description(&self) -> &str {
        "Fetch and extract plain-text body content from an HTTP/HTTPS web page, suitable for reading search results or technical documentation."
    }

    fn parameters_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "url": {
                    "type": "string",
                    "description": "Full URL of the web page to fetch (http:// or https:// only)"
                }
            },
            "required": ["url"]
        })
    }

    fn format_title(&self, arguments: &str) -> String {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let url = args.get("url").and_then(|v| v.as_str()).unwrap_or("").trim();
        if url.is_empty() {
            "Read URL".to_string()
        } else {
            format!("Read {}", url)
        }
    }

    async fn execute(&self, _ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Value = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
        let raw_url = args
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        match fetch_url_text(raw_url, 12000).await {
            Ok(page) => ToolResult::success(json!({
                "url": page.url,
                "title": page.title,
                "content": page.content,
            })),
            Err(e) => ToolResult::err(e),
        }
    }
}
