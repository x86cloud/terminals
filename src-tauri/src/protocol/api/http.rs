use super::{ApiRequest, ApiResponse};
use crate::AppState;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use std::time::{Duration, Instant};
use tauri::State;

#[tauri::command]
pub async fn api_request(
    state: State<'_, AppState>,
    req: ApiRequest,
) -> Result<ApiResponse, String> {
    let mut resp = ApiResponse::default();
    let raw_url = req.url.trim();
    if raw_url.is_empty() {
        resp.error = "请求地址不能为空".to_string();
        return Ok(resp);
    }

    let mut parsed_url = match url::Url::parse(raw_url) {
        Ok(u) => u,
        Err(e) => {
            resp.error = format!("无效的请求地址: {}", e);
            return Ok(resp);
        }
    };

    if parsed_url.scheme().is_empty() || parsed_url.host_str().is_none() {
        resp.error = "请求地址需要包含协议和主机，如 https://example.com/api".to_string();
        return Ok(resp);
    }

    {
        let mut query_pairs = parsed_url.query_pairs_mut();
        for p in &req.params {
            if p.enabled && !p.name.trim().is_empty() {
                query_pairs.append_pair(p.name.trim(), &p.value);
            }
        }
        if let Some(auth) = &req.auth {
            if auth.auth_type == "apikey"
                && auth.add_to.eq_ignore_ascii_case("query")
                && !auth.key.trim().is_empty()
            {
                query_pairs.append_pair(auth.key.trim(), &auth.value);
            }
        }
    }

    let method_str = if req.method.trim().is_empty() {
        "GET".to_string()
    } else {
        req.method.trim().to_uppercase()
    };

    let method = match reqwest::Method::from_bytes(method_str.as_bytes()) {
        Ok(m) => m,
        Err(e) => {
            resp.error = format!("构造请求方法失败: {}", e);
            return Ok(resp);
        }
    };

    let timeout_ms = if req.timeout_ms <= 0 {
        30_000
    } else {
        req.timeout_ms as u64
    };

    let client = match state
        .mqtt_api
        .get_http_client(req.insecure_tls, req.follow_redirects)
    {
        Ok(c) => c,
        Err(e) => {
            resp.error = e;
            return Ok(resp);
        }
    };

    let mut builder = client
        .request(method, parsed_url)
        .timeout(Duration::from_millis(timeout_ms));

    let mut has_content_type = false;
    for h in &req.headers {
        let name = h.name.trim();
        if !h.enabled || name.is_empty() || name.eq_ignore_ascii_case("host") {
            continue;
        }
        if name.eq_ignore_ascii_case("content-type") {
            has_content_type = true;
        }
        builder = builder.header(name, &h.value);
    }

    if let Some(auth) = &req.auth {
        match auth.auth_type.as_str() {
            "basic" => {
                builder = builder.basic_auth(&auth.username, Some(&auth.password));
            }
            "bearer" => {
                let token = auth.token.trim();
                if !token.is_empty() {
                    builder = builder.bearer_auth(token);
                }
            }
            "apikey" => {
                if !auth.add_to.eq_ignore_ascii_case("query") && !auth.key.trim().is_empty() {
                    builder = builder.header(auth.key.trim(), &auth.value);
                }
            }
            _ => {}
        }
    }

    if method_str != "GET" && method_str != "HEAD" {
        let body_type = req.body_type.trim().to_lowercase();
        match body_type.as_str() {
            "none" => {}
            "binary" => {
                if !req.body.trim().is_empty() {
                    match BASE64.decode(req.body.trim()) {
                        Ok(bytes) => {
                            builder = builder.body(bytes);
                        }
                        Err(e) => {
                            resp.error = format!("Binary Base64 解码失败: {}", e);
                            return Ok(resp);
                        }
                    }
                }
            }
            _ => {
                if !req.body.is_empty() {
                    if !has_content_type {
                        if body_type == "json" {
                            builder = builder.header("Content-Type", "application/json");
                        } else if body_type == "form" {
                            builder =
                                builder.header("Content-Type", "application/x-www-form-urlencoded");
                        }
                    }
                    builder = builder.body(req.body.clone());
                }
            }
        }
    }

    let start = Instant::now();
    let mut http_resp = match builder.send().await {
        Ok(r) => r,
        Err(e) => {
            resp.duration_ms = start.elapsed().as_millis() as i64;
            resp.error = format!("请求失败: {}", e);
            return Ok(resp);
        }
    };
    resp.duration_ms = start.elapsed().as_millis() as i64;

    let status = http_resp.status();
    resp.status_code = status.as_u16() as i32;
    resp.status = format!(
        "{} {}",
        status.as_u16(),
        status.canonical_reason().unwrap_or("")
    )
    .trim()
    .to_string();
    resp.proto = format!("{:?}", http_resp.version());

    for (k, v) in http_resp.headers().iter() {
        if let Ok(val_str) = v.to_str() {
            if k.as_str().eq_ignore_ascii_case("content-type") {
                resp.content_type = val_str.to_string();
            }
            resp.headers.insert(k.to_string(), val_str.to_string());
        }
    }

    const MAX_BODY: usize = 16 << 20;
    let mut buf = Vec::new();
    let mut truncated = false;
    let mut stream_err: Option<String> = None;
    loop {
        match http_resp.chunk().await {
            Ok(Some(chunk)) => {
                let remaining = MAX_BODY.saturating_sub(buf.len());
                if chunk.len() > remaining {
                    buf.extend_from_slice(&chunk[..remaining]);
                    truncated = true;
                    break;
                }
                buf.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(e) => {
                stream_err = Some(format!("读取响应失败: {}", e));
                break;
            }
        }
    }

    if let Some(err) = stream_err {
        resp.error = err;
    } else {
        resp.size = buf.len() as i64;
        match std::str::from_utf8(&buf) {
            Ok(text) => {
                resp.body = if truncated {
                    format!("{}\n\n[响应体过大，已截断至 16MB]", text)
                } else {
                    text.to_string()
                };
                resp.is_base64 = false;
            }
            Err(e) if truncated && e.error_len().is_none() && e.valid_up_to() > 0 => {
                let text = std::str::from_utf8(&buf[..e.valid_up_to()]).unwrap_or("");
                resp.body = format!("{}\n\n[响应体过大，已截断至 16MB]", text);
                resp.is_base64 = false;
            }
            Err(_) => {
                resp.body = BASE64.encode(&buf);
                resp.is_base64 = true;
            }
        }
    }

    Ok(resp)
}
