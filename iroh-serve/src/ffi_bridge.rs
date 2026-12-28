//! 鸿蒙（OpenHarmony）与 iOS 的 C ABI 入口：在 **App 进程内** 起隧道。
//!
//! 为什么不是子进程：鸿蒙与 iOS 的应用沙箱都不允许 fork+exec 自带可执行文件。
//! 鸿蒙上 Flutter 侧用 `dart:ffi` 直接 `DynamicLibrary.open` 加载 `.so` 调
//! [`iroh_serve_start`]；iOS 上静态链接进 Runner.app，用 `DynamicLibrary.process()`
//! 调同一符号。两者都不需要 Android 那种 JNI/Application context（netdev 走标准
//! socket / ifaddrs），所以一条纯 C ABI 就够。
//!
//! 与 JNI 版本的差别只有「怎么拿参数」：那边从 `JString` 取，这边从 `*const c_char`。
//! 建连、中继模式、后台线程、日志逻辑两边共用 `lib.rs` 的同一套实现。

use std::{
    ffi::{CStr, c_char},
    panic::AssertUnwindSafe,
};

/// Kotlin/ArkTS 侧的返回值约定：0 = 已开始建连，负数 = 失败。
pub const OK: i32 = 0;
pub const ERR_START: i32 = -2;

unsafe fn read_string(ptr: *const c_char, what: &str) -> Result<String, String> {
    if ptr.is_null() {
        return Err(format!("{what} 是空指针"));
    }
    // SAFETY: 调用方保证指针在本函数调用期间有效（Dart 侧从 Utf8 分配，调用后释放）。
    unsafe { CStr::from_ptr(ptr) }
        .to_str()
        .map(str::to_string)
        .map_err(|e| format!("{what} 不是合法 UTF-8: {e}"))
}

/// 启动隧道（非阻塞：建连与本地监听都在后台线程里）。
///
/// `listen_port` 由 Dart 侧先选好（0 会让系统挑端口，而 Dart 拿不到实际值 —— 与
/// 桌面 sidecar 的 `--listen 127.0.0.1:<port>` 同一口径）。
///
/// # Safety
///
/// 三个字符串指针必须指向以 `\0` 结尾的合法 UTF-8，且在调用返回前保持有效。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn iroh_serve_start(
    ticket: *const c_char,
    relay_mode: *const c_char,
    relay_url: *const c_char,
    listen_port: u16,
) -> i32 {
    // 绝不让 panic 穿过 `extern "C"`：那会 abort 整个 App。
    let outcome = std::panic::catch_unwind(AssertUnwindSafe(|| unsafe {
        start(ticket, relay_mode, relay_url, listen_port)
    }));
    match outcome {
        Ok(Ok(())) => OK,
        Ok(Err(e)) => {
            crate::info!("[ffi] 启动失败: {e}");
            ERR_START
        }
        Err(_) => {
            crate::info!("[ffi] 原生 panic（见 hilog）");
            ERR_START
        }
    }
}

unsafe fn start(
    ticket: *const c_char,
    relay_mode: *const c_char,
    relay_url: *const c_char,
    listen_port: u16,
) -> Result<(), String> {
    let ticket = unsafe { read_string(ticket, "ticket") }?;
    let mode = unsafe { read_string(relay_mode, "relayMode") }.unwrap_or_else(|_| "ap".to_string());
    let url = unsafe { read_string(relay_url, "relayUrl") }.unwrap_or_default();
    if ticket.trim().is_empty() {
        return Err("ticket 为空".to_string());
    }

    match mode.as_str() {
        "off" => crate::disable_relay(),
        "custom" => crate::set_relay_mode(&format!("custom:{url}"))?,
        _ => crate::use_ap_relay(),
    }

    let listen = std::net::SocketAddr::from(([127, 0, 0, 1], listen_port));
    crate::info!("[ffi] 启动隧道 127.0.0.1:{listen_port}（relay={mode}）");
    std::thread::Builder::new()
        .name("iroh-tunnel".into())
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
            {
                Ok(rt) => rt,
                Err(e) => {
                    crate::info!("[ffi] runtime 建不起来: {e}");
                    return;
                }
            };
            match rt.block_on(crate::dial_with(ticket, listen, || {})) {
                Ok(()) => crate::info!("[ffi] 隧道正常结束"),
                Err(e) => crate::info!("[ffi] 隧道结束: {e:#}"),
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 版本号（Dart 侧启动时读一次，日志里带上，方便判断装的是不是旧库）。
#[unsafe(no_mangle)]
pub extern "C" fn iroh_serve_abi_version() -> u32 {
    1
}
