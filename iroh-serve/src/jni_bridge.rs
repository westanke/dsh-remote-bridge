//! dsh-Chat 用的 JNI 入口：在 **App 进程内** 起隧道。
//!
//! 为什么不是子进程：iroh 依赖 netdev / n0-dns-resolver，两者在 Android 上要通过
//! JNI 拿 Application context。纯可执行文件（哪怕由 App `Process.start` 拉起）没有
//! JVM，netdev 枚举网卡时必然 panic（`android context was not initialized`），
//! 表现出来就是「侧车在跑、本地端口在听，但连接永远建不起来」。
//! 所以正式路径改为：Kotlin `System.loadLibrary("iroh_bridge")` → 这里注入
//! ndk-context → 在本进程的后台线程里跑 `dial_with`。

use std::os::raw::c_void;
use std::panic::AssertUnwindSafe;
use std::sync::Once;

use jni::{
    JNIEnv,
    objects::{JClass, JObject, JString},
    sys::jint,
};

/// 只在第一次调用时注入 ndk-context（重复注入会 panic，见下）。
static INIT: Once = Once::new();

/// Kotlin `IrohBridge.startNative(...)`：返回 0 = 已开始建连，负数 = 失败。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_dsh_dshchat_IrohBridge_startNative<'l>(
    mut env: JNIEnv<'l>,
    _class: JClass<'l>,
    ctx: JObject<'l>,
    ticket: JString<'l>,
    relay_mode: JString<'l>,
    relay_url: JString<'l>,
    port: jint,
) -> jint {
    // 绝不让 panic 穿过 `extern "system"`：那会 abort 整个 App。
    let outcome = std::panic::catch_unwind(AssertUnwindSafe(|| unsafe {
        start(&mut env, &ctx, &ticket, &relay_mode, &relay_url, port)
    }));
    let result = match outcome {
        Ok(r) => r,
        Err(_) => Err("native panic（见 logcat 的 Rust backtrace）".to_string()),
    };
    match result {
        Ok(()) => 0,
        Err(e) => {
            crate::info!("[jni] 启动失败: {e}");
            -1
        }
    }
}

unsafe fn start(
    env: &mut JNIEnv,
    ctx: &JObject,
    ticket: &JString,
    relay_mode: &JString,
    relay_url: &JString,
    port: jint,
) -> Result<(), String> {
    let ticket: String = env.get_string(ticket).map_err(|e| e.to_string())?.into();
    let mode: String = env.get_string(relay_mode).map_err(|e| e.to_string())?.into();
    let url: String = env.get_string(relay_url).map_err(|e| e.to_string())?.into();

    // JavaVM* 与 Application context 交给 ndk-context（netdev / DNS 解析都要）。
    // `ndk_context::initialize_android_context` 内部 `assert!(previous.is_none())`，
    // 第二次调用会 panic（→ abort），所以只注入一次；之后的启动复用同一套 context。
    let vm = env.get_java_vm().map_err(|e| e.to_string())?;
    let vm_ptr = vm.get_java_vm_pointer() as *mut c_void;
    let ctx_ptr = ctx.as_raw() as *mut c_void;
    let mut init_error: Option<String> = None;
    INIT.call_once(|| {
        match env.new_global_ref(ctx) {
            Ok(global) => {
                let gptr = global.as_obj().as_raw() as *mut c_void;
                // 全局引用故意泄漏：隧道活多久就要它活多久（不能只存裸指针，会被 GC 回收）。
                std::mem::forget(global);
                unsafe { ndk_context::initialize_android_context(vm_ptr, gptr) };
            }
            Err(e) => init_error = Some(e.to_string()),
        }
    });
    if let Some(e) = init_error {
        return Err(format!("注入 Android context 失败: {e}"));
    }
    let _ = ctx_ptr;

    match mode.as_str() {
        "off" => crate::disable_relay(),
        "custom" => crate::set_relay_mode(&format!("custom:{url}"))?,
        _ => crate::use_ap_relay(),
    }

    let listen = std::net::SocketAddr::from(([127, 0, 0, 1], port as u16));
    crate::info!("[jni] 启动隧道 127.0.0.1:{port}（relay={mode}）");
    std::thread::Builder::new()
        .name("iroh-tunnel".into())
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
            {
                Ok(rt) => rt,
                Err(e) => {
                    crate::info!("[jni] runtime 建不起来: {e}");
                    return;
                }
            };
            if let Err(e) = rt.block_on(crate::dial_with(ticket, listen, || {})) {
                crate::info!("[jni] 隧道结束: {e:#}");
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}
