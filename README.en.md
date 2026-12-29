# dsh-remote-bridge

<p align="center">
  <strong>You left the house. The desktop is still locked. Take out your phone and keep using that machine.</strong><br>
  Control DeepSeek Harness from your phone: follow sessions, keep chatting, tap approvals and manage files — no public IP or port forwarding needed.<br>
  Install this plugin plus <a href="https://github.com/westanke/dsh-Chat">dsh-Chat</a>;
  your chats, sessions and files stay on your own computer.
</p>

<p align="center">
  <img src="assets/promo-16x9.en.png" alt="dsh-remote-bridge: the Phone settings panel (three cards in the main list plus an Advanced settings group)" width="100%">
</p>

<p align="center">
  <code>dsh plugin --profile web add dsh-remote-bridge</code>
</p>

<p align="center">
  <a href="https://github.com/westanke/dsh-Chat/releases"><img alt="Android / iOS / HarmonyOS" src="https://img.shields.io/badge/dsh--Chat-Android%20%7C%20iOS%20%7C%20HarmonyOS-087f8c?style=for-the-badge"></a>
  <a href="https://gitee.com/westanke/dsh-Chat/releases"><img alt="Gitee mirror" src="https://img.shields.io/badge/Gitee-CN%20mirror-2da44e?style=for-the-badge"></a>
  <a href="./docs/landing.html"><img alt="Landing page" src="https://img.shields.io/badge/Overview-Landing%20page-1f2328?style=for-the-badge"></a>
</p>

<p align="center">
  <img src="assets/app-qr-chat-github.png" alt="Scan to download dsh-Chat from GitHub Releases" width="110">
  <img src="assets/app-qr-chat-gitee.png" alt="Scan to download dsh-Chat from Gitee Releases" width="110">
</p>

<p align="center">
  This repo is the desktop plugin; get the phone app <strong><a href="https://github.com/westanke/dsh-Chat">dsh-Chat</a></strong> (scan or tap the badges above — both Releases links always point to the latest build).
</p>

<p align="center">
  <a href="./README.md">中文</a> ·
  <img alt="Version" src="https://img.shields.io/badge/version-v4.5.2-087f8c">
  <img alt="DSH plugin" src="https://img.shields.io/badge/DeepSeek_Harness-plugin-1f2328">
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-586069">
  <img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-2da44e">
</p>

`dsh-remote-bridge` is the phone remote-control plugin for DeepSeek Harness (DSH): follow sessions, keep chatting, tap approvals and manage files from your phone — no public IP and no router port forwarding. Direct over the same network; over a relay or iroh / Cloudflare / Huawei DevBridge tunnel when you are away; your data stays on your own machine. Pair it with `dsh-Chat` ([GitHub](https://github.com/westanke/dsh-Chat) · [Gitee](https://gitee.com/westanke/dsh-Chat), Android / iOS / HarmonyOS); the **📱 Phone settings** panel inside DSH settings manages pairing, devices and tunnels.

Under the hood, it translates DSH's private remote protocol into two device protocol surfaces: `/ws/mobile` bidirectional frames (primary; every new capability lands here) and versioned REST `/api/v1` (legacy: frozen, shrink-only, being retired).

Remote access is **off by default** — until you enable it, the plugin listens on loopback only, so installing it never exposes the machine to the LAN by itself. Prebuilt packages run on Windows, macOS and Linux without compiling on the target server.

## Quick install

### Requirements

- A working DeepSeek Harness WebUI installation
- DSH kernel **`>=0.3.0-rc.1`** (0.3.0-rc.1 moved the model catalog from the `session` namespace to `models` and from `SessionController` to `modelController` — a breaking change; **deployments still below `0.3.0-rc.1` should stay on bridge `2.28.0`**. Kernel `0.4.0` multi-directory workspace environments, session content search and history paging changes are handled; the `0.4.0-rc.1` baseline is supported). `package.json` declares the same range under `engines.dsh`; the kernel resolves it with semver and only **disables** the plugin when unmet (the host process keeps running), with the user able to grant an exact-version exemption as the kernel suggests.
- Node.js `^22.19.0` or `>=24.0.0`
- Port `3090`, or another available port

Run as the same operating-system user that runs DSH WebUI. **The npm package name is recommended** — all three routes install the same build:

```sh
# 1. npm package name (recommended: a prebuilt tarball, so pnpm never asks to approve a build)
dsh plugin --profile web add dsh-remote-bridge

# ...or point at the mainland-China mirror
dsh plugin --profile web add dsh-remote-bridge --registry https://registry.npmmirror.com

# 2. tarball from the GitHub release (replace <ver> with the latest tag on Releases; never hard-code it)
dsh plugin --profile web add https://github.com/westanke/dsh-remote-bridge/releases/download/v<ver>/dsh-remote-bridge-v<ver>.tgz

# 3. tarball from the Gitee release (faster from mainland China)
dsh plugin --profile web add https://gitee.com/westanke/dsh-remote-bridge/releases/download/v<ver>/dsh-remote-bridge-v<ver>.tgz

npx @deepseek-ai/dsh web
```

> `dsh plugin add` is a thin wrapper over `pnpm add`, so pnpm options such as `--registry` work directly.
> This README is shared verbatim by GitHub and Gitee, so any address that must carry a hostname (the install commands, release downloads) lists both hosts. Relative links follow the site you are reading on, but `/releases/download/...` has no relative form. The npm package name is the same as the GitHub repository, so it reads identically on both hosts.

Restart DSH after installation, then open settings — the section is titled **📱 Phone settings**. It is settings-only and contains **no file tree**; the desktop no longer offers a UI for browsing or editing files (the standalone page `/dsh-workspace` was deleted in 2.2.0, see the [history doc](./docs/project/HISTORY.md)) — use the phone app, or ask the agent to use its tools in a conversation.

## First connection

1. Open DSH settings and go to **Phone settings** (it lands on **Remote** expanded).
2. Under **Advanced settings → Roots**, confirm the current DSH workspace is registered as the default root; add more directories if needed.
3. Under **Remote**, enter the bind IP and port, and save them.
4. Select **Enable and create pairing**, then enter the ten-minute one-time code in the app.
5. Pairing grants full access: the phone app can browse and edit files under **all registered roots** without per-device scope or root selection.
6. To avoid copying addresses by hand, turn on the **Gitee rendezvous** service in the **Public services** card (next section); then use **Fetch address with Gitee account** on the phone.

Remote access requires at least one registered root. Installing the plugin does not expose it to the LAN; it listens on loopback until a local administrator enables remote access.

## What you can do

### Desktop settings panel

The entry lives in DSH settings under the title **Phone settings**. It renders three cards in the main list plus an **Advanced settings** group, inline — no pop-up — landing on **Remote** expanded:

| Section | Purpose |
| --- | --- |
| Roots (Advanced) | Add or remove registered root directories and set display labels. The current DSH workspace is registered automatically as a **default root** — it cannot be removed, but it stays fully accessible |
| Remote | Set bind IP/port, pick an address range (LAN / WAN+private net / tunnel+IPv6 / everything), enable remote access, and create pairing codes — the addresses appear right under the code |
| Public services | Top to bottom: **Gitee rendezvous**, **Cloudflare Quick tunnel**, **iroh tunnel**; each tunnel has its own **enable** checkbox and starts as soon as it is checked; rendezvous reports only the channels you enabled |
| Devices | Inspect paired devices (name / platform / model / last seen), rename or revoke them; the dsh-Chat Gitee / GitHub download QR codes sit at the bottom |

![Phone settings — the Roots card, open by default](assets/screenshots/panel-roots.png)

### Remote access channels

- **LAN**: direct over the same network; the candidate list filters by the address family actually bound and IPv6 URLs get brackets.
- **Cloudflare Quick tunnel**: opens a public entry with one command; the hostname is temporary and changes on restart.
- **iroh tunnel (experimental)**: the bridge and the phone each run an iroh endpoint and hole-punch over QUIC, falling back to a relay; suited to carrier-grade NAT with no public IPv6.
- **Gitee rendezvous**: encrypts the reachable addresses plus a one-shot config into your own private Gitee repository; the phone reads it back with the same account and follows address changes. The store only ever sees ciphertext. Multiple bridges on one account are listed separately.
- **Huawei DevBridge**: available when you need that channel; configured in the panel.

### What the phone app can do

`dsh-Chat` covers: list, create, rename, fork and archive sessions; read messages, stream body and thinking, steer or cancel a run; view TODOs, slash commands, permission mode and pending approvals; choose Agent, model and reasoning effort; view or edit model providers; manage files and trash under registered roots; hand off images sent from the phone for desktop viewing.

### Clients

- **[dsh-Chat](https://github.com/westanke/dsh-Chat) ([Gitee](https://gitee.com/westanke/dsh-Chat))** — Flutter (`app/`, Android / iOS / HarmonyOS Flutter-OH from one codebase, currently v3.4.x). It targets bridge ≥ 2.10.0 (protocol v3, `dsh-mobile-v1` subprotocol) and uses the full-access model since 3.0.
- **[dsh-companion](https://github.com/westanke/dsh-companion) ([Gitee](https://gitee.com/westanke/dsh-companion))** — the Android client; **no longer maintained or updated**, kept for historical reference only.
- **The "Access" panel inside dsh-Go (v2.15.0 onwards)** — a read-only dashboard: remote-access state, port, LAN address, Cloudflare tunnel, registered root count and paired device list. Its only action is "copy access info"; write operations stay in the loopback admin surface in the WebUI.

Download pages (same targets as the QR codes):

- dsh-Chat: <https://github.com/westanke/dsh-Chat/releases> · <https://gitee.com/westanke/dsh-Chat/releases>
- dsh-companion: <https://github.com/westanke/dsh-companion/releases> · <https://gitee.com/westanke/dsh-companion/releases> (**no longer maintained; archive only**)

### `/remote` from a chat window

When you are away and the tunnel is not running, any client with a command bar (e.g. `@xmanrui/dsh-im`) can run `/remote` (start only — no stop, no config changes, no file reads; the IM bot must be in allowlist mode with only you on it):

```
/remote [lan|wan|all]              # turn the listener on (starts it if needed) + a one-time pairing code
/remote off                        # close remote access, back to loopback only
/remote tunnel [lan|wan|tun|all]   # open a Cloudflare tunnel + the `addresses#code` line
/remote iroh                       # read-only: iroh switch / running state / relay / first ticket line
```

A bare range (`lan` / `wan` / `all`) only trims which addresses come back and never starts cloudflared; write `/remote tunnel …` to open a tunnel. The reply is one line: candidate list on the left, a 10-digit single-use pairing code on the right. Paste it into the app's import box. See the [`/remote` notes in HISTORY.md](./docs/project/HISTORY.md#remote-命令范围说明历史).

## Remote access and security

The default remote target is `:::3090` (`::` with `IPV6_V6ONLY=0`, so IPv4 and IPv6 share one listener; only loopback uses `127.0.0.1`), port 3090; both are configurable. Historical `0.0.0.0` values migrate to `::` at startup — **`0.0.0.0` is not dual-stack**.

HTTP is supported and TLS is not mandatory. **Plain HTTP sends device tokens, chat and file content in clear text.** On public or untrusted networks use HTTPS through Caddy/Nginx, a VPN, Tailscale/WireGuard, or an SSH tunnel or trusted tunnel.

The following controls remain active over both HTTP and HTTPS:

- ten-minute, single-use pairing codes; 256-bit device tokens stored server-side only as digests;
- since 3.0, pairing grants full access to every registered root (no per-device scopes or root grants); revoking a device revokes its token immediately;
- separate rate limits for pairing, authentication failures, and normal requests;
- newly registered roots are immediately visible to all paired devices;
- provider `baseURL` changes are limited to public http(s) destinations, and moving a provider that already stores a credential to a new host also requires a fresh API key (a credential boundary, not just SSRF).

Only a loopback client may add roots, rename or revoke devices, create pairing codes, configure the listener, or permanently purge trash.

Local model services (ollama / LM Studio) on private addresses are rejected by default; allow them explicitly via `allowPrivateProviderHosts` (exact `host` or `host:port` only — no CIDR). See [SECURITY.md](docs/project/SECURITY.md).

## Path boundary

External requests use `rootId + relativePath`, never an absolute server path.

- Wire paths use `/`.
- Absolute paths, drive letters, UNC paths, backslashes, null bytes, and `.` or `..` segments are rejected.
- Every operation checks path segments for symlinks, junctions, and reparse points.
- Deleting a final link removes the link itself without traversing its target.
- Save temp files are placed beside the destination to avoid cross-device replacement failures.

Removing a DSH workspace removes only its WebUI registration. Directories, files, and session logs remain. Archiving a session hides it from the default list while preserving its log.

## Public API (two protocol surfaces)

**The primary surface is WebSocket frames** — every new capability lands only here, and REST is shrink-only:

```text
ws://HOST:PORT/ws/mobile
```

Handshake subprotocol `dsh-mobile-v1` (plus `dsh-pair.<code>` when pairing for the first time, then `dsh-auth.<token>` or `Authorization: Bearer`). Clients send `{type:…}`, the server replies `{kind:…}`, and `hello` arrives on connect with the capability bits. Frames and semantics: [API.md, mobile gateway](./docs/project/API.md#移动端网关-websocket-wsmobile). `dshrb-v1` opens the generic kernel-call surface (`kernel-call`).

**REST is legacy**: frozen, shrink-only. 3.0.0 removed 52 deprecated or frame-replaced operations, and 4.5.x removed `GET /roots`, `GET /roots/resolve`, `GET /debug/host-services`, `/trash` and `/settings/plugins` (replaced by the `roots-list`, `root-resolve`, `host-diagnostics`, `trash-list`/`trash-restore` frames and the plugin frames / `kernel-call`). See [API.md's protocol-surface section](./docs/project/API.md#协议面状态与弃用表2026-11-20-起).

REST base URL `http://HOST:PORT/api/v1`; every request except health and pairing exchange uses `Authorization: Bearer DEVICE_TOKEN`. Only 7 paths remain:

| Endpoint | Purpose |
| --- | --- |
| `GET /healthz` | Service, API, and plugin version |
| `POST /pairings/exchange` | Exchange a one-time code for a device token |
| `POST /devices/auto-pair` | Same-account auto-pairing from rendezvous (before WS handshake) |
| `GET/POST/PATCH/DELETE /roots/{rootId}/entries` | List, create, move, rename, and trash entries |
| `GET/PUT /roots/{rootId}/content` | Read, Range download, upload, and ETag-safe save |
| `GET /image-handoff` | Handoff image bytes (**requires a device token**) |
| `GET /attachments/{attachmentId}` | Attachment bytes |

Three further surfaces are outside OpenAPI: the loopback admin surface `/manage/*`; the legacy real-time channel `WS /api/v1/events` (only a fallback when `/ws/mobile` is down); and the **token-free read-only** `GET /plugin/dsh-remote-bridge/raw` (for browser `<img>` direct loads; guarded by loopback + same-origin + filename whitelist + magic-byte check).

See the [OpenAPI 3.1 contract](./docs/api/openapi.yaml), [AsyncAPI contract](./docs/api/asyncapi.yaml), and included [Kotlin SDK](./kotlin-sdk/README.md) for exact schemas. Errors use one envelope:

```json
{"error":{"code":"ERROR_CODE","message":"Readable message","requestId":"..."}}
```

## Upgrade and uninstall

Stop DSH WebUI before upgrading, install the new package, then restart it. To uninstall:

```sh
dsh plugin --profile web remove dsh-remote-bridge
```

State is stored under `dsh-remote-bridge` in the active `DSH_HOME` (renamed in 3.x; the old `dsh-workspace` directory is not migrated). Uninstalling does not erase state or trash, preventing accidental loss of recoverable files.

## Troubleshooting

**Phone settings is missing**

The entry is inside DSH settings, under the title **📱 Phone settings**. Make sure the plugin was installed into the `web` profile and **restart DSH** — plugins load in-process and a restart is required.

**There is no UI for browsing or editing files on the desktop**

The desktop no longer offers a file-management UI (since 2.2.0). Use the phone app's file page, or ask the agent to read and write files with its tools in a conversation.

**Enable and create pairing is disabled**

Add at least one root. If the bind IP or port changed, save the listener settings first.

**The phone cannot connect**

Confirm remote access is enabled, the firewall/security group allows the port, and the address is reachable from the phone. Do not use the server's own `127.0.0.1` address.

**A save reports a conflict**

Another window or process changed the file. Reload it, merge the desired changes, and save again.

## Build from source

```sh
pnpm install --frozen-lockfile
pnpm check
npm pack --pack-destination artifacts
```

`pnpm check` covers type-checking, documentation consistency, and tests. Its current test set is **139 test files / 1705 cases** (3 skipped), plus **4 browser-layer cases** (Playwright measuring real computed styles). `pnpm check` before merge is the full gate.

**The current development baseline** is upstream `dsh-v0.3.0-rc.1`; see `engines.dsh` above for the supported range; `0.4.0-rc.1` is supported. CI covers Windows, Ubuntu and macOS.

## Documentation

| Document | Content |
| --- | --- |
| [docs/project/HISTORY.md](./docs/project/HISTORY.md) | Rename history, old-version conclusions, standalone page removal, language wiring and client declaration details, rendezvous / device-name notes (Chinese) |
| [docs/project/DSH-0.2-COMPAT.md](./docs/project/DSH-0.2-COMPAT.md) | DSH 0.2.x compatibility notes (historical) |
| [docs/project/API.md](./docs/project/API.md) | Both protocol surfaces, frame and REST lists, error model |
| [docs/project/COMPATIBILITY.md](./docs/project/COMPATIBILITY.md) | Run matrix, protocol migration matrix, deprecation rules |
| [docs/project/SECURITY.md](./docs/project/SECURITY.md) | Security assertions |
| [docs/project/STATUS.md](./docs/project/STATUS.md) | Current version, baseline, version log |
| [docs/project/RELEASE.md](./docs/project/RELEASE.md) | Release checklist |
| [docs/project/CHANGELOG-DEV.md](./docs/project/CHANGELOG-DEV.md) | Per-version change log |
| [docs/landing.html](./docs/landing.html) | Landing page |

## Project

- Version: `v4.5.2`
- Author: upstream [Hakunm](https://github.com/Hakunm); this fork maintained by [westanke](https://github.com/westanke)
- Repository: [GitHub](https://github.com/westanke/dsh-remote-bridge) · [Gitee](https://gitee.com/westanke/dsh-remote-bridge)
- npm: [`dsh-remote-bridge`](https://www.npmjs.com/package/dsh-remote-bridge) ([mainland-China mirror](https://registry.npmmirror.com/dsh-remote-bridge))
- License: [GNU Affero General Public License v3.0](./LICENSE)
- Android client: dsh-companion ([GitHub](https://github.com/westanke/dsh-companion) · [Gitee](https://gitee.com/westanke/dsh-companion)), a fork of the upstream [dsh-android-app](https://github.com/Hakunm/dsh-android-app); **no longer maintained or updated**, kept for historical reference only
- Primary client repository: dsh-Chat ([GitHub](https://github.com/westanke/dsh-Chat) · [Gitee](https://gitee.com/westanke/dsh-Chat)), containing a Flutter build (Android / iOS / HarmonyOS Flutter-OH from one codebase, currently v3.4.x)
