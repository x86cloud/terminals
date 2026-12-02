use crate::container::k8s::manager::{K8sClient, K8sManager};
use crate::AppState;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use reqwest::header::{HeaderValue, AUTHORIZATION};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::protocol::Message as WsMessage;
use uuid::Uuid;

pub struct K8sExecSession {
    pub id: String,
    pub server_id: String,
    tx: mpsc::UnboundedSender<Vec<u8>>,
}

impl K8sExecSession {
    pub fn write(&self, data: &str) -> Result<(), String> {
        let mut frame = Vec::with_capacity(1 + data.len());
        frame.push(0u8); // Channel 0: stdin
        frame.extend_from_slice(data.as_bytes());
        self.tx
            .send(frame)
            .map_err(|_| "终端会话已关闭".to_string())
    }

    pub fn resize(&self, cols: u32, rows: u32) -> Result<(), String> {
        if cols == 0 || rows == 0 {
            return Ok(());
        }
        let msg = json!({
            "Width": cols as u16,
            "Height": rows as u16,
        })
        .to_string();
        let mut frame = Vec::with_capacity(1 + msg.len());
        frame.push(4u8); // Channel 4: resize
        frame.extend_from_slice(msg.as_bytes());
        let _ = self.tx.send(frame);
        Ok(())
    }

    pub fn close(&self) {
        let _ = self.tx.send(Vec::new());
    }
}

impl K8sClient {
    pub async fn exec_command_non_interactive(
        &self,
        namespace: &str,
        pod_name: &str,
        container: &str,
        command: &str,
        timeout: Duration,
    ) -> Result<(String, String, i32), String> {
        let ns = if namespace.trim().is_empty() {
            "default"
        } else {
            namespace.trim()
        };
        let cmd_trimmed = command.trim();
        if cmd_trimmed.is_empty() {
            return Err("执行命令不能为空".to_string());
        }

        let res = self
            .run_exec_once(ns, pod_name, container, &["sh", "-c", cmd_trimmed], timeout)
            .await;

        match res {
            Ok((out, err, code)) => {
                // If sh isn't installed (e.g., distroless/scratch container), retry splitting command directly
                let lower_err = err.to_ascii_lowercase();
                if code != 0
                    && out.is_empty()
                    && (lower_err.contains("executable file not found")
                        || lower_err.contains("no such file or directory")
                        || lower_err.contains("not found in $path"))
                {
                    let tokens: Vec<&str> = cmd_trimmed.split_whitespace().collect();
                    if !tokens.is_empty() && tokens[0] != "sh" {
                        if let Ok(fallback) = self
                            .run_exec_once(ns, pod_name, container, &tokens, timeout)
                            .await
                        {
                            return Ok(fallback);
                        }
                    }
                }
                Ok((out, err, code))
            }
            Err(e) => Err(e),
        }
    }

    async fn run_exec_once(
        &self,
        ns: &str,
        pod_name: &str,
        container: &str,
        cmd_args: &[&str],
        timeout: Duration,
    ) -> Result<(String, String, i32), String> {
        crate::container::k8s::utils::validate_k8s_segment(ns, "namespace")?;
        crate::container::k8s::utils::validate_k8s_segment(pod_name, "pod_name")?;
        if !container.trim().is_empty() {
            crate::container::k8s::utils::validate_k8s_segment(container.trim(), "container")?;
        }

        let ws_base = if let Some(rest) = self.base_url.strip_prefix("https://") {
            format!("wss://{}", rest)
        } else if let Some(rest) = self.base_url.strip_prefix("http://") {
            format!("ws://{}", rest)
        } else {
            format!("wss://{}", self.base_url)
        };

        let mut ws_url = url::Url::parse(&format!(
            "{}/api/v1/namespaces/{}/pods/{}/exec",
            ws_base, ns, pod_name
        ))
        .map_err(|e| format!("构造 Exec URL 失败: {}", e))?;

        {
            let mut qp = ws_url.query_pairs_mut();
            qp.append_pair("stdin", "false");
            qp.append_pair("stdout", "true");
            qp.append_pair("stderr", "true");
            qp.append_pair("tty", "false");
            for arg in cmd_args {
                qp.append_pair("command", arg);
            }
            if !container.trim().is_empty() {
                qp.append_pair("container", container.trim());
            }
        }

        let mut req = ws_url
            .as_str()
            .into_client_request()
            .map_err(|e| format!("构造 WebSocket 请求失败: {}", e))?;

        req.headers_mut().insert(
            "Sec-WebSocket-Protocol",
            HeaderValue::from_static("v4.channel.k8s.io"),
        );
        if !self.bearer_token.is_empty() {
            if let Ok(hv) = HeaderValue::from_str(&format!("Bearer {}", self.bearer_token)) {
                req.headers_mut().insert(AUTHORIZATION, hv);
            }
        }

        let connector = self.ws_tls_connector.clone();
        let (ws_stream, _) = tokio::time::timeout(
            Duration::from_secs(15),
            tokio_tungstenite::connect_async_tls_with_config(req, None, false, connector),
        )
        .await
        .map_err(|_| "连接 Pod Exec WebSocket 超时".to_string())?
        .map_err(|e| format!("连接 Pod 远程执行通道失败: {}", e))?;

        let (_ws_sink, mut ws_source) = ws_stream.split();
        const MAX_EXEC_OUTPUT: usize = 16 * 1024 * 1024;
        let mut stdout_buf = String::new();
        let mut stderr_buf = String::new();
        let mut exit_code: i32 = 0;

        let read_loop = async {
            while let Some(msg) = ws_source.next().await {
                match msg {
                    Ok(WsMessage::Binary(data)) => {
                        if data.len() > 1 {
                            let channel = data[0];
                            let payload = String::from_utf8_lossy(&data[1..]);
                            match channel {
                                1 => {
                                    if stdout_buf.len() < MAX_EXEC_OUTPUT {
                                        let rem = MAX_EXEC_OUTPUT - stdout_buf.len();
                                        let slice = &payload.as_bytes()[..payload.len().min(rem)];
                                        stdout_buf.push_str(&String::from_utf8_lossy(slice));
                                    }
                                }
                                2 => {
                                    if stderr_buf.len() < MAX_EXEC_OUTPUT {
                                        let rem = MAX_EXEC_OUTPUT - stderr_buf.len();
                                        let slice = &payload.as_bytes()[..payload.len().min(rem)];
                                        stderr_buf.push_str(&String::from_utf8_lossy(slice));
                                    }
                                }
                                3 => {
                                    if let Ok(st) = serde_json::from_str::<serde_json::Value>(&payload) {
                                        let status_str =
                                            st.get("status").and_then(|v| v.as_str()).unwrap_or("");
                                        if status_str.eq_ignore_ascii_case("Success") {
                                            exit_code = 0;
                                        } else {
                                            exit_code = st
                                                .get("details")
                                                .and_then(|d| d.get("causes"))
                                                .and_then(|c| c.as_array())
                                                .and_then(|arr| {
                                                    arr.iter().find(|item| {
                                                        item.get("reason").and_then(|r| r.as_str())
                                                            == Some("ExitCode")
                                                    })
                                                })
                                                .and_then(|item| item.get("message").and_then(|m| m.as_str()))
                                                .and_then(|s| s.parse::<i32>().ok())
                                                .unwrap_or(1);
                                            if let Some(msg_txt) = st.get("message").and_then(|v| v.as_str()) {
                                                if !msg_txt.is_empty() && !stderr_buf.contains(msg_txt) {
                                                    if !stderr_buf.is_empty() && !stderr_buf.ends_with('\n') {
                                                        stderr_buf.push('\n');
                                                    }
                                                    stderr_buf.push_str(msg_txt);
                                                }
                                            }
                                        }
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                    Ok(WsMessage::Close(_)) | Err(_) => break,
                    _ => {}
                }
            }
        };

        if tokio::time::timeout(timeout, read_loop).await.is_err() {
            if !stderr_buf.is_empty() && !stderr_buf.ends_with('\n') {
                stderr_buf.push('\n');
            }
            stderr_buf.push_str(&format!("[Execution timed out after {}s]", timeout.as_secs()));
            exit_code = 124;
        }

        Ok((stdout_buf, stderr_buf, exit_code))
    }

    pub async fn run_exec_with_stdin(
        &self,
        namespace: &str,
        pod_name: &str,
        container: &str,
        cmd_args: &[&str],
        stdin_bytes: &[u8],
        timeout: Duration,
    ) -> Result<(String, String, i32), String> {
        let ns = if namespace.trim().is_empty() {
            "default"
        } else {
            namespace.trim()
        };
        crate::container::k8s::utils::validate_k8s_segment(ns, "namespace")?;
        crate::container::k8s::utils::validate_k8s_segment(pod_name, "pod_name")?;
        if !container.trim().is_empty() {
            crate::container::k8s::utils::validate_k8s_segment(container.trim(), "container")?;
        }

        let ws_base = if let Some(rest) = self.base_url.strip_prefix("https://") {
            format!("wss://{}", rest)
        } else if let Some(rest) = self.base_url.strip_prefix("http://") {
            format!("ws://{}", rest)
        } else {
            format!("wss://{}", self.base_url)
        };

        let mut ws_url = url::Url::parse(&format!(
            "{}/api/v1/namespaces/{}/pods/{}/exec",
            ws_base, ns, pod_name
        ))
        .map_err(|e| format!("构造 Exec URL 失败: {}", e))?;

        {
            let mut qp = ws_url.query_pairs_mut();
            qp.append_pair("stdin", "true");
            qp.append_pair("stdout", "true");
            qp.append_pair("stderr", "true");
            qp.append_pair("tty", "false");
            for arg in cmd_args {
                qp.append_pair("command", arg);
            }
            if !container.trim().is_empty() {
                qp.append_pair("container", container.trim());
            }
        }

        let mut req = ws_url
            .as_str()
            .into_client_request()
            .map_err(|e| format!("构造 WebSocket 请求失败: {}", e))?;

        req.headers_mut().insert(
            "Sec-WebSocket-Protocol",
            HeaderValue::from_static("v4.channel.k8s.io"),
        );
        if !self.bearer_token.is_empty() {
            if let Ok(hv) = HeaderValue::from_str(&format!("Bearer {}", self.bearer_token)) {
                req.headers_mut().insert(AUTHORIZATION, hv);
            }
        }

        let connector = self.ws_tls_connector.clone();
        let (ws_stream, _) = tokio::time::timeout(
            Duration::from_secs(15),
            tokio_tungstenite::connect_async_tls_with_config(req, None, false, connector),
        )
        .await
        .map_err(|_| "连接 Pod Exec WebSocket 超时".to_string())?
        .map_err(|e| format!("连接 Pod 远程执行通道失败: {}", e))?;

        let (mut ws_sink, mut ws_source) = ws_stream.split();
        for chunk in stdin_bytes.chunks(32 * 1024) {
            let mut frame = Vec::with_capacity(1 + chunk.len());
            frame.push(0u8);
            frame.extend_from_slice(chunk);
            ws_sink
                .send(WsMessage::Binary(frame.into()))
                .await
                .map_err(|e| format!("发送 Pod Exec 数据失败: {}", e))?;
        }
        let _ = ws_sink.flush().await;

        const MAX_EXEC_OUTPUT: usize = 16 * 1024 * 1024;
        let mut stdout_buf = String::new();
        let mut stderr_buf = String::new();
        let mut exit_code: i32 = 0;

        let read_loop = async {
            while let Some(msg) = ws_source.next().await {
                match msg {
                    Ok(WsMessage::Binary(data)) => {
                        if data.len() > 1 {
                            let channel = data[0];
                            let payload = String::from_utf8_lossy(&data[1..]);
                            match channel {
                                1 => {
                                    if stdout_buf.len() < MAX_EXEC_OUTPUT {
                                        let rem = MAX_EXEC_OUTPUT - stdout_buf.len();
                                        let slice = &payload.as_bytes()[..payload.len().min(rem)];
                                        stdout_buf.push_str(&String::from_utf8_lossy(slice));
                                    }
                                }
                                2 => {
                                    if stderr_buf.len() < MAX_EXEC_OUTPUT {
                                        let rem = MAX_EXEC_OUTPUT - stderr_buf.len();
                                        let slice = &payload.as_bytes()[..payload.len().min(rem)];
                                        stderr_buf.push_str(&String::from_utf8_lossy(slice));
                                    }
                                }
                                3 => {
                                    if let Ok(st) = serde_json::from_str::<serde_json::Value>(&payload) {
                                        let status_str =
                                            st.get("status").and_then(|v| v.as_str()).unwrap_or("");
                                        if status_str.eq_ignore_ascii_case("Success") {
                                            exit_code = 0;
                                        } else {
                                            exit_code = st
                                                .get("details")
                                                .and_then(|d| d.get("causes"))
                                                .and_then(|c| c.as_array())
                                                .and_then(|arr| {
                                                    arr.iter().find(|item| {
                                                        item.get("reason").and_then(|r| r.as_str())
                                                            == Some("ExitCode")
                                                    })
                                                })
                                                .and_then(|item| item.get("message").and_then(|m| m.as_str()))
                                                .and_then(|s| s.parse::<i32>().ok())
                                                .unwrap_or(1);
                                            if let Some(msg_txt) = st.get("message").and_then(|v| v.as_str()) {
                                                if !msg_txt.is_empty() && !stderr_buf.contains(msg_txt) {
                                                    if !stderr_buf.is_empty() && !stderr_buf.ends_with('\n') {
                                                        stderr_buf.push('\n');
                                                    }
                                                    stderr_buf.push_str(msg_txt);
                                                }
                                            }
                                        }
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                    Ok(WsMessage::Close(_)) | Err(_) => break,
                    _ => {}
                }
            }
        };

        if tokio::time::timeout(timeout, read_loop).await.is_err() {
            if !stderr_buf.is_empty() && !stderr_buf.ends_with('\n') {
                stderr_buf.push('\n');
            }
            stderr_buf.push_str(&format!("[Execution timed out after {}s]", timeout.as_secs()));
            exit_code = 124;
        }

        let _ = ws_sink.close().await;
        Ok((stdout_buf, stderr_buf, exit_code))
    }
}

impl K8sManager {
    #[allow(clippy::too_many_arguments)]
    pub async fn start_exec(
        &self,
        app: AppHandle,
        k8s_cli: &K8sClient,
        namespace: &str,
        pod_name: &str,
        container: &str,
        command: &str,
        cols: u32,
        rows: u32,
    ) -> Result<String, String> {
        let ns = if namespace.trim().is_empty() {
            "default"
        } else {
            namespace.trim()
        };
        let cmd_str = if command.trim().is_empty() {
            "/bin/sh"
        } else {
            command.trim()
        };
        let cols_val = if cols == 0 { 120 } else { cols };
        let rows_val = if rows == 0 { 32 } else { rows };

        crate::container::k8s::utils::validate_k8s_segment(ns, "namespace")?;
        crate::container::k8s::utils::validate_k8s_segment(pod_name, "pod_name")?;
        if !container.trim().is_empty() {
            crate::container::k8s::utils::validate_k8s_segment(container.trim(), "container")?;
        }

        let ws_base = if let Some(rest) = k8s_cli.base_url.strip_prefix("https://") {
            format!("wss://{}", rest)
        } else if let Some(rest) = k8s_cli.base_url.strip_prefix("http://") {
            format!("ws://{}", rest)
        } else {
            format!("wss://{}", k8s_cli.base_url)
        };

        let mut ws_url = url::Url::parse(&format!(
            "{}/api/v1/namespaces/{}/pods/{}/exec",
            ws_base, ns, pod_name
        ))
        .map_err(|e| format!("构造 Exec URL 失败: {}", e))?;

        {
            let mut qp = ws_url.query_pairs_mut();
            qp.append_pair("stdin", "true");
            qp.append_pair("stdout", "true");
            qp.append_pair("stderr", "true");
            qp.append_pair("tty", "true");
            qp.append_pair("command", cmd_str);
            if !container.trim().is_empty() {
                qp.append_pair("container", container.trim());
            }
        }

        let mut req = ws_url
            .as_str()
            .into_client_request()
            .map_err(|e| format!("构造 WebSocket 请求失败: {}", e))?;

        req.headers_mut().insert(
            "Sec-WebSocket-Protocol",
            HeaderValue::from_static("v4.channel.k8s.io"),
        );
        if !k8s_cli.bearer_token.is_empty() {
            if let Ok(hv) = HeaderValue::from_str(&format!("Bearer {}", k8s_cli.bearer_token)) {
                req.headers_mut().insert(AUTHORIZATION, hv);
            }
        }

        let connector = k8s_cli.ws_tls_connector.clone();
        let (ws_stream, _) = tokio::time::timeout(
            Duration::from_secs(15),
            tokio_tungstenite::connect_async_tls_with_config(req, None, false, connector),
        )
        .await
        .map_err(|_| "连接 Pod 远程终端超时".to_string())?
        .map_err(|e| format!("连接 Pod 远程终端失败: {}", e))?;

        let (mut ws_sink, mut ws_source) = ws_stream.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();

        let exec_id = Uuid::new_v4().to_string();
        let session = Arc::new(K8sExecSession {
            id: exec_id.clone(),
            server_id: k8s_cli.cfg.id.clone(),
            tx,
        });
        let _ = session.resize(cols_val, rows_val);

        self.exec_sessions
            .write()
            .await
            .insert(exec_id.clone(), session.clone());

        let sessions_ref = self.exec_sessions.clone();
        let eid_clone = exec_id.clone();

        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let data_event = format!("k8s:terminal:data:{}", eid_clone);
            let closed_event = format!("k8s:terminal:closed:{}", eid_clone);

            loop {
                tokio::select! {
                    maybe_out = rx.recv() => {
                        match maybe_out {
                            Some(frame) if !frame.is_empty() => {
                                if ws_sink.send(WsMessage::Binary(frame)).await.is_err() {
                                    break;
                                }
                            }
                            _ => {
                                let _ = ws_sink.close().await;
                                break;
                            }
                        }
                    }
                    maybe_in = ws_source.next() => {
                        match maybe_in {
                            Some(Ok(WsMessage::Binary(data))) => {
                                if data.len() > 1 {
                                    let channel = data[0];
                                    if channel == 1 || channel == 2 || channel == 3 {
                                        let payload = BASE64.encode(&data[1..]);
                                        let _ = app.emit(&data_event, payload);
                                    }
                                }
                            }
                            Some(Ok(WsMessage::Close(_))) | None | Some(Err(_)) => {
                                break;
                            }
                            _ => {}
                        }
                    }
                }
            }

            sessions_ref.write().await.remove(&eid_clone);
            let _ = app.emit(&closed_event, "容器会话已退出".to_string());
        });

        Ok(exec_id)
    }

    pub async fn exec_write(&self, exec_id: &str, data: &str) -> Result<(), String> {
        let session = self
            .exec_sessions
            .read()
            .await
            .get(exec_id)
            .cloned()
            .ok_or_else(|| format!("终端会话不存在或已断开: {}", exec_id))?;
        session.write(data)
    }

    pub async fn exec_resize(&self, exec_id: &str, cols: u32, rows: u32) -> Result<(), String> {
        if let Some(session) = self.exec_sessions.read().await.get(exec_id).cloned() {
            let _ = session.resize(cols, rows);
        }
        Ok(())
    }

    pub async fn exec_close(&self, exec_id: &str) -> Result<(), String> {
        if let Some(session) = self.exec_sessions.write().await.remove(exec_id) {
            session.close();
        }
        Ok(())
    }
}

// ======================== Tauri Commands ========================

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn k8s_exec_start(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    namespace: String,
    pod_name: String,
    container: String,
    command: String,
    cols: u32,
    rows: u32,
) -> Result<String, String> {
    let cli = state.k8s.get_client(&id).await?;
    state
        .k8s
        .start_exec(
            app, &cli, &namespace, &pod_name, &container, &command, cols, rows,
        )
        .await
}

#[tauri::command]
pub async fn k8s_exec_write(
    state: State<'_, AppState>,
    exec_id: String,
    data: String,
) -> Result<(), String> {
    state.k8s.exec_write(&exec_id, &data).await
}

#[tauri::command]
pub async fn k8s_exec_resize(
    state: State<'_, AppState>,
    exec_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    state.k8s.exec_resize(&exec_id, cols, rows).await
}

#[tauri::command]
pub async fn k8s_exec_close(state: State<'_, AppState>, exec_id: String) -> Result<(), String> {
    state.k8s.exec_close(&exec_id).await
}

