//! 命令行入口。
//!
//!   iroh-serve serve --target 127.0.0.1:3090
//!   iroh-serve dial  --ticket <serve 打印的 ticket> --listen 127.0.0.1:3091 [--selfcheck[=/path] | --selftest]
//!
//! 之后访问 http://127.0.0.1:3091/ 等价于访问 127.0.0.1:3090。

use anyhow::{Context, Result};
use iroh_serve::{dial, dial_with, probe, probe_auth, selfcheck, selftest, serve};

#[tokio::main]
async fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // 中继模式是全局开关，serve / dial 都认，所以先于子命令解析。
    // 优先级：--relay-mode <auto|ap|off|custom:URL> > --relay-url <URL> > --no-relay / --ap-relay。
    if args.iter().any(|a| a == "--no-relay") {
        iroh_serve::disable_relay();
    }
    if args.iter().any(|a| a == "--ap-relay") {
        iroh_serve::use_ap_relay();
    }
    if let Some(i) = args.iter().position(|a| a == "--relay-url") {
        let url = args.get(i + 1).context("--relay-url 需要地址")?.clone();
        iroh_serve::set_relay_mode(&format!("custom:{url}")).map_err(|e| anyhow::anyhow!(e))?;
    }
    if let Some(i) = args.iter().position(|a| a == "--relay-mode") {
        let mode = args.get(i + 1).context("--relay-mode 需要模式")?.clone();
        iroh_serve::set_relay_mode(&mode).map_err(|e| anyhow::anyhow!(e))?;
    }
    match args.first().map(String::as_str) {
        Some("serve") => {
            let target = flag(&args, "--target").unwrap_or_else(|| "127.0.0.1:3090".into());
            serve(target.parse()?, |ticket| println!("TICKET={ticket}")).await
        }
        Some("dial") => {
            let ticket = flag(&args, "--ticket").context("missing --ticket")?;
            let listen = flag(&args, "--listen").unwrap_or_else(|| "127.0.0.1:3091".into());
            // --selfcheck[=/path]：起监听后自己从本地发一个 GET 走完隧道再退出
            // （设备上没有 curl 时用它自测）
            let listen = listen.parse()?;
            if let Some(i) = args.iter().position(|a| a == "--probe-auth") {
                let token = args.get(i + 1).context("--probe-auth 需要 token")?.clone();
                let (tx, rx) = tokio::sync::oneshot::channel::<()>();
                let bg = tokio::spawn(dial_with(ticket, listen, move || {
                    let _ = tx.send(());
                }));
                rx.await.context("dial 提前退出了")?;
                let r = probe_auth(listen, &token).await;
                bg.abort();
                return r;
            }
            if args.iter().any(|a| a == "--probe") {
                let (tx, rx) = tokio::sync::oneshot::channel::<()>();
                let bg = tokio::spawn(dial_with(ticket, listen, move || {
                    let _ = tx.send(());
                }));
                rx.await.context("dial 提前退出了")?;
                let r = probe(listen).await;
                bg.abort();
                return r;
            }
            if args.iter().any(|a| a == "--selftest") {
                let (tx, rx) = tokio::sync::oneshot::channel::<()>();
                let bg = tokio::spawn(dial_with(ticket, listen, move || {
                    let _ = tx.send(());
                }));
                rx.await.context("dial 提前退出了")?;
                let r = selftest(listen).await;
                bg.abort();
                return r;
            }
            let selfcheck_path = args
                .iter()
                .find(|a| a.starts_with("--selfcheck"))
                .map(|a| a.strip_prefix("--selfcheck=").unwrap_or("/health").to_string());
            match selfcheck_path {
                Some(path) => {
                    let bg = tokio::spawn(dial(ticket, listen));
                    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                    let r = selfcheck(listen, &path).await;
                    bg.abort();
                    r
                }
                None => dial(ticket, listen).await,
            }
        }
        _ => {
            eprintln!("usage: iroh-serve serve [--target 127.0.0.1:3090]");
            eprintln!("       iroh-serve dial --ticket <TICKET> [--listen 127.0.0.1:3091] [--selfcheck]");
            std::process::exit(2)
        }
    }
}

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1))
        .cloned()
}
