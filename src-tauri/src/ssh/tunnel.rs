use async_trait::async_trait;
use russh::client;
use russh_keys::key;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot, Notify};
use tokio::task::AbortHandle;

const MAX_EXEC_OUTPUT: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct SshTransportDisconnect {
    pub code: &'static str,
    pub reason: String,
}

#[derive(Clone, Default)]
pub struct SshClientHandler {
    disconnect_tx: Option<mpsc::UnboundedSender<SshTransportDisconnect>>,
}

impl SshClientHandler {
    pub fn with_disconnect_tx(
        disconnect_tx: mpsc::UnboundedSender<SshTransportDisconnect>,
    ) -> Self {
        Self {
            disconnect_tx: Some(disconnect_tx),
        }
    }
}

#[async_trait]
impl client::Handler for SshClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        _server_public_key: &key::PublicKey,
    ) -> Result<bool, Self::Error> {
        Ok(true)
    }

    async fn disconnected(
        &mut self,
        reason: client::DisconnectReason<Self::Error>,
    ) -> Result<(), Self::Error> {
        match reason {
            client::DisconnectReason::ReceivedDisconnect(info) => {
                if let Some(tx) = &self.disconnect_tx {
                    let msg = if info.message.trim().is_empty() {
                        format!("{:?}", info.reason_code)
                    } else {
                        info.message.clone()
                    };
                    let _ = tx.send(SshTransportDisconnect {
                        code: "remote_disconnect",
                        reason: msg,
                    });
                }
                Ok(())
            }
            client::DisconnectReason::Error(e) => {
                if let Some(tx) = &self.disconnect_tx {
                    let code = if matches!(e, russh::Error::KeepaliveTimeout) {
                        "keepalive_timeout"
                    } else {
                        "transport_error"
                    };
                    let _ = tx.send(SshTransportDisconnect {
                        code,
                        reason: e.to_string(),
                    });
                }
                Err(e)
            }
        }
    }
}

pub async fn load_pem_or_file(str_or_path: &str) -> Result<String, String> {
    let trimmed = str_or_path.trim();
    if trimmed.contains("-----BEGIN") {
        return Ok(trimmed.to_string());
    }
    tokio::fs::read_to_string(trimmed)
        .await
        .map_err(|e| format!("读取密钥/证书文件失败 [{}]: {}", trimmed, e))
}

#[allow(clippy::too_many_arguments)]
async fn connect_russh_with_handler(
    host: &str,
    port: u16,
    user: &str,
    auth_type: &str,
    password: &str,
    key_data_or_path: &str,
    passphrase: &str,
    timeout_secs: u64,
    handler: SshClientHandler,
    inactivity_timeout: Option<Duration>,
    keepalive_interval: Option<Duration>,
    keepalive_max: usize,
) -> Result<client::Handle<SshClientHandler>, String> {
    let mut config = client::Config::default();
    config.inactivity_timeout = inactivity_timeout;
    config.keepalive_interval = keepalive_interval;
    config.keepalive_max = keepalive_max;
    let config = Arc::new(config);
    let addr = format!("{}:{}", host.trim(), if port > 0 { port } else { 22 });

    let connect_fut = client::connect(config, &addr, handler);
    let mut session = tokio::time::timeout(
        Duration::from_secs(if timeout_secs > 0 { timeout_secs } else { 15 }),
        connect_fut,
    )
    .await
    .map_err(|_| format!("连接 SSH 服务器 {} 超时", addr))?
    .map_err(|e| format!("连接 SSH 服务器 {} 失败: {}", addr, e))?;

    let user = if user.trim().is_empty() {
        "root"
    } else {
        user.trim()
    };

    let authed = if auth_type == "key" || (!key_data_or_path.trim().is_empty() && password.is_empty())
    {
        let pem = load_pem_or_file(key_data_or_path).await?;
        let pass_opt = if passphrase.is_empty() {
            None
        } else {
            Some(passphrase)
        };
        let key_pair = russh_keys::decode_secret_key(&pem, pass_opt)
            .map_err(|e| format!("解析 SSH 私钥失败: {}", e))?;
        session
            .authenticate_publickey(user, Arc::new(key_pair))
            .await
            .map_err(|e| format!("SSH 公钥认证失败: {}", e))?
    } else {
        session
            .authenticate_password(user, password)
            .await
            .map_err(|e| format!("SSH 密码认证失败: {}", e))?
    };

    if !authed {
        return Err(format!("SSH 认证未通过 ({}@{})", user, addr));
    }

    Ok(session)
}

#[allow(clippy::too_many_arguments)]
pub async fn connect_russh(
    host: &str,
    port: u16,
    user: &str,
    auth_type: &str,
    password: &str,
    key_data_or_path: &str,
    passphrase: &str,
    timeout_secs: u64,
) -> Result<client::Handle<SshClientHandler>, String> {
    connect_russh_with_handler(
        host,
        port,
        user,
        auth_type,
        password,
        key_data_or_path,
        passphrase,
        timeout_secs,
        SshClientHandler::default(),
        Some(Duration::from_secs(3600)),
        Some(Duration::from_secs(30)),
        3,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn connect_russh_session(
    host: &str,
    port: u16,
    user: &str,
    auth_type: &str,
    password: &str,
    key_data_or_path: &str,
    passphrase: &str,
    timeout_secs: u64,
    disconnect_tx: mpsc::UnboundedSender<SshTransportDisconnect>,
) -> Result<client::Handle<SshClientHandler>, String> {
    connect_russh_with_handler(
        host,
        port,
        user,
        auth_type,
        password,
        key_data_or_path,
        passphrase,
        timeout_secs,
        SshClientHandler::with_disconnect_tx(disconnect_tx),
        None,
        // 每 5s 探测一次，连续 2 次无响应（alive_timeouts > 1，约 10~15s）触发 KeepaliveTimeout
        Some(Duration::from_secs(5)),
        1,
    )
    .await
}

pub async fn exec_ssh_command(
    session: &client::Handle<SshClientHandler>,
    cmd: &str,
) -> Result<(String, u32), String> {
    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("打开 SSH 会话通道失败: {}", e))?;
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| format!("执行远程命令失败: {}", e))?;

    let mut out = Vec::new();
    let mut err_out = Vec::new();
    let mut exit_code = 0u32;

    while let Some(msg) = channel.wait().await {
        match msg {
            russh::ChannelMsg::Data { ref data } => {
                if out.len() + data.len() > MAX_EXEC_OUTPUT {
                    let _ = channel.close().await;
                    return Err("命令输出超过 16 MB 上限".to_string());
                }
                out.extend_from_slice(data);
            }
            russh::ChannelMsg::ExtendedData { ref data, ext } => {
                if ext == 1 {
                    if err_out.len() + data.len() > MAX_EXEC_OUTPUT {
                        let _ = channel.close().await;
                        return Err("命令错误输出超过 16 MB 上限".to_string());
                    }
                    err_out.extend_from_slice(data);
                }
            }
            russh::ChannelMsg::ExitStatus { exit_status } => {
                exit_code = exit_status;
            }
            _ => {}
        }
    }

    let mut combined = String::from_utf8_lossy(&out).to_string();
    if combined.is_empty() && !err_out.is_empty() {
        combined = String::from_utf8_lossy(&err_out).to_string();
    } else if !err_out.is_empty() && exit_code != 0 {
        combined.push_str(&String::from_utf8_lossy(&err_out));
    }
    Ok((combined, exit_code))
}

/// Executes a remote command on a fresh SSH exec channel with timeout and instant cancellation.
/// On timeout or cancellation, closes the exec channel to terminate the remote command.
pub async fn exec_ssh_command_cancellable(
    session: &client::Handle<SshClientHandler>,
    cmd: &str,
    timeout: Duration,
    cancel_flag: &AtomicBool,
    cancel_notify: &Notify,
) -> Result<(String, String, i32), String> {
    if cancel_flag.load(Ordering::SeqCst) {
        return Err("任务已取消".to_string());
    }

    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("打开 SSH 会话通道失败: {}", e))?;

    if cancel_flag.load(Ordering::SeqCst) {
        let _ = channel.close().await;
        return Err("任务已取消".to_string());
    }

    channel
        .exec(true, cmd)
        .await
        .map_err(|e| format!("执行远程命令失败: {}", e))?;

    let mut out = Vec::new();
    let mut err_out = Vec::new();
    let mut exit_code: i32 = 0;
    let deadline = tokio::time::Instant::now() + timeout;
    let sleep = tokio::time::sleep_until(deadline);
    tokio::pin!(sleep);

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = channel.close().await;
            return Err("任务已取消".to_string());
        }

        tokio::select! {
            _ = cancel_notify.notified() => {
                let _ = channel.close().await;
                return Err("任务已取消".to_string());
            }
            _ = &mut sleep => {
                let _ = channel.close().await;
                return Err(format!("命令执行超时（超过 {} 秒），已终止远端执行", timeout.as_secs()));
            }
            msg = channel.wait() => {
                match msg {
                    Some(russh::ChannelMsg::Data { ref data }) => {
                        if out.len() + data.len() > MAX_EXEC_OUTPUT {
                            let _ = channel.close().await;
                            return Err("命令输出超过 16 MB 上限".to_string());
                        }
                        out.extend_from_slice(data);
                    }
                    Some(russh::ChannelMsg::ExtendedData { ref data, ext }) => {
                        if ext == 1 {
                            if err_out.len() + data.len() > MAX_EXEC_OUTPUT {
                                let _ = channel.close().await;
                                return Err("命令错误输出超过 16 MB 上限".to_string());
                            }
                            err_out.extend_from_slice(data);
                        }
                    }
                    Some(russh::ChannelMsg::ExitStatus { exit_status }) => {
                        exit_code = exit_status as i32;
                    }
                    Some(russh::ChannelMsg::Close) | None => {
                        break;
                    }
                    _ => {}
                }
            }
        }
    }

    Ok((
        String::from_utf8_lossy(&out).to_string(),
        String::from_utf8_lossy(&err_out).to_string(),
        exit_code,
    ))
}

pub type TunnelDisconnectCallback = Box<dyn FnOnce(SshTransportDisconnect) + Send + 'static>;

pub struct SshTunnel {
    pub local_addr: String,
    pub local_port: u16,
    stop_tx: Option<oneshot::Sender<()>>,
    accept_abort: Option<AbortHandle>,
    child_aborts: Arc<StdMutex<Vec<AbortHandle>>>,
    handle: Option<Arc<client::Handle<SshClientHandler>>>,
}

impl SshTunnel {
    pub async fn start_tcp_forward(
        ssh_host: &str,
        ssh_port: u16,
        ssh_user: &str,
        ssh_auth_type: &str,
        ssh_password: &str,
        ssh_key: &str,
        ssh_passphrase: &str,
        target_host: &str,
        target_port: u16,
    ) -> Result<Self, String> {
        Self::start_tcp_forward_with_disconnect(
            ssh_host,
            ssh_port,
            ssh_user,
            ssh_auth_type,
            ssh_password,
            ssh_key,
            ssh_passphrase,
            target_host,
            target_port,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn start_tcp_forward_with_disconnect(
        ssh_host: &str,
        ssh_port: u16,
        ssh_user: &str,
        ssh_auth_type: &str,
        ssh_password: &str,
        ssh_key: &str,
        ssh_passphrase: &str,
        target_host: &str,
        target_port: u16,
        mut on_disconnect: Option<TunnelDisconnectCallback>,
    ) -> Result<Self, String> {
        let (dc_tx, mut dc_rx) = mpsc::unbounded_channel::<SshTransportDisconnect>();
        let handle = Arc::new(
            connect_russh_with_handler(
                ssh_host,
                ssh_port,
                ssh_user,
                ssh_auth_type,
                ssh_password,
                ssh_key,
                ssh_passphrase,
                15,
                SshClientHandler::with_disconnect_tx(dc_tx),
                None,
                Some(Duration::from_secs(10)),
                2,
            )
            .await?,
        );

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("绑定本地转发端口失败: {}", e))?;
        let addr = listener
            .local_addr()
            .map_err(|e| format!("获取本地监听地址失败: {}", e))?;
        let local_port = addr.port();
        let local_addr = format!("127.0.0.1:{}", local_port);

        let (stop_tx, mut stop_rx) = oneshot::channel::<()>();
        let t_host = target_host.to_string();
        let t_port = target_port as u32;
        let child_aborts: Arc<StdMutex<Vec<AbortHandle>>> = Arc::new(StdMutex::new(Vec::new()));
        let child_aborts_loop = child_aborts.clone();
        let handle_loop = handle.clone();

        let accept_task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stop_rx => {
                        break;
                    }
                    dc_opt = dc_rx.recv() => {
                        if let Some(cb) = on_disconnect.take() {
                            cb(dc_opt.unwrap_or(SshTransportDisconnect {
                                code: "transport_error",
                                reason: "SSH tunnel closed".to_string(),
                            }));
                        }
                        break;
                    }
                    accept_res = listener.accept() => {
                        let (mut local_stream, peer) = match accept_res {
                            Ok(v) => v,
                            Err(_) => break,
                        };
                        let h = handle_loop.clone();
                        let remote_host = t_host.clone();
                        let child = tokio::spawn(async move {
                            let ch = match h.channel_open_direct_tcpip(
                                &remote_host,
                                t_port,
                                &peer.ip().to_string(),
                                peer.port() as u32,
                            ).await {
                                Ok(c) => c,
                                Err(_) => return,
                            };
                            let mut remote_stream = ch.into_stream();
                            let _ = tokio::io::copy_bidirectional(&mut local_stream, &mut remote_stream).await;
                        });
                        if let Ok(mut aborts) = child_aborts_loop.lock() {
                            aborts.retain(|a| !a.is_finished());
                            aborts.push(child.abort_handle());
                        }
                    }
                }
            }
        });

        Ok(Self {
            local_addr,
            local_port,
            stop_tx: Some(stop_tx),
            accept_abort: Some(accept_task.abort_handle()),
            child_aborts,
            handle: Some(handle),
        })
    }

    pub async fn start_docker_forward(
        ssh_host: &str,
        ssh_port: u16,
        ssh_user: &str,
        ssh_auth_type: &str,
        ssh_password: &str,
        ssh_key: &str,
        ssh_passphrase: &str,
        remote_socket: &str,
    ) -> Result<Self, String> {
        Self::start_docker_forward_with_disconnect(
            ssh_host,
            ssh_port,
            ssh_user,
            ssh_auth_type,
            ssh_password,
            ssh_key,
            ssh_passphrase,
            remote_socket,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn start_docker_forward_with_disconnect(
        ssh_host: &str,
        ssh_port: u16,
        ssh_user: &str,
        ssh_auth_type: &str,
        ssh_password: &str,
        ssh_key: &str,
        ssh_passphrase: &str,
        remote_socket: &str,
        mut on_disconnect: Option<TunnelDisconnectCallback>,
    ) -> Result<Self, String> {
        let (dc_tx, mut dc_rx) = mpsc::unbounded_channel::<SshTransportDisconnect>();
        let handle = Arc::new(
            connect_russh_with_handler(
                ssh_host,
                ssh_port,
                ssh_user,
                ssh_auth_type,
                ssh_password,
                ssh_key,
                ssh_passphrase,
                15,
                SshClientHandler::with_disconnect_tx(dc_tx),
                None,
                Some(Duration::from_secs(10)),
                2,
            )
            .await?,
        );

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("绑定本地转发端口失败: {}", e))?;
        let addr = listener
            .local_addr()
            .map_err(|e| format!("获取本地监听地址失败: {}", e))?;
        let local_port = addr.port();
        let local_addr = format!("127.0.0.1:{}", local_port);

        let (stop_tx, mut stop_rx) = oneshot::channel::<()>();
        let sock_path = if remote_socket.trim().is_empty() {
            "/var/run/docker.sock".to_string()
        } else {
            remote_socket.trim().to_string()
        };
        let child_aborts: Arc<StdMutex<Vec<AbortHandle>>> = Arc::new(StdMutex::new(Vec::new()));
        let child_aborts_loop = child_aborts.clone();
        let handle_loop = handle.clone();

        let accept_task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stop_rx => {
                        break;
                    }
                    dc_opt = dc_rx.recv() => {
                        if let Some(cb) = on_disconnect.take() {
                            cb(dc_opt.unwrap_or(SshTransportDisconnect {
                                code: "transport_error",
                                reason: "Docker SSH tunnel closed".to_string(),
                            }));
                        }
                        break;
                    }
                    accept_res = listener.accept() => {
                        let (mut local_stream, _) = match accept_res {
                            Ok(v) => v,
                            Err(_) => break,
                        };
                        let h = handle_loop.clone();
                        let sp = sock_path.clone();
                        let child = tokio::spawn(async move {
                            if let Ok(ch) = h.channel_open_direct_streamlocal(&sp).await {
                                let mut remote_stream = ch.into_stream();
                                let _ = tokio::io::copy_bidirectional(&mut local_stream, &mut remote_stream).await;
                                return;
                            }
                            if let Ok(ch) = h.channel_open_session().await {
                                if ch.exec(true, "docker system dial-stdio").await.is_ok() {
                                    let mut remote_stream = ch.into_stream();
                                    let _ = tokio::io::copy_bidirectional(&mut local_stream, &mut remote_stream).await;
                                }
                            }
                        });
                        if let Ok(mut aborts) = child_aborts_loop.lock() {
                            aborts.retain(|a| !a.is_finished());
                            aborts.push(child.abort_handle());
                        }
                    }
                }
            }
        });

        Ok(Self {
            local_addr,
            local_port,
            stop_tx: Some(stop_tx),
            accept_abort: Some(accept_task.abort_handle()),
            child_aborts,
            handle: Some(handle),
        })
    }

    pub fn close(&mut self) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        if let Some(abort) = self.accept_abort.take() {
            abort.abort();
        }
        if let Ok(mut aborts) = self.child_aborts.lock() {
            for abort in aborts.drain(..) {
                abort.abort();
            }
        }
        if let Some(handle) = self.handle.take() {
            if let Ok(rt) = tokio::runtime::Handle::try_current() {
                rt.spawn(async move {
                    let _ = handle
                        .disconnect(russh::Disconnect::ByApplication, "Tunnel closed", "en")
                        .await;
                });
            }
        }
    }
}

impl Drop for SshTunnel {
    fn drop(&mut self) {
        self.close();
    }
}

