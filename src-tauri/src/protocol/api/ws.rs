use super::{
    build_rustls_client_config, WsConnEntry, WsConnectRequest, WsConnectResult, WsMessageEvent,
    WsStatusEvent,
};
use crate::AppState;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{mpsc, oneshot, Mutex};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use uuid::Uuid;

#[tauri::command]
pub async fn ws_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    req: WsConnectRequest,
) -> Result<WsConnectResult, String> {
    let mut url_str = req.url.trim().to_string();
    if url_str.is_empty() {
        return Err("WebSocket 地址不能为空".to_string());
    }
    if !url_str.starts_with("ws://") && !url_str.starts_with("wss://") {
        return Err("WebSocket 地址需以 ws:// 或 wss:// 开头".to_string());
    }

    if let Some(auth) = &req.auth {
        if auth.auth_type == "apikey"
            && auth.add_to.eq_ignore_ascii_case("query")
            && !auth.key.trim().is_empty()
        {
            if let Ok(mut parsed) = reqwest::Url::parse(&url_str) {
                parsed
                    .query_pairs_mut()
                    .append_pair(auth.key.trim(), &auth.value);
                url_str = parsed.to_string();
            }
        }
    }

    let id = Uuid::new_v4().to_string();
    let mut client_req = url_str
        .as_str()
        .into_client_request()
        .map_err(|e| format!("无效的 WebSocket 地址: {}", e))?;

    for h in &req.headers {
        let name = h.name.trim();
        if !h.enabled || name.is_empty() {
            continue;
        }
        if let (Ok(hn), Ok(hv)) = (
            name.parse::<tokio_tungstenite::tungstenite::http::HeaderName>(),
            HeaderValue::from_str(&h.value),
        ) {
            client_req.headers_mut().insert(hn, hv);
        }
    }

    if let Some(auth) = &req.auth {
        match auth.auth_type.as_str() {
            "basic" => {
                let raw = format!("{}:{}", auth.username, auth.password);
                let val = format!("Basic {}", BASE64.encode(raw.as_bytes()));
                if let Ok(hv) = HeaderValue::from_str(&val) {
                    client_req.headers_mut().insert("Authorization", hv);
                }
            }
            "bearer" => {
                let token = auth.token.trim();
                if !token.is_empty() {
                    let val = format!("Bearer {}", token);
                    if let Ok(hv) = HeaderValue::from_str(&val) {
                        client_req.headers_mut().insert("Authorization", hv);
                    }
                }
            }
            "apikey" => {
                if !auth.add_to.eq_ignore_ascii_case("query") && !auth.key.trim().is_empty() {
                    if let (Ok(hn), Ok(hv)) = (
                        auth.key
                            .trim()
                            .parse::<tokio_tungstenite::tungstenite::http::HeaderName>(),
                        HeaderValue::from_str(&auth.value),
                    ) {
                        client_req.headers_mut().insert(hn, hv);
                    }
                }
            }
            _ => {}
        }
    }

    if !req.protocols.is_empty() {
        let proto_val = req.protocols.join(", ");
        if let Ok(hv) = HeaderValue::from_str(&proto_val) {
            client_req
                .headers_mut()
                .insert("Sec-WebSocket-Protocol", hv);
        }
    }

    let connector = if req.insecure_tls && url_str.starts_with("wss://") {
        let tls_cfg = build_rustls_client_config(true, "", "", "")?;
        Some(tokio_tungstenite::Connector::Rustls(tls_cfg))
    } else {
        None
    };

    let connect_fut =
        tokio_tungstenite::connect_async_tls_with_config(client_req, None, false, connector);
    let (ws_stream, _) = match tokio::time::timeout(Duration::from_secs(15), connect_fut).await {
        Ok(Ok(pair)) => pair,
        Ok(Err(e)) => {
            return Err(format!("握手失败: {}", e));
        }
        Err(_) => {
            return Err("WebSocket 握手超时".to_string());
        }
    };

    let (mut ws_write, mut ws_read) = ws_stream.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<WsMessage>();
    let (stop_tx, mut stop_rx) = oneshot::channel::<()>();

    let entry = Arc::new(WsConnEntry {
        tx,
        stop_tx: Mutex::new(Some(stop_tx)),
    });

    state.mqtt_api.insert_ws(id.clone(), entry).await;

    let status_event = format!("ws:status:{}", id);
    let msg_event = format!("ws:message:{}", id);

    let _ = app.emit(
        &status_event,
        WsStatusEvent {
            status: "open".to_string(),
            error: String::new(),
        },
    );
    let _ = app.emit(
        &msg_event,
        WsMessageEvent {
            dir: "sys".to_string(),
            payload: format!("已连接到 {}", url_str),
            msg_type: "system".to_string(),
            ts: Utc::now().timestamp_millis(),
            error: String::new(),
        },
    );

    let mqtt_api_mgr = state.mqtt_api.clone();
    let id_clone = id.clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut stop_rx => {
                    let _ = ws_write.close().await;
                    break;
                }
                Some(out_msg) = rx.recv() => {
                    let is_close = matches!(out_msg, WsMessage::Close(_));
                    if ws_write.send(out_msg).await.is_err() || is_close {
                        break;
                    }
                }
                incoming = ws_read.next() => {
                    match incoming {
                        Some(Ok(WsMessage::Text(text))) => {
                            let _ = app.emit(&msg_event, WsMessageEvent {
                                dir: "in".to_string(),
                                payload: text.to_string(),
                                msg_type: "text".to_string(),
                                ts: Utc::now().timestamp_millis(),
                                error: String::new(),
                            });
                        }
                        Some(Ok(WsMessage::Binary(bin))) => {
                            let _ = app.emit(&msg_event, WsMessageEvent {
                                dir: "in".to_string(),
                                payload: BASE64.encode(&bin),
                                msg_type: "binary".to_string(),
                                ts: Utc::now().timestamp_millis(),
                                error: String::new(),
                            });
                        }
                        Some(Ok(WsMessage::Close(frame))) => {
                            let reason = frame
                                .map(|f| f.reason.to_string())
                                .unwrap_or_else(|| "正常关闭".to_string());
                            let _ = app.emit(&status_event, WsStatusEvent {
                                status: "closed".to_string(),
                                error: String::new(),
                            });
                            let _ = app.emit(&msg_event, WsMessageEvent {
                                dir: "sys".to_string(),
                                payload: format!("连接已关闭: {}", reason),
                                msg_type: "system".to_string(),
                                ts: Utc::now().timestamp_millis(),
                                error: String::new(),
                            });
                            mqtt_api_mgr.close_ws(&id_clone).await;
                            break;
                        }
                        Some(Ok(_)) => {}
                        Some(Err(e)) => {
                            let err_str = e.to_string();
                            let _ = app.emit(&status_event, WsStatusEvent {
                                status: "closed".to_string(),
                                error: err_str.clone(),
                            });
                            let _ = app.emit(&msg_event, WsMessageEvent {
                                dir: "sys".to_string(),
                                payload: format!("连接已关闭: {}", err_str),
                                msg_type: "system".to_string(),
                                ts: Utc::now().timestamp_millis(),
                                error: err_str,
                            });
                            mqtt_api_mgr.close_ws(&id_clone).await;
                            break;
                        }
                        None => {
                            let _ = app.emit(&status_event, WsStatusEvent {
                                status: "closed".to_string(),
                                error: String::new(),
                            });
                            mqtt_api_mgr.close_ws(&id_clone).await;
                            break;
                        }
                    }
                }
            }
        }
    });

    Ok(WsConnectResult {
        id,
        url: url_str,
        status: "open".to_string(),
        error: String::new(),
    })
}

#[tauri::command]
pub async fn ws_send(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    message: String,
) -> Result<(), String> {
    let conn = state.mqtt_api.get_ws(&id).await?;

    conn.tx
        .send(WsMessage::Text(message.clone()))
        .map_err(|e| format!("WebSocket 发送失败: {}", e))?;

    let msg_event = format!("ws:message:{}", id);
    let _ = app.emit(
        &msg_event,
        WsMessageEvent {
            dir: "out".to_string(),
            payload: message,
            msg_type: "text".to_string(),
            ts: Utc::now().timestamp_millis(),
            error: String::new(),
        },
    );
    Ok(())
}

#[tauri::command]
pub async fn ws_close(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state.mqtt_api.close_ws(&id).await;
    let msg_event = format!("ws:message:{}", id);
    let status_event = format!("ws:status:{}", id);
    let _ = app.emit(
        &msg_event,
        WsMessageEvent {
            dir: "sys".to_string(),
            payload: "已主动断开连接".to_string(),
            msg_type: "system".to_string(),
            ts: Utc::now().timestamp_millis(),
            error: String::new(),
        },
    );
    let _ = app.emit(
        &status_event,
        WsStatusEvent {
            status: "closed".to_string(),
            error: String::new(),
        },
    );
    Ok(())
}
