use crate::agent::types::RunCancel;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::OnceLock;
use std::time::Duration;

static LLM_HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

fn shared_llm_client() -> Result<&'static reqwest::Client, String> {
    if let Some(c) = LLM_HTTP_CLIENT.get() {
        return Ok(c);
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .pool_idle_timeout(Duration::from_secs(90))
        .tcp_keepalive(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {}", e))?;
    Ok(LLM_HTTP_CLIENT.get_or_init(|| client))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelProfile {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub temperature: f64,
    pub context_tokens: i32,
    pub enable_multimodal: bool,
    pub enable_thinking: bool,
    pub reasoning_effort: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ToolCallItem {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub args: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolDefinition {
    #[serde(rename = "type")]
    pub tool_type: String,
    pub function: FunctionDefinition,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FunctionDefinition {
    pub name: String,
    pub description: String,
    pub parameters: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    #[serde(default)]
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_content: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_calls: Vec<ToolCallItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<String>,
}

impl ChatMessage {
    pub fn system(content: impl Into<String>) -> Self {
        Self {
            role: "system".to_string(),
            content: content.into(),
            reasoning_content: None,
            tool_calls: Vec::new(),
            tool_call_id: None,
            name: None,
            images: Vec::new(),
        }
    }

    pub fn user(content: impl Into<String>) -> Self {
        Self {
            role: "user".to_string(),
            content: content.into(),
            reasoning_content: None,
            tool_calls: Vec::new(),
            tool_call_id: None,
            name: None,
            images: Vec::new(),
        }
    }

    pub fn assistant(
        content: impl Into<String>,
        reasoning: Option<String>,
        tool_calls: Vec<ToolCallItem>,
    ) -> Self {
        Self {
            role: "assistant".to_string(),
            content: content.into(),
            reasoning_content: reasoning.filter(|r| !r.is_empty()),
            tool_calls,
            tool_call_id: None,
            name: None,
            images: Vec::new(),
        }
    }

    pub fn tool(content: impl Into<String>, tool_call_id: impl Into<String>) -> Self {
        Self {
            role: "tool".to_string(),
            content: content.into(),
            reasoning_content: None,
            tool_calls: Vec::new(),
            tool_call_id: Some(tool_call_id.into()),
            name: None,
            images: Vec::new(),
        }
    }

    pub fn to_openai_payload(&self, enable_multimodal: bool) -> Value {
        self.to_openai_payload_with_options(enable_multimodal, true)
    }

    pub fn to_openai_payload_with_options(
        &self,
        enable_multimodal: bool,
        include_reasoning_content: bool,
    ) -> Value {
        let role = self.role.to_lowercase();
        match role.as_str() {
            "assistant" => {
                let mut obj = json!({
                    "role": "assistant",
                    "content": self.content,
                });
                if include_reasoning_content {
                    if let Some(ref reasoning) = self.reasoning_content {
                        if !reasoning.is_empty() {
                            obj["reasoning_content"] = json!(reasoning);
                        }
                    }
                }
                if !self.tool_calls.is_empty() {
                    let tc_list: Vec<Value> = self
                        .tool_calls
                        .iter()
                        .map(|tc| {
                            json!({
                                "id": tc.id,
                                "type": "function",
                                "function": {
                                    "name": tc.name,
                                    "arguments": tc.args,
                                }
                            })
                        })
                        .collect();
                    obj["tool_calls"] = json!(tc_list);
                }
                obj
            }
            "tool" => {
                json!({
                    "role": "tool",
                    "content": self.content,
                    "tool_call_id": self.tool_call_id.clone().unwrap_or_default(),
                })
            }
            "user" => {
                if enable_multimodal && !self.images.is_empty() {
                    let mut parts: Vec<Value> = Vec::new();
                    if !self.content.trim().is_empty() {
                        parts.push(json!({
                            "type": "text",
                            "text": self.content,
                        }));
                    }
                    for img in &self.images {
                        parts.push(json!({
                            "type": "image_url",
                            "image_url": {
                                "url": img
                            }
                        }));
                    }
                    json!({
                        "role": "user",
                        "content": parts,
                    })
                } else {
                    json!({
                        "role": "user",
                        "content": self.content,
                    })
                }
            }
            _ => {
                json!({
                    "role": "system",
                    "content": self.content,
                })
            }
        }
    }
}

#[derive(Debug, Default)]
pub struct TurnStreamOutput {
    pub content: String,
    pub reasoning_content: String,
    pub tool_calls: Vec<ToolCallItem>,
}

fn build_chat_completions_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        trimmed.to_string()
    } else if trimmed.ends_with("/v1")
        || trimmed.contains("/compatible-mode/v1")
        || trimmed.contains("/api/v3")
    {
        format!("{}/chat/completions", trimmed)
    } else {
        format!("{}/v1/chat/completions", trimmed)
    }
}

/// Only strip a prefix when `accumulated` is long enough to look like a full cumulative
/// snapshot echoed by non-standard SSE servers. Short legitimate deltas such as `"1"`
/// followed by `"1. step"` or `"a"` followed by `"a test"` must never be stripped.
const CUMULATIVE_SNAPSHOT_MIN_BYTES: usize = 16;

fn normalize_chunk_delta<'a>(accumulated: &str, chunk: &'a str) -> &'a str {
    if accumulated.len() >= CUMULATIVE_SNAPSHOT_MIN_BYTES
        && chunk.len() >= accumulated.len()
        && chunk.as_bytes().starts_with(accumulated.as_bytes())
        && chunk.is_char_boundary(accumulated.len())
    {
        &chunk[accumulated.len()..]
    } else {
        chunk
    }
}

fn should_send_reasoning_content(profile: &ModelProfile) -> bool {
    let url = profile.base_url.to_lowercase();
    let model = profile.model.to_lowercase();
    url.contains("deepseek.com")
        || url.contains("volces.com")
        || url.contains("bigmodel.cn")
        || url.contains("moonshot.cn")
        || url.contains("dashscope.aliyuncs.com")
        || url.contains("siliconflow.")
        || model.contains("deepseek")
        || model.contains("doubao")
        || model.contains("glm-")
        || model.contains("kimi")
        || model.contains("qwen")
        || model.contains("qwq")
}

fn is_retryable_status(status: reqwest::StatusCode) -> bool {
    matches!(status.as_u16(), 429 | 502 | 503 | 504)
}

fn parse_retry_after(resp: &reqwest::Response) -> Option<Duration> {
    let raw = resp.headers().get(reqwest::header::RETRY_AFTER)?.to_str().ok()?.trim();
    let secs = raw.parse::<u64>().ok()?;
    Some(Duration::from_secs(secs.clamp(1, 15)))
}

/// Returns the byte length of the longest trailing prefix of `s` that is a proper prefix of `tag`.
fn trailing_partial_tag_len(s: &str, tag: &str) -> usize {
    let max_check = (tag.len() - 1).min(s.len());
    for len in (1..=max_check).rev() {
        let start = s.len() - len;
        if s.is_char_boundary(start) && tag.starts_with(&s[start..]) {
            return len;
        }
    }
    0
}

fn process_think_tags<FChunk, FReasoning>(
    tag_buf: &mut String,
    in_think_tag: &mut bool,
    turn_content: &mut String,
    turn_reasoning: &mut String,
    stream_reasoning_acc: &mut String,
    on_chunk: &mut FChunk,
    on_reasoning: &mut FReasoning,
    flush_all: bool,
) where
    FChunk: FnMut(&str),
    FReasoning: FnMut(&str),
{
    loop {
        if tag_buf.is_empty() {
            break;
        }
        if *in_think_tag {
            if let Some(end_pos) = tag_buf.find("</think>") {
                let think_part = &tag_buf[..end_pos];
                if !think_part.is_empty() {
                    turn_reasoning.push_str(think_part);
                    stream_reasoning_acc.push_str(think_part);
                    on_reasoning(think_part);
                }
                *in_think_tag = false;
                tag_buf.drain(..end_pos + "</think>".len());
                continue;
            }
            let keep = if flush_all {
                0
            } else {
                trailing_partial_tag_len(tag_buf, "</think>")
            };
            let emit_len = tag_buf.len() - keep;
            if emit_len > 0 {
                let part = &tag_buf[..emit_len];
                turn_reasoning.push_str(part);
                stream_reasoning_acc.push_str(part);
                on_reasoning(part);
                tag_buf.drain(..emit_len);
            }
            break;
        } else {
            if let Some(start_pos) = tag_buf.find("<think>") {
                let before = &tag_buf[..start_pos];
                if !before.is_empty() {
                    turn_content.push_str(before);
                    on_chunk(before);
                }
                *in_think_tag = true;
                tag_buf.drain(..start_pos + "<think>".len());
                continue;
            }
            let keep = if flush_all {
                0
            } else {
                trailing_partial_tag_len(tag_buf, "<think>")
            };
            let emit_len = tag_buf.len() - keep;
            if emit_len > 0 {
                let part = &tag_buf[..emit_len];
                turn_content.push_str(part);
                on_chunk(part);
                tag_buf.drain(..emit_len);
            }
            break;
        }
    }
}

fn decode_utf8_stream_chunk(raw_buf: &mut Vec<u8>, out: &mut String) {
    loop {
        match std::str::from_utf8(raw_buf) {
            Ok(s) => {
                out.push_str(s);
                raw_buf.clear();
                break;
            }
            Err(e) => {
                let valid = e.valid_up_to();
                if valid > 0 {
                    if let Ok(s) = std::str::from_utf8(&raw_buf[..valid]) {
                        out.push_str(s);
                    }
                }
                if let Some(err_len) = e.error_len() {
                    out.push('\u{FFFD}');
                    raw_buf.drain(..valid + err_len);
                } else {
                    raw_buf.drain(..valid);
                    break;
                }
            }
        }
    }
}

/// Streams a single ReAct turn from an OpenAI-compatible Chat Completions endpoint.
/// 根据 Base URL 与模型名自动注入对应提供商的思考/推理参数
fn apply_thinking_params(body: &mut Value, profile: &ModelProfile) {
    let url = profile.base_url.to_lowercase();
    let model = profile.model.to_lowercase();

    let uses_thinking_object = url.contains("deepseek.com")
        || url.contains("volces.com")
        || url.contains("bigmodel.cn")
        || model.contains("deepseek")
        || model.contains("doubao")
        || model.contains("glm-");

    let uses_enable_thinking_bool = url.contains("dashscope.aliyuncs.com")
        || url.contains("siliconflow.")
        || model.contains("qwen")
        || model.contains("qwq");

    if uses_thinking_object {
        body["thinking"] = json!({
            "type": if profile.enable_thinking { "enabled" } else { "disabled" }
        });
    } else if uses_enable_thinking_bool {
        body["enable_thinking"] = json!(profile.enable_thinking);
    } else if profile.enable_thinking {
        let effort = profile.reasoning_effort.trim();
        if !effort.is_empty() && effort != "none" {
            body["reasoning_effort"] = json!(effort);
        }
    }
}

pub async fn stream_chat_turn<FChunk, FReasoning>(
    profile: &ModelProfile,
    messages: &[ChatMessage],
    tools: &[ToolDefinition],
    cancel: &RunCancel,
    in_think_tag: &mut bool,
    mut on_chunk: FChunk,
    mut on_reasoning: FReasoning,
) -> Result<TurnStreamOutput, String>
where
    FChunk: FnMut(&str),
    FReasoning: FnMut(&str),
{
    if cancel.is_cancelled() {
        return Err("用户手动停止了推导".to_string());
    }

    let endpoint = build_chat_completions_url(&profile.base_url);
    let send_reasoning = should_send_reasoning_content(profile);
    let payload_messages: Vec<Value> = messages
        .iter()
        .map(|m| m.to_openai_payload_with_options(profile.enable_multimodal, send_reasoning))
        .collect();

    let mut body = json!({
        "model": profile.model,
        "messages": payload_messages,
        "stream": true,
        "temperature": profile.temperature,
    });

    if !tools.is_empty() {
        body["tools"] = serde_json::to_value(tools).unwrap_or_else(|_| json!([]));
    }

    apply_thinking_params(&mut body, profile);

    let client = shared_llm_client()?;

    const MAX_RETRIES: u32 = 2;
    let mut attempt: u32 = 0;
    let resp = loop {
        let mut req = client
            .post(&endpoint)
            .header("Content-Type", "application/json")
            .header("Accept", "text/event-stream");

        if !profile.api_key.trim().is_empty() {
            req = req.bearer_auth(profile.api_key.trim());
        }

        let resp = tokio::select! {
            _ = cancel.cancelled() => {
                return Err("用户手动停止了推导".to_string());
            }
            res = req.json(&body).send() => {
                res.map_err(|e| format!("大模型请求异常: {}", e))?
            }
        };

        if resp.status().is_success() {
            break resp;
        }

        let status = resp.status();
        if is_retryable_status(status) && attempt < MAX_RETRIES {
            let backoff_secs = (1u64 << attempt).min(15);
            let delay = parse_retry_after(&resp).unwrap_or_else(|| Duration::from_secs(backoff_secs));
            attempt += 1;
            tokio::select! {
                _ = cancel.cancelled() => {
                    return Err("用户手动停止了推导".to_string());
                }
                _ = tokio::time::sleep(delay) => {}
            }
            continue;
        }

        let err_body = resp.text().await.unwrap_or_default();
        return Err(format!("大模型接口返回错误 ({}): {}", status, err_body));
    };

    let mut stream = resp.bytes_stream();
    let mut raw_byte_buf: Vec<u8> = Vec::new();
    let mut line_buf = String::new();
    let mut line_cursor: usize = 0;
    let mut tag_buf = String::new();
    let mut turn_content = String::new();
    let mut turn_reasoning = String::new();
    let mut stream_content_acc = String::new();
    let mut stream_reasoning_acc = String::new();
    let mut tool_calls_map: BTreeMap<usize, ToolCallItem> = BTreeMap::new();
    let mut done_received = false;

    const CHUNK_TIMEOUT: Duration = Duration::from_secs(90);

    loop {
        if cancel.is_cancelled() {
            return Err("用户手动停止了推导".to_string());
        }
        let item = tokio::select! {
            _ = cancel.cancelled() => {
                return Err("用户手动停止了推导".to_string());
            }
            next = tokio::time::timeout(CHUNK_TIMEOUT, stream.next()) => {
                match next {
                    Ok(Some(v)) => Some(v),
                    Ok(None) => None,
                    Err(_) => return Err("大模型流式响应超时（90秒无新数据）".to_string()),
                }
            }
        };

        match item {
            Some(Ok(bytes)) => {
                raw_byte_buf.extend_from_slice(&bytes);
                decode_utf8_stream_chunk(&mut raw_byte_buf, &mut line_buf);
            }
            Some(Err(e)) => return Err(format!("读取大模型流式响应异常: {}", e)),
            None => {
                if !raw_byte_buf.is_empty() {
                    let tail = String::from_utf8_lossy(&raw_byte_buf);
                    line_buf.push_str(&tail);
                    raw_byte_buf.clear();
                }
                if line_cursor < line_buf.len() && !line_buf.ends_with('\n') {
                    line_buf.push('\n');
                }
                done_received = true;
            }
        }

        while let Some(rel_idx) = line_buf[line_cursor..].find('\n') {
            let line_end = line_cursor + rel_idx;
            let raw_line = line_buf[line_cursor..line_end].trim().to_string();
            line_cursor = line_end + 1;

            if raw_line.is_empty() || !raw_line.starts_with("data:") {
                continue;
            }

            let data_str = raw_line["data:".len()..].trim();
            if data_str == "[DONE]" {
                done_received = true;
                break;
            }

            let parsed: Value = match serde_json::from_str(data_str) {
                Ok(v) => v,
                Err(_) => continue,
            };

            let delta = match parsed
                .get("choices")
                .and_then(|c| c.as_array())
                .and_then(|arr| arr.first())
                .and_then(|first| first.get("delta"))
            {
                Some(d) => d,
                None => continue,
            };

            // 1. Extract reasoning_content / thinking
            let reasoning_raw = delta
                .get("reasoning_content")
                .and_then(|v| v.as_str())
                .or_else(|| delta.get("reasoning-content").and_then(|v| v.as_str()))
                .or_else(|| delta.get("thinking").and_then(|v| v.as_str()))
                .unwrap_or("");

            if !reasoning_raw.is_empty() {
                let delta_r =
                    normalize_chunk_delta(&stream_reasoning_acc, reasoning_raw).to_string();
                stream_reasoning_acc.push_str(&delta_r);
                if !delta_r.is_empty() {
                    turn_reasoning.push_str(&delta_r);
                    on_reasoning(&delta_r);
                }
            }

            // 2. Extract content & handle <think>...</think> tags across chunk boundaries
            let content_raw = delta
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("");

            if !content_raw.is_empty() {
                let text = normalize_chunk_delta(&stream_content_acc, content_raw).to_string();
                stream_content_acc.push_str(&text);
                if !text.is_empty() {
                    tag_buf.push_str(&text);
                    process_think_tags(
                        &mut tag_buf,
                        in_think_tag,
                        &mut turn_content,
                        &mut turn_reasoning,
                        &mut stream_reasoning_acc,
                        &mut on_chunk,
                        &mut on_reasoning,
                        false,
                    );
                }
            }

            // 3. Accumulate streaming tool_calls
            if let Some(tc_arr) = delta.get("tool_calls").and_then(|v| v.as_array()) {
                for (fallback_idx, tc_val) in tc_arr.iter().enumerate() {
                    let idx = tc_val
                        .get("index")
                        .and_then(|v| v.as_u64())
                        .map(|v| v as usize)
                        .unwrap_or(fallback_idx);

                    let entry = tool_calls_map.entry(idx).or_default();
                    if let Some(id_str) = tc_val.get("id").and_then(|v| v.as_str()) {
                        if !id_str.is_empty() {
                            entry.id = id_str.to_string();
                        }
                    }
                    if let Some(fn_obj) = tc_val.get("function") {
                        if let Some(name_part) = fn_obj.get("name").and_then(|v| v.as_str()) {
                            entry.name.push_str(name_part);
                        }
                        if let Some(args_part) = fn_obj.get("arguments").and_then(|v| v.as_str()) {
                            entry.args.push_str(args_part);
                        }
                    }
                }
            }
        }

        if line_cursor == line_buf.len() {
            line_buf.clear();
            line_cursor = 0;
        } else if line_cursor > 4096 {
            line_buf.drain(..line_cursor);
            line_cursor = 0;
        }

        if done_received {
            break;
        }
    }

    if !tag_buf.is_empty() {
        process_think_tags(
            &mut tag_buf,
            in_think_tag,
            &mut turn_content,
            &mut turn_reasoning,
            &mut stream_reasoning_acc,
            &mut on_chunk,
            &mut on_reasoning,
            true,
        );
    }

    let mut collected_tool_calls = Vec::new();
    for (idx, mut tc) in tool_calls_map {
        if !tc.name.trim().is_empty() {
            if tc.id.trim().is_empty() {
                tc.id = format!("call_{}", idx);
            }
            collected_tool_calls.push(tc);
        }
    }

    Ok(TurnStreamOutput {
        content: turn_content,
        reasoning_content: turn_reasoning,
        tool_calls: collected_tool_calls,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_profile(base_url: &str, model: &str, enable_thinking: bool, effort: &str) -> ModelProfile {
        ModelProfile {
            id: "test".to_string(),
            name: model.to_string(),
            base_url: base_url.to_string(),
            api_key: String::new(),
            model: model.to_string(),
            temperature: 0.7,
            context_tokens: 65536,
            enable_multimodal: false,
            enable_thinking,
            reasoning_effort: effort.to_string(),
        }
    }

    #[test]
    fn thinking_params_adapt_per_provider() {
        let mut ds_on = json!({});
        apply_thinking_params(&mut ds_on, &make_profile("https://api.deepseek.com", "deepseek-chat", true, "medium"));
        assert_eq!(ds_on["thinking"]["type"], "enabled");
        assert!(ds_on.get("reasoning_effort").is_none());

        let mut ds_off = json!({});
        apply_thinking_params(&mut ds_off, &make_profile("https://proxy.example.com/v1", "DeepSeek-V4.1-Flash", false, "medium"));
        assert_eq!(ds_off["thinking"]["type"], "disabled");

        let mut qwen_on = json!({});
        apply_thinking_params(&mut qwen_on, &make_profile("https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3-max", true, "high"));
        assert_eq!(qwen_on["enable_thinking"], true);

        let mut oai_on = json!({});
        apply_thinking_params(&mut oai_on, &make_profile("https://api.openai.com/v1", "o3-mini", true, "high"));
        assert_eq!(oai_on["reasoning_effort"], "high");

        let mut oai_off = json!({});
        apply_thinking_params(&mut oai_off, &make_profile("https://api.openai.com/v1", "o3-mini", false, "high"));
        assert!(oai_off.get("reasoning_effort").is_none());
    }

    #[test]
    fn normalize_chunk_delta_preserves_short_legitimate_deltas() {
        assert_eq!(normalize_chunk_delta("", "hello"), "hello");
        assert_eq!(normalize_chunk_delta("1", "1. step"), "1. step");
        assert_eq!(normalize_chunk_delta("a", "a test"), "a test");
        assert_eq!(normalize_chunk_delta("**", "**bold"), "**bold");

        let acc = "Hello, world! This is a test";
        let snap = "Hello, world! This is a test stream";
        assert_eq!(normalize_chunk_delta(acc, snap), " stream");
        assert_eq!(normalize_chunk_delta(acc, acc), "");

        let cjk_acc = "这是一段足够长的累积测试文本";
        let cjk_snap = "这是一段足够长的累积测试文本，继续输出";
        assert_eq!(normalize_chunk_delta(cjk_acc, cjk_snap), "，继续输出");
    }

    #[test]
    fn reasoning_content_payload_guarded_per_provider() {
        let msg = ChatMessage::assistant("ok", Some("thought".to_string()), Vec::new());
        let with_r = msg.to_openai_payload_with_options(false, true);
        let without_r = msg.to_openai_payload_with_options(false, false);
        assert_eq!(with_r["reasoning_content"], "thought");
        assert!(without_r.get("reasoning_content").is_none());

        assert!(should_send_reasoning_content(&make_profile(
            "https://api.deepseek.com",
            "deepseek-chat",
            true,
            "medium"
        )));
        assert!(!should_send_reasoning_content(&make_profile(
            "https://api.openai.com/v1",
            "gpt-4o",
            false,
            "none"
        )));
    }
}

