//! Android 宿主：把 App 的 Java 上下文交给 iroh 依赖（netdev / n0-dns-resolver 都要它），
//! 然后在本进程里跑隧道 + 一轮自测。
//!
//! 关键点：**纯 shell 进程（adb push 上去直接跑）一定 panic**——
//! `netdev` 枚举网卡、`n0-dns-resolver` 读 DNS 都要通过 JNI 调 Java 侧 API，
//! 没有 JVM/Application context 就是 `android context was not initialized`。
//! 所以这里由 Activity 主动把 context 交进来。

use std::os::raw::c_void;

use jni::{
    JNIEnv,
    objects::{JObject, JString},
    sys::jint,
};

/// Activity 里 `native void runTest(String ticket)` 的实现。
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_example_tunneltest_MainActivity_runTest<'local>(
    mut env: JNIEnv<'local>,
    this: JObject<'local>,
    ticket: JString<'local>,
) -> jint {
    match unsafe { run_test(&mut env, &this, &ticket) } {
        Ok(()) => 0,
        Err(e) => {
            crate::info!("[android] 初始化失败: {e}");
            -1
        }
    }
}

fn describe(env: &mut JNIEnv, what: &str) {
    if env.exception_check().unwrap_or(false) {
        crate::info!("[android] {what} 时 Java 抛异常：");
        let _ = env.exception_describe();
        let _ = env.exception_clear();
    }
}

unsafe fn run_test(env: &mut JNIEnv, this: &JObject, ticket: &JString) -> Result<(), String> {
    let ticket: String = env.get_string(ticket).map_err(|e| e.to_string())?.into();
    describe(env, "get_string");

    // JavaVM* 交给 ndk-context
    let vm = env.get_java_vm().map_err(|e| e.to_string())?;
    let vm_ptr = vm.get_java_vm_pointer() as *mut c_void;

    // Application context 必须是全局引用，否则被 GC 掉后 netdev 会崩
    let ctx_local = env
        .call_method(this, "getApplicationContext", "()Landroid/content/Context;", &[])
        .map_err(|e| e.to_string())?
        .l()
        .map_err(|e| e.to_string())?;
    let ctx_global = env
        .new_global_ref(&ctx_local)
        .map_err(|e| e.to_string())?;
    let ctx_ptr = ctx_global.as_obj().as_raw() as *mut c_void;
    std::mem::forget(ctx_global);

    ndk_context::initialize_android_context(vm_ptr, ctx_ptr);
    crate::info!("[android] ndk context 已注入，开始拨号");

    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
            Ok(rt) => rt,
            Err(e) => {
                crate::info!("[android] runtime 建不起来: {e}");
                return;
            }
        };
        rt.block_on(crate::android_main(ticket));
    });
    Ok(())
}
