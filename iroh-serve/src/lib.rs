//! iroh 最小可行性验证：把本地 TCP（HTTP/WS）端口经 iroh 打洞转给对端。
//!
//! 目的只有一个：证明 dsh-remote-bridge 的 `/ws/mobile` + REST 能不能原样跑在 iroh
//! 的 QUIC 流上，桥的 TS 代码一行不改。
//!
//! 同一个库有两种宿主：
//! - 桌面/命令行：`src/main.rs`（`iroh-serve serve|dial`）
//! - Android App 内（JNI）：`src/android.rs`，需要 App 的 Java 上下文，见 README

use std::{
    net::SocketAddr,
    str::FromStr,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

use anyhow::Result;
use iroh::{
    Endpoint, EndpointAddr, RelayMap, RelayMode, RelayUrl,
    endpoint::{Connection, presets},
    protocol::{AcceptError, ProtocolHandler, Router},
};
use iroh_tickets::endpoint::EndpointTicket;
use sha2::{Digest, Sha256};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::Mutex,
};

pub const ALPN: &[u8] = b"dsh-bridge/1";

#[cfg(target_os = "android")]
mod android;

#[cfg(target_os = "android")]
mod jni_bridge;

// 鸿蒙（OpenHarmony）与 iOS：沙箱不允许 fork+exec 自带可执行文件，只能进程内加载
// 静态/dynamic 库。这里暴露纯 C ABI 给 Flutter 的 `dart:ffi`（不经 ArkTS / Swift 中转）。
#[cfg(any(target_env = "ohos", target_os = "ios"))]
mod ffi_bridge;

// ---------------------------------------------------------------- 日志

/// 统一日志出口：Android 走 logcat，其他平台走 stdout。
pub fn logf(args: std::fmt::Arguments) {
    let line = args.as_str().map(str::to_string).unwrap_or_else(|| args.to_string());
    #[cfg(target_os = "android")]
    unsafe {
        android_log(&line)
    }
    println!("{line}");
}

#[cfg(target_os = "android")]
unsafe fn android_log(line: &str) {
    unsafe extern "C" {
        fn __android_log_write(prio: i32, tag: *const std::os::raw::c_char, text: *const std::os::raw::c_char) -> i32;
    }
    // 注意：不少国产 ROM（含这台 MyOS）只放行 WARN/ERROR 及以上，INFO 会被 logd 吞掉，
    // 所以这里用 ERROR(6) 打自己的日志——宁可颜色难看也别看不见。
    if let Ok(c) = std::ffi::CString::new(line) {
        __android_log_write(6, c"iroh-serve".as_ptr(), c.as_ptr());
    }
}

macro_rules! info {
    ($($a:tt)*) => { $crate::logf(format_args!($($a)*)) };
}
#[allow(unused_imports)]
pub(crate) use info;

// ---------------------------------------------------------------- 桥侧（服务端）

/// 接受端：每来一条 iroh 连接，就把其中的每条双向流对到本地 target 的一条 TCP 连接。
#[derive(Debug, Clone)]
pub struct Tunnel {
    pub target: SocketAddr,
}

impl ProtocolHandler for Tunnel {
    async fn accept(&self, conn: Connection) -> Result<(), AcceptError> {
        info!("[serve] 连接建立，来端 id={}", conn.remote_id());
        print_path(&conn);

        let mut n = 0u64;
        loop {
            let (send, recv) = match conn.accept_bi().await {
                Ok(s) => s,
                Err(e) => {
                    info!("[serve] 连接结束: {e}");
                    return Ok(());
                }
            };
            n += 1;
            let idx = n;
            let target = self.target;
            tokio::spawn(async move {
                let started = Instant::now();
                match pipe_to_tcp(target, send, recv).await {
                    Ok((up, down)) => info!(
                        "[serve] 流#{idx} 结束 up={up}B down={down}B {}ms",
                        started.elapsed().as_millis()
                    ),
                    Err(e) => info!("[serve] 流#{idx} 转发失败: {e:#}"),
                }
            });
        }
    }
}


/// 零成本直连实验：`IROH_RELAY=off` 时彻底摘掉中继传输，只靠 ticket 里的直连地址。
///
/// 两端都有公网 IPv6（国内家宽 + 5G 基本都是），直连理论上不需要任何中继；
/// 中继只在双方都在 NAT 后面、又需要「打洞协调」时才必需。
pub static NO_RELAY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// 中继选区：0 = n0 默认（自动挑最近的家中继），1 = 摘掉中继，2 = 只用亚太（新加坡）节点，
/// 3 = 自建/自定义（URL 放在 `CUSTOM_RELAY`）。产品化后由桥的设置项决定。
pub static RELAY_MODE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
/// 自定义中继地址（`--relay-mode custom:<url>` / `custom` + `--relay-url <url>`）。
pub static CUSTOM_RELAY: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// 解析 `auto|ap|off|custom:<url>` 形态的中继模式字符串。返回错误文本给 CLI 用。
pub fn set_relay_mode(mode: &str) -> Result<(), String> {
    match mode {
        "auto" | "default" => {
            RELAY_MODE.store(0, std::sync::atomic::Ordering::Relaxed);
            NO_RELAY.store(false, std::sync::atomic::Ordering::Relaxed);
        }
        "ap" | "asia" => {
            RELAY_MODE.store(2, std::sync::atomic::Ordering::Relaxed);
            NO_RELAY.store(false, std::sync::atomic::Ordering::Relaxed);
        }
        "off" | "none" | "disabled" => {
            RELAY_MODE.store(1, std::sync::atomic::Ordering::Relaxed);
            NO_RELAY.store(true, std::sync::atomic::Ordering::Relaxed);
        }
        other => {
            let url = other.strip_prefix("custom:").unwrap_or(other);
            if !url.starts_with("https://") && !url.starts_with("http://") {
                return Err(format!("自定义中继地址必须是 http(s):// 开头：{url}"));
            }
            *CUSTOM_RELAY.lock().unwrap() = Some(url.to_string());
            RELAY_MODE.store(3, std::sync::atomic::Ordering::Relaxed);
            NO_RELAY.store(false, std::sync::atomic::Ordering::Relaxed);
        }
    }
    Ok(())
}

/// 只把 n0 的亚太（新加坡）中继作为 home relay。
///
/// 默认会各端点各自挑「最近」的家中继，国内实测常被挑到 usw1/euc1（RTT 1.4–4.4 s），
/// 建连与首包全被拖慢。aps1 从国内走通常 50–90 ms，且公共中继本身免费。
pub fn use_ap_relay() {
    RELAY_MODE.store(2, std::sync::atomic::Ordering::Relaxed);
}

/// 摘掉中继传输（纯直连实验用）。进程内全局开关，`--no-relay` / `norelay:` 前缀会调它。
pub fn disable_relay() {
    RELAY_MODE.store(1, std::sync::atomic::Ordering::Relaxed);
    NO_RELAY.store(true, std::sync::atomic::Ordering::Relaxed);
}

async fn bind_endpoint() -> Result<Endpoint> {
    let disabled = NO_RELAY.load(std::sync::atomic::Ordering::Relaxed);
    if RELAY_MODE.load(std::sync::atomic::Ordering::Relaxed) == 3 {
        let custom = CUSTOM_RELAY
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| anyhow::anyhow!("custom 模式缺少中继地址"))?;
        let url: RelayUrl = custom.parse()?;
        let map: RelayMap = [url].into_iter().collect();
        info!("[endpoint] home relay 锁定自建/自定义地址 {}", custom);
        return Endpoint::builder(presets::N0)
            .relay_mode(RelayMode::Custom(map))
            .bind()
            .await
            .map_err(Into::into);
    }
    if RELAY_MODE.load(std::sync::atomic::Ordering::Relaxed) == 2 {
        let url: RelayUrl = "https://aps1-1.relay.n0.iroh.link.".parse()?;
        let map: RelayMap = [url].into_iter().collect();
        info!("[endpoint] home relay 锁定亚太节点 aps1-1");
        return Endpoint::builder(presets::N0)
            .relay_mode(RelayMode::Custom(map))
            .bind()
            .await
            .map_err(Into::into);
    }
    if disabled {
        info!("[endpoint] relay 传输已移除（IROH_RELAY=off）—— 只尝试直连");
        Endpoint::builder(presets::N0)
            .relay_mode(RelayMode::Disabled)
            .bind()
            .await
            .map_err(Into::into)
    } else {
        Ok(Endpoint::bind(presets::N0).await?)
    }
}

/// 等一个终止信号（Ctrl-C 或 SIGTERM）。
async fn wait_shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut term = match signal(SignalKind::terminate()) {
            Ok(s) => s,
            Err(_) => {
                let _ = tokio::signal::ctrl_c().await;
                return;
            }
        };
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

/// 起服务端并一直跑下去。`on_ticket` 在拿到 ticket 后调用一次。
pub async fn serve(
    target: SocketAddr,
    on_ticket: impl FnOnce(&EndpointTicket) + Send + 'static,
) -> Result<()> {
    let endpoint = bind_endpoint().await?;
    let router = Router::builder(endpoint).accept(ALPN, Tunnel { target }).spawn();

    // 等拿到 home relay 再打印 ticket，否则 ticket 里没有可用的中继地址。
    // 纯直连模式没有中继可等，`online()` 会一直挂住，直接跳过。
    if !NO_RELAY.load(std::sync::atomic::Ordering::Relaxed) {
        router.endpoint().online().await;
    }
    let addr: EndpointAddr = router.endpoint().addr();
    let ticket = EndpointTicket::from(addr);
    info!("[serve] 目标: http://{target}");
    info!("[serve] endpoint id: {}", router.endpoint().id());
    on_ticket(&ticket);

    // Ctrl-C 或 SIGTERM 都优雅退出：桥是子进程管理器，停隧道发的是 SIGTERM。
    wait_shutdown().await;
    router.shutdown().await.ok();
    Ok(())
}

// ---------------------------------------------------------------- 客户端（拨号侧）

/// 起本地监听并把每个 TCP 连接翻成一条 iroh 双向流；永远不返回。
pub async fn dial(ticket: String, listen: SocketAddr) -> Result<()> {
    dial_with(ticket, listen, || {}).await
}

/// 同上，但监听真正就绪后调一次 `ready`（Android 侧用它决定何时开始自测）。
///
/// **连接复用**：整条隧道只建一条 iroh 连接（后台预热），所有本地 TCP 连接各开一条
/// 双向流复用这条连接——建连那 3–5 s 只付一次，之后每个请求只剩 RTT。
pub async fn dial_with(
    ticket: String,
    listen: SocketAddr,
    ready: impl FnOnce() + Send + 'static,
) -> Result<()> {
    // 先把本地端口听起来：早期连进来的请求先进内核 backlog 排队，等 iroh 就绪再服务。
    let listener = TcpListener::bind(listen).await?;

    // ticket 前缀 `norelay:` = 这次拨号也不走中继（纯直连实验）
    let mut ticket = ticket;
    if let Some(t) = ticket.strip_prefix("ap:") {
        use_ap_relay();
        ticket = t.to_string();
    }
    if let Some(t) = ticket.strip_prefix("norelay:") {
        disable_relay();
        ticket = t.to_string();
    }

    let endpoint = bind_endpoint().await?;
    if !NO_RELAY.load(std::sync::atomic::Ordering::Relaxed) {
        endpoint.online().await;
    }
    let addr = EndpointTicket::from_str(ticket.trim())
        .map_err(|e| anyhow::anyhow!("ticket 解析失败: {e}"))?
        .endpoint_addr()
        .clone();
    info!("[dial] 本地 http://{listen} -> iroh {}", addr.id);

    // 单连接槽位；None 表示还没建/已失效。
    let slot: Arc<Mutex<Option<Connection>>> = Arc::new(Mutex::new(None));

    // 预热：不等第一个请求，先开始建连（建连期间来的请求在 ensure_conn 里排队等同一个结果）。
    {
        let (ep, ad, slot) = (endpoint.clone(), addr.clone(), slot.clone());
        tokio::spawn(async move {
            if let Err(e) = ensure_conn(&ep, &ad, &slot).await {
                info!("[dial] 预热建连失败: {e:#}");
            }
        });
    }

    ready();

    let streams = Arc::new(AtomicU64::new(0));
    loop {
        let (tcp, peer) = match listener.accept().await {
            Ok(v) => v,
            Err(e) => {
                info!("[dial] accept 失败: {e}");
                break;
            }
        };
        let (ep, ad, slot, n) = (
            endpoint.clone(),
            addr.clone(),
            slot.clone(),
            streams.fetch_add(1, Ordering::Relaxed) + 1,
        );
        tokio::spawn(async move {
            let started = Instant::now();
            match stream_on(&ep, &ad, &slot, tcp).await {
                Ok((up, down)) => info!(
                    "[dial] 流#{n} {peer} 结束 up={up}B down={down}B {}ms",
                    started.elapsed().as_millis()
                ),
                Err(e) => info!("[dial] 流#{n} {peer} 失败: {e:#}"),
            }
        });
    }
    Ok(())
}

/// 拿可用的（或现建一条）iroh 连接。持锁建连，保证并发首请求只建一次。
async fn ensure_conn(
    ep: &Endpoint,
    addr: &EndpointAddr,
    slot: &Mutex<Option<Connection>>,
) -> Result<Connection> {
    let mut guard = slot.lock().await;
    if let Some(conn) = guard.as_ref() {
        if conn.close_reason().is_none() {
            return Ok(conn.clone());
        }
        info!("[dial] 旧连接已断({:?})，重建", conn.close_reason());
        *guard = None;
    }
    let t0 = Instant::now();
    let conn = ep
        .connect(addr.clone(), ALPN)
        .await
        .map_err(|e| anyhow::anyhow!("connect: {e}"))?;
    info!(
        "[dial] 建连完成 {}ms —— 之后所有流复用这条连接",
        t0.elapsed().as_millis()
    );
    print_path(&conn);
    // 预热：开一条空流立刻关掉。中继刚建连时对端可能还没把这条连接挂到 relay 上，
    // 首条真实流会卡住；走一条空流把路径坐实，后面请求就不用吃这个代价。
    if let Ok((mut warm, _recv)) = conn.open_bi().await {
        let _ = warm.write_all(b"").await;
        let _ = warm.finish();
    }
    *guard = Some(conn.clone());
    Ok(conn)
}

/// 一条本地 TCP ↔ 一条 iroh 双向流。
async fn stream_on(
    ep: &Endpoint,
    addr: &EndpointAddr,
    slot: &Mutex<Option<Connection>>,
    tcp: TcpStream,
) -> Result<(u64, u64)> {
    let conn = ensure_conn(ep, addr, slot).await?;
    let (send, recv) = match conn.open_bi().await {
        Ok(s) => s,
        Err(e) => {
            // 连接可能刚死（切网/超时）：清掉槽位重连一次再开流
            info!("[dial] open_bi 失败({e})，重连后重试");
            *slot.lock().await = None;
            let conn = ensure_conn(ep, addr, slot).await?;
            conn.open_bi()
                .await
                .map_err(|e| anyhow::anyhow!("open_bi: {e}"))?
        }
    };
    pipe_to_tcp_pair(tcp, send, recv).await
}

// ---------------------------------------------------------------- 自测

/// 不经外部 curl：直接从本地监听发一轮 HTTP，验证隧道通。
pub async fn selfcheck(listen: SocketAddr, path: &str) -> Result<()> {
    let t0 = Instant::now();
    let (status, body) = http_exchange(listen, "GET", path, b"").await?;
    info!(
        "[selfcheck] GET {path} -> {status}  {}B {}ms",
        body.len(),
        t0.elapsed().as_millis()
    );
    if !status.contains("200") {
        info!("[selfcheck] 响应体: {}", String::from_utf8_lossy(&body).chars().take(300).collect::<String>());
    }
    Ok(())
}

/// 完整自测：建连代价、串行复用、并发多流、1 MiB 往返、空闲后是否掉线。
pub async fn selftest(listen: SocketAddr) -> Result<()> {
    info!("[selftest] ① 首个请求（这次会付建连代价）");
    selfcheck(listen, "/health").await?;

    info!("[selftest] ② 串行 5 次（应复用同一条连接）");
    for i in 1..=5 {
        let t0 = Instant::now();
        let (status, body) = http_exchange(listen, "GET", "/health", b"").await?;
        info!(
            "[selftest] 串行#{i} {status} {}B {}ms",
            body.len(),
            t0.elapsed().as_millis()
        );
    }

    info!("[selftest] ③ 4 路并发（一条连接上的多条流）");
    let t0 = Instant::now();
    let mut hs = Vec::new();
    for _ in 0..4 {
        hs.push(tokio::spawn(async move {
            http_exchange(listen, "GET", "/health", b"").await
        }));
    }
    for h in hs {
        match h.await {
            Ok(Ok((status, body))) => info!("[selftest] 并发 {status} {}B", body.len()),
            Ok(Err(e)) => info!("[selftest] 并发失败: {e:#}"),
            Err(e) => info!("[selftest] 并发任务崩了: {e}"),
        }
    }
    info!("[selftest] 4 路并发总耗时 {}ms", t0.elapsed().as_millis());

    info!("[selftest] ④ 1 MiB 往返");
    let payload = vec![0xA5u8; 1024 * 1024];
    let t0 = Instant::now();
    let (status, body) = http_exchange(listen, "POST", "/api/v1/echo", &payload).await?;
    let resp = String::from_utf8_lossy(&body);
    info!(
        "[selftest] POST 1MiB -> {status}  {}ms  {}",
        t0.elapsed().as_millis(),
        resp.chars().take(160).collect::<String>()
    );
    let expect = hex(Sha256::digest(&payload));
    if !resp.contains(&expect) {
        anyhow::bail!("sha256 不匹配：期望 {expect}");
    }
    info!("[selftest] sha256 一致 ({})", &expect[..16]);

    info!("[selftest] ⑤ 空闲 15s 后再 GET（看连接会不会被回收）");
    tokio::time::sleep(Duration::from_secs(15)).await;
    let t0 = Instant::now();
    let (status, body) = http_exchange(listen, "GET", "/health", b"").await?;
    info!(
        "[selftest] 空闲后 GET {status} {}B {}ms",
        body.len(),
        t0.elapsed().as_millis()
    );
    Ok(())
}

async fn http_exchange(
    listen: SocketAddr,
    method: &str,
    path: &str,
    body: &[u8],
) -> Result<(String, Vec<u8>)> {
    let mut tcp = TcpStream::connect(listen).await?;
    tcp.set_nodelay(true).ok();
    let head = format!(
        "{method} {path} HTTP/1.1\r\nHost: self\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    tcp.write_all(head.as_bytes()).await?;
    if !body.is_empty() {
        tcp.write_all(body).await?;
    }
    let mut buf = Vec::new();
    let mut tmp = [0u8; 16384];
    loop {
        let n = tcp.read(&mut tmp).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
    }
    let text = String::from_utf8_lossy(&buf).to_string();
    let status = text.lines().next().unwrap_or("<空>").to_string();
    Ok((status, buf))
}

// ---------------------------------------------------------------- 管道

/// 服务端方向：iroh 流 <-> 新建的 TCP 连接。
async fn pipe_to_tcp(
    target: SocketAddr,
    send: iroh::endpoint::SendStream,
    recv: iroh::endpoint::RecvStream,
) -> Result<(u64, u64)> {
    let tcp = TcpStream::connect(target).await?;
    tcp.set_nodelay(true).ok();
    pipe_to_tcp_pair(tcp, send, recv).await
}

/// 双向搬运：TCP→iroh 与 iroh→TCP，各占一个任务；任一方向结束就半关闭对端。
async fn pipe_to_tcp_pair(
    tcp: TcpStream,
    mut send: iroh::endpoint::SendStream,
    mut recv: iroh::endpoint::RecvStream,
) -> Result<(u64, u64)> {
    let (mut tcp_r, mut tcp_w) = tcp.into_split();

    // copy 出错只可能是对端半关闭/取消（HTTP 的 Connection: close 很常见），
    // 按正常结束处理，别把收尾报成失败。
    let up = tokio::spawn(async move {
        let n = tokio::io::copy(&mut tcp_r, &mut send).await.unwrap_or(0);
        let _ = send.finish();
        Ok::<u64, std::io::Error>(n)
    });
    let down = tokio::spawn(async move {
        let n = tokio::io::copy(&mut recv, &mut tcp_w).await.unwrap_or(0);
        let _ = tcp_w.shutdown().await;
        Ok::<u64, std::io::Error>(n)
    });

    let up = up.await??;
    let down = down.await??;
    Ok((up, down))
}

/// 打洞结果：直连还是走中继，看路径类型。
pub fn print_path(conn: &Connection) {
    let paths = conn.paths();
    if paths.is_empty() {
        info!("  路径: （尚未建立）");
        return;
    }
    for p in paths.iter() {
        let kind = if p.is_relay() {
            "relay"
        } else if p.is_ip() {
            "direct"
        } else {
            "other"
        };
        info!("  路径: {kind} rtt={:?} {}", p.rtt(), p.remote_addr());
    }
}

// ---------------------------------------------------------------- Android 入口

/// Android 侧真正跑的逻辑：拨号 + 一轮自测，然后继续服务。
#[cfg(target_os = "android")]
pub async fn android_main(mut ticket: String) {
    // ticket 前缀 `probe:` = 只读探针；`probe2:<token>:` = 带令牌的真实会话探针
    let mut token: Option<String> = None;
    let probe_mode = ticket.starts_with("probe");
    if let Some(t) = ticket.strip_prefix("probe2:") {
        if let Some((tk, rest)) = t.split_once(':') {
            token = Some(tk.to_string());
            ticket = rest.to_string();
        }
    } else if let Some(t) = ticket.strip_prefix("probe:") {
        ticket = t.to_string();
    }
    let listen: SocketAddr = "127.0.0.1:3091".parse().unwrap();
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let bg = tokio::spawn(async move {
        if let Err(e) = dial_with(ticket, listen, move || {
            let _ = tx.send(());
        })
        .await
        {
            info!("[android] dial 失败: {e:#}");
        }
    });
    // 等监听真正就绪再自测（bind 前的 connect 会 ECONNREFUSED）
    let _ = rx.await;
    if let Some(tk) = token {
        info!("[android] 监听就绪，开始带令牌的真实会话探针");
        match probe_auth(listen, &tk).await {
            Ok(()) => info!("[android] 真实会话探针完成"),
            Err(e) => info!("[android] 真实会话探针失败: {e:#}"),
        }
    } else if probe_mode {
        info!("[android] 监听就绪，开始真桥探针");
        match probe(listen).await {
            Ok(()) => info!("[android] 真桥探针完成"),
            Err(e) => info!("[android] 真桥探针失败: {e:#}"),
        }
    } else {
        info!("[android] 监听就绪，开始自测");
        match selftest(listen).await {
            Ok(()) => info!("[android] 自测通过"),
            Err(e) => info!("[android] 自测失败: {e:#}"),
        }
    }
    let _ = bg.await;
}


/// 对真桥（dsh-remote-bridge :3090）做一轮只读探针，打印原始响应，供与直连结果逐字比对。
pub async fn probe(listen: SocketAddr) -> Result<()> {
    for (path, upgrade) in [
        ("/api/v1/healthz", false),
        ("/", false),
        ("/api/v1/bridge/health", false),
        ("/ws/mobile", true),
    ] {
        match probe_raw(listen, path, upgrade).await {
            Ok(raw) => {
                let mut lines = raw.lines();
                let status = lines.next().unwrap_or("<空>");
                let head: Vec<&str> = lines
                    .take_while(|l| !l.is_empty())
                    .filter(|l| {
                        let l = l.to_ascii_lowercase();
                        l.starts_with("content-type:")
                            || l.starts_with("server:")
                            || l.starts_with("content-length:")
                            || l.starts_with("www-authenticate:")
                            || l.starts_with("upgrade:")
                            || l.starts_with("sec-websocket")
                    })
                    .collect();
                let body: String = raw
                    .split("\r\n\r\n")
                    .nth(1)
                    .unwrap_or("")
                    .chars()
                    .take(150)
                    .collect();
                info!(
                    "[probe] {path} upgrade={upgrade} -> {status} | {} | body={body}",
                    head.join(" ; ")
                );
            }
            Err(e) => info!("[probe] {path} 失败: {e:#}"),
        }
    }
    Ok(())
}

async fn probe_raw(listen: SocketAddr, path: &str, upgrade: bool) -> Result<String> {
    let mut tcp = TcpStream::connect(listen).await?;
    tcp.set_nodelay(true).ok();
    let extra = if upgrade {
        "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Protocol: dsh-mobile-v1\r\n"
    } else {
        ""
    };
    let req = format!("GET {path} HTTP/1.1\r\nHost: self\r\n{extra}Connection-Close: 1\r\n\r\n");
    let req = req.replace("Connection-Close: 1\r\n", "");
    tcp.write_all(req.as_bytes()).await?;
    let mut buf = Vec::new();
    let mut tmp = [0u8; 8192];
    let read = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            match tcp.read(&mut tmp).await {
                Ok(0) => break,
                Ok(n) => {
                    buf.extend_from_slice(&tmp[..n]);
                    if buf.len() > 16384 {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    })
    .await;
    if read.is_err() {
        info!("[probe] (读超时，已收 {}B)", buf.len());
    }
    Ok(String::from_utf8_lossy(&buf).to_string())
}


/// 带设备令牌的真实会话探针：REST + WS（`dsh-mobile-v1` + `dsh-auth.<token>`）。
pub async fn probe_auth(listen: SocketAddr, token: &str) -> Result<()> {
    let (status, body) = http_with_auth(listen, "/api/v1/devices/self", token).await?;
    info!("[probe2] GET /api/v1/devices/self -> {status} | {}", snippet(&body, 140));

    let t0 = Instant::now();
    let (status, body) = http_with_auth(listen, "/api/v1/chat/sessions", token).await?;
    info!(
        "[probe2] GET /api/v1/chat/sessions -> {status} | {}B | {}ms | {}",
        body.len(),
        t0.elapsed().as_millis(),
        snippet(&body, 160)
    );

    let ws = websocket_probe(listen, "/ws/mobile", token).await?;
    info!("[probe2] WS /ws/mobile -> {ws}");
    Ok(())
}

fn snippet(bytes: &[u8], max: usize) -> String {
    String::from_utf8_lossy(bytes).chars().take(max).collect()
}

async fn http_with_auth(listen: SocketAddr, path: &str, token: &str) -> Result<(String, Vec<u8>)> {
    let mut tcp = TcpStream::connect(listen).await?;
    tcp.set_nodelay(true).ok();
    let req = format!(
        "GET {path} HTTP/1.1\r\nHost: self\r\nAuthorization: Bearer {token}\r\nConnection: close\r\n\r\n"
    );
    tcp.write_all(req.as_bytes()).await?;
    let mut buf = Vec::new();
    let mut tmp = [0u8; 16384];
    let read = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            match tcp.read(&mut tmp).await {
                Ok(0) => break,
                Ok(n) => {
                    buf.extend_from_slice(&tmp[..n]);
                    if buf.len() > 65536 {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    })
    .await;
    if read.is_err() {
        info!("[probe2] (读超时，已收 {}B)", buf.len());
    }
    let status = String::from_utf8_lossy(&buf)
        .lines()
        .next()
        .unwrap_or("<空>")
        .to_string();
    let body = buf
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map(|i| buf[i + 4..].to_vec())
        .unwrap_or_default();
    Ok((status, body))
}

/// 最小 WS 客户端：握手后读服务端帧（服务端帧不带掩码），把前几帧的 opcode/长度/正文报出来。
async fn websocket_probe(listen: SocketAddr, path: &str, token: &str) -> Result<String> {
    let mut tcp = TcpStream::connect(listen).await?;
    tcp.set_nodelay(true).ok();
    let req = format!(
        "GET {path} HTTP/1.1\r\nHost: self\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\
         Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
         Sec-WebSocket-Protocol: dsh-mobile-v1, dsh-auth.{token}\r\n\r\n"
    );
    tcp.write_all(req.as_bytes()).await?;

    let mut buf = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(6);
    let mut frames: Vec<String> = Vec::new();
    let mut header_end: Option<usize> = None;
    let mut consumed = 0usize;
    while Instant::now() < deadline && frames.len() < 3 {
        let mut tmp = [0u8; 8192];
        let read = tokio::time::timeout(Duration::from_millis(1200), tcp.read(&mut tmp)).await;
        match read {
            Ok(Ok(0)) => break,
            Ok(Ok(n)) => buf.extend_from_slice(&tmp[..n]),
            _ => {
                if !frames.is_empty() {
                    break;
                }
                continue;
            }
        }
        if header_end.is_none() {
            if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                header_end = Some(i + 4);
                consumed = i + 4;
                let head = String::from_utf8_lossy(&buf[..i]).to_string();
                let status = head.lines().next().unwrap_or("").to_string();
                frames.push(format!("握手[{status}]"));
            }
        }
        if let Some(_) = header_end {
            // 解析帧
            loop {
                if consumed + 2 > buf.len() {
                    break;
                }
                let b1 = buf[consumed + 1];
                let masked = b1 & 0x80 != 0;
                let mut len = (b1 & 0x7f) as usize;
                let mut pos = consumed + 2;
                if len == 126 {
                    if pos + 2 > buf.len() {
                        break;
                    }
                    len = u16::from_be_bytes([buf[pos], buf[pos + 1]]) as usize;
                    pos += 2;
                } else if len == 127 {
                    if pos + 8 > buf.len() {
                        break;
                    }
                    let mut v = [0u8; 8];
                    v.copy_from_slice(&buf[pos..pos + 8]);
                    len = u64::from_be_bytes(v) as usize;
                    pos += 8;
                }
                if masked {
                    pos += 4;
                }
                if pos + len > buf.len() {
                    break;
                }
                let opcode = buf[consumed] & 0x0f;
                let payload = &buf[pos..pos + len];
                frames.push(match opcode {
                    1 => format!("文本{}B: {}", len, snippet(payload, 200)),
                    2 => format!("二进制{}B", len),
                    8 => format!("关闭{}B: {}", len, snippet(payload, 60)),
                    9 => format!("ping{}B", len),
                    _ => format!("op{opcode} {}B", len),
                });
                consumed = pos + len;
                if opcode == 8 {
                    return Ok(frames.join(" | "));
                }
            }
        }
    }
    if frames.is_empty() {
        Ok("没有收到任何帧".into())
    } else {
        Ok(frames.join(" | "))
    }
}

fn hex(bytes: impl AsRef<[u8]>) -> String {
    bytes.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}
