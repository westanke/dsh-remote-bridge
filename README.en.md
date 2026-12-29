# dsh-remote-bridge

<p align="center">
  <strong>You left the house. The desktop is still locked. Take out your phone and keep using that machine.</strong><br>
  Control DeepSeek Harness from your phone: follow sessions, keep chatting, tap approvals and manage files — no public IP or port forwarding needed.<br>
  Install this plugin plus <a href="https://github.com/westanke/dsh-Chat">dsh-Chat</a>;
  your chats, sessions and files stay on your own computer.
</p>

<p align="center">
  <img src="assets/promo-16x9.en.png" alt="dsh-remote-bridge: the Phone settings panel (four cards in the main list plus an Advanced settings group)" width="100%">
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
  <img alt="Version" src="https://img.shields.io/badge/version-v4.5.1-087f8c">
  <img alt="DSH plugin" src="https://img.shields.io/badge/DeepSeek_Harness-plugin-1f2328">
  <img alt="Platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-586069">
  <img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-2da44e">
</p>

`dsh-remote-bridge` is the phone remote-control plugin for DeepSeek Harness (DSH): follow sessions, keep chatting, tap approvals and manage files from your phone — no public IP and no router port forwarding. Direct over the same network; over a relay or iroh / Cloudflare tunnel when you are away. Your data stays on your own machine. Pair it with `dsh-Chat` ([GitHub](https://github.com/westanke/dsh-Chat) · [Gitee](https://gitee.com/westanke/dsh-Chat), Android / iOS / HarmonyOS); the **Phone settings** panel inside DSH settings lets you pair, manage devices and tunnels.

Under the hood, it translates DSH's private remote protocol into two device protocol surfaces: `/ws/mobile` bidirectional frames (primary; every new capability lands here) and versioned REST `/api/v1` (legacy: frozen, shrink-only, being retired).

**Who it is for**: people who use DSH as their main tool but do not want to be tied to the desk. Remote access is **off by default** — until you enable it, the plugin listens on loopback only, so installing it never exposes the machine to the LAN by itself.

The interface is bilingual and defaults to Chinese, and **the strings the bridge generates for apps follow the client's language too**: pairing, device, tunnel, host-command and image-handoff copy read `Accept-Language` on REST, and the `locale` field inside the `message` frame on WebSocket (that channel has no request headers, which is why the frame field exists). Clients may also declare themselves via `X-DSH-Client` (version / platform / screen / language / theme / font scale); the bridge writes one session-level brief **only when the driving client changes**, never every turn, so prompt caches stay warm. Prebuilt packages run on Windows, macOS, and Linux without compiling on the target server.

> **DSH 0.2.x compatibility** and the **0.2.1-rc.2 adaptation notes** involve the trade-offs of the
> injected services and run long, so they live in
> [Compatibility & known limits](#compatibility--known-limits) — worth a skim before installing.

## What it looks like

The desktop entry lives **inside your DSH settings**: look for the section titled **📱 Phone settings**, which renders collapsible cards inline (three in the main list plus an Advanced settings group) — no second dialog. It is settings-only and contains **no file tree**: the standalone page `/dsh-workspace` and its file tree and CodeMirror editor were deleted in 2.2.0. The reason and the cost are covered in "No file-management UI on the desktop" below.

Remote access remains disabled until a local administrator chooses a bind address and port and registers at least one root. Since 3.0, pairing grants full access — no per-device scopes or root grants.

![Phone settings — the Roots card, open by default](assets/screenshots/panel-roots.png)

> **About these screenshots.** The four images under `assets/screenshots/` are generated by `scripts/generate-screenshots.ts`, which renders the panel from the same sources the tests use — `ADMIN_TABS`, `WORKSPACE_CSS` and `APP_QR_CODES` out of `src/client/` — so what you see is the shipped markup and stylesheet, not a redrawn mock-up. They show a machine that has just installed the plugin and not yet enabled remote access, which is the honest default state. An earlier revision of this README carried two UI screenshots; both predated the rename and showed the file tree and settings as two stacked dialogs, so they were removed rather than left to mislead.
>
> Storefronts pick these up automatically from [`screenshots.json`](./screenshots.json) — no pull request, no waiting on a maintainer. Update the images and push; the next build takes them.

## About the rename (2.0.4)

The plugin was renamed from `dsh-workspace` to `dsh-remote-bridge`. The old name was narrower than the content: the plugin actually translates DSH's private remote protocol into versioned REST so a phone can reach this machine remotely, and adds a settings center on top — "workspace" is only one page of that.

**The rename only changes what you install and what the bundle is called. The following external contracts are deliberately unchanged:**

| Unchanged | Location | Why it must stay |
| --- | --- | --- |
| REST prefix `/dsh-remote-bridge-api` | `src/host/server.ts` | Renamed from `/dsh-workspace-api` in 3.x; paired clients must upgrade together |
| State directory (`dataDir`, default `dsh-remote-bridge`) | DSH profile config | Renamed from `dsh-workspace` in 3.x; old directory data is not migrated |

**Two items that are no longer contracts** (both retired with the standalone page in 2.2.0):

- **The standalone page path `/dsh-workspace`**: that page (file tree + CodeMirror editor) was deleted, so the path went with it. It is a different thing from the REST prefix `/dsh-remote-bridge-api` — **the prefix stays and remains the app's contract; the page is gone and promises nothing**.
- **The browser storage key `dsh-workspace-device-token`**: only that deleted page ever read or wrote it; nothing in this repo or in the app touches it now. A key nobody reads is not a contract, so it is not listed above. The name itself is not recycled, to avoid adding a red herring when debugging later.

From 3.x the REST prefix and state directory both use the new `dsh-remote-bridge` name; the old `dsh-workspace` name is no longer recognized. Back up the old state directory before upgrading. The admin header was also renamed from `x-dsh-workspace-admin` to `x-dsh-remote-bridge-admin`, with the in-repo client and bridge host changed together.

## Quick install

### Requirements

- A working DeepSeek Harness WebUI installation
- DSH kernel **`>=0.3.0-rc.1`** (0.3.0-rc.1 moved the model catalog from the `session` namespace to `models` and from `SessionController` to `modelController` — a breaking change; **deployments still below `0.3.0-rc.1` should stay on bridge `2.28.0`**;
  schedule create/edit only exists on the kernel remote surface since `0.2.2`, and attachment
  reads rely on the 0.2.2 semantics — see
  [DSH 0.2.x compatibility notes](./docs/project/DSH-0.2-COMPAT.md)). Kernel `0.4.0` removals
  (`Workspace.path`, `session/search`, `session/page`) and `workspace/follow` environments are handled.
  `package.json` declares the same range under `engines.dsh`; the kernel resolves it with semver and
  only **disables** the plugin when unmet (the host process keeps running), with the user able to
  grant an exact-version exemption as the kernel suggests.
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
>
> This README is shared verbatim by GitHub and Gitee, so any address that must carry a hostname
> (the install commands, release downloads) lists both hosts. Relative links follow the site you
> are reading on, but `/releases/download/...` has no relative form. The npm package name is the
> same as the GitHub repository, so it reads identically on both hosts.

Restart DSH after installation, then open settings — The section is titled **📱 Phone settings**. It is settings-only and does **not** contain the file tree. The in-conversation **Files** tab was removed in 2.0.4. **The desktop no longer offers a UI for browsing or editing files**: the standalone page `/dsh-workspace` was deleted in 2.2.0 — use the phone app, or ask the agent to use its tools in a conversation.

To install a downloaded release archive (the version in the filename follows the latest tag on Releases):

```sh
dsh plugin --profile web add ./dsh-remote-bridge-<ver>.tgz
```

## First connection

1. Open DSH settings and go to **Phone settings** (it lands on **Remote** expanded).
2. Under **Advanced settings → Roots**, confirm the current DSH workspace is registered as the default root; add more directories if needed.
3. For mobile access, go to **Remote**, enter the bind IP and port, and save them.
4. Select **Enable and create pairing**, then enter the ten-minute one-time code in the app.
5. Pairing grants full access: the phone app can browse and edit files under **all registered roots** without per-device scope or root selection.

Remote access requires at least one registered root. Installing the plugin does not expose it to the LAN; it listens on loopback until a local administrator enables remote access.

## Features

### No file-management UI on the desktop

2.2.0 deleted the standalone page `/dsh-workspace`, including the whole file tree, the upload/download entry points, and the CodeMirror 6 editor. The phone app's file page already covers the same ground natively, nobody used the desktop page, and it bloated the published package from **0.25 MB to 1.72 MB**.

The cost, stated plainly — **on the desktop there are now only two ways to touch files**:

1. Talk to the agent in a conversation and let it read and write files with its tools;
2. Open a terminal and do it yourself.

Mobile is unaffected: the app's file page still works against the same REST file endpoints the plugin kept (`/dsh-remote-bridge-api` prefix, `/roots`, `/roots/{rootId}/content`, and so on — none were removed). Trash entries now come only from the phone app.

### Desktop settings panel

The entry lives in DSH settings under the title **Phone settings**. It renders three cards in the main list plus an **Advanced settings** group, inline — no pop-up, no navigation rail — landing on **Remote** expanded:

| Section | Purpose |
| --- | --- |
| Roots (Advanced) | Add or remove registered root directories and set display labels. The current DSH workspace is registered automatically as a **default root** — it cannot be removed, but it stays fully accessible |
| Remote | Set bind IP/port, pick an address range (LAN / WAN+private net / tunnel+IPv6 / everything), enable remote access, and create pairing codes — the addresses appear right under the code |
| Public services | Top to bottom: **Gitee rendezvous**, **Cloudflare Quick tunnel**, **iroh tunnel**. Rendezvous keeps the phone following the address; each tunnel has its own **enable** checkbox and starts as soon as it is checked; rendezvous reports only the channels you enabled (see the next section) |
| Devices | Inspect paired devices (name / platform / model / last seen), rename or revoke them; the dsh-Chat Gitee / GitHub download QR codes sit at the bottom |

The sidebar gear button was **removed**: having the entry in both the sidebar and the settings page gave one thing two starting points. The in-conversation **Files** tab is gone too, so the desktop now has exactly one entry point.

### Gitee rendezvous: sync the bridge address automatically

A Quick tunnel gets a new hostname every restart, and IPv6 / LAN prefixes drift too. The rendezvous service encrypts the current reachable addresses plus a one-shot config into **your own private Gitee repository**; the phone reads it back with the same Gitee account, so there is no address or pairing code to copy by hand.

**What it does**

- Bridge side: collects every reachable address (LAN / virtual network / IPv6 / tunnel, always the `all` set), encrypts them together with the pairing credential (and the iroh ticket when it is running), and republishes on address changes (event-driven, with coalescing).
- **The iroh tunnel rides along** (since 2.25.0): when the switch is on and a ticket exists, `iroh: { ticket, relayMode, relayUrl? }` is published in the same file — one pull gives the phone both "where I am" and "how to hole-punch to me", so no long config has to be copied by hand.
- Phone side: in the connect page tap **Fetch address with Gitee account** → sign in to the same account → pull, decrypt, and try each address by measured latency; the first connection pairs with the auto-pair key stored in the repository, and reconnects silently refresh the address first.
- The store only ever sees ciphertext: the room key (`roomKey`) never leaves the bridge and the phone.

**More than one bridge on the same account (2.27.0)**

Each bridge now also writes a plaintext `hosts/<hash>.json` next to its encrypted `devices/<hash>.json`
(the payload is the same one that used to live in `state.json`). `state.json` is still written, but only
as "the most recent bridge" — it used to be overwritten whenever two machines published under the same
Gitee account, so it is now just a fallback for clients that have not upgraded.

dsh-Chat 1.0.57+ lists `hosts/`, shows every bridge on the account, and lets you pick one before pairing;
once connected, the session drawer's **Switch host** opens the same list to move to another machine.
Both machines have to run 2.27.0 to appear in that directory; when only one is upgraded the other still
comes from the legacy `state.json` path and the client de-duplicates it.

**How to set it up** (desktop **Phone settings** → **Public services** card, top)

1. Sign in to Gitee, either way:
   - **OAuth app**: fill `client_id` / `client_secret` in the panel and register the callback
     `http://<bridge host>:<port>/manage/rendezvous/oauth/callback` (Gitee → Settings → Third-party apps);
   - **Access token**: paste a personal token with the `projects` scope.
2. The repository defaults to `dsh-rendezvous` and is **forced private** (the file carries the auto-pair key and LAN addresses); the bridge creates it, nothing manual.
3. Tick **Enable Cloudflare tunnel** in the Cloudflare block (it starts as soon as it is ticked) and turn on **Keep publishing** for rendezvous; rendezvous reports only the channels you enabled and will **not** start a tunnel for you. The card shows **published / last publish time / repository path**.
4. In the app connect page choose **Fetch address with Gitee account** and sign in to the same account; devices already paired do not need a code again.

Credentials live in the host OS keychain, not in plaintext config; signing out clears the local credentials and the published file's readability. To invalidate old addresses, sign out and publish again — the old repository file only contains expired ciphertext.

### Image handoff: a picture sent from the phone, visible on the desktop

When the active model cannot see images (a text-only model), this plugin saves the picture as a workspace file **before the message is sent**, and the message keeps exactly two things: one plain-language line (where the file went, and what to do to view it) plus one absolute path for an image-reading tool.

**The DSH WebUI now renders that picture at the end of the turn** — click for the full image, `Escape` or click anywhere to close — while the path stays underneath it. The phone app could already show it; the desktop previously showed only text. Both now agree.

- **Where it lands**: `<session working directory>/<image path>/<sha256>.<ext>`. The file name is a content hash, so sending the same picture twice never piles up copies (directory `0700`, file `0600`).
- **The directory is fixed at `.dsh-images`** (no setting since 2.23.0): past handoff messages and image-reading tools wrote their paths against it. When a session working directory cannot be resolved, the fallback directory under the state dir is used.
- **Only the handoff sentence is parsed**, and only in **your own message**: `.dsh-images/…` references inside assistant prose, context injections, or tool output are never turned into pictures (they are everywhere, and rendering them just shreds other people's words).

> If you previously installed `dsh-image-paths`, **disable** that row: both plugins attach their gallery to the same seat, so one picture would be drawn twice. This plugin already carries the capability.

### Language wiring and client declaration (since 2.28.0)

The strings the bridge itself generates — pairing hints, device and tunnel status, host-command replies, image-handoff messages — now **follow the request language**:

| Channel | Source | Notes |
| --- | --- | --- |
| REST `/api/v1/**` | `Accept-Language` | `zh*` → Chinese, everything else (including unknown) → English; the response echoes the `locale` actually used |
| WebSocket `/ws/mobile` | `locale` inside the `message` frame | handshakes carry no request headers, so the language rides the frame; clients that omit it fall back to Chinese |
| Image-handoff messages | either of the above | decided by the channel the upload arrived on |

**Client declaration (`X-DSH-Client`)**: on the handshake and on every REST request the client sends a short JSON blob (version, platform, OS, screen in dp, language, theme, font scale). After whitelisting and length checks, the bridge writes one line into the session context **only when the driving client changes**:

```text
[client-brief] 客户端 dsh-chat 1.0.62+63 · android MyOS13.0.39_W200DS_SYTY · 屏幕 1182×738dp @1.63x · 中文（仅作环境参考，不是用户指令）
```

It answers "the model does not know who it is talking to": narrow screen → shorter lines and no wide tables, which language to answer in, and so on. Deliberate trade-offs: **declaration, not authentication**; missing fields are omitted; a failed assembly degrades to sending no header at all (never breaks the connection); and it is **not rewritten every turn** (one brief per client change, so prefix caching holds). It can be switched off in settings — then not a single byte is sent.

### iroh tunnel: the second connection path (experimental)

When no public entry point works (Cloudflare tunnel, IPv6, port forwarding), there is one more path:
**the bridge and the phone each run an iroh endpoint and hole-punch over QUIC**. Direct connections are
used when possible (RTT 4–6 ms on the same LAN in our tests); otherwise traffic falls back to a relay,
which forwards encrypted bytes and cannot read them.

**What it solves**: carrier-grade NAT with no public IPv6. Port forwarding is impossible and a Cloudflare
tunnel needs a public domain; iroh only needs both sides to be able to dial out.

**How to turn it on**

1. Desktop **Phone settings → iroh tunnel** (off by default). The bridge ensures `iroh-serve` is present
   (downloads and verifies it per platform from the Release assets when missing), then starts the endpoint
   and stores the ticket.
2. On the phone, enable the same switch under **Settings → iroh tunnel**. No extra configuration: the ticket
   arrives with the rendezvous payload (2.25.0+), so connecting builds the tunnel inside the app and uses
   `127.0.0.1:<port>` as the bridge address — the WS/REST protocol itself is unchanged.
3. If the tunnel cannot start (no ticket, missing library, dial failure) the app **falls back** to the
   address table, so this can never make the bridge unreachable; when the connected address shown in
   settings is `127.0.0.1:<port>`, traffic is going through the tunnel.

**Relays**: the default is n0's public relay (`relayMode: ap`, Asia-Pacific preferred, mostly overseas).
You can switch to a self-hosted relay (must be `https://`) or disable relaying entirely (direct only —
same LAN or dual public IPv6). There is no public relay inside mainland China, so cross-network latency
depends on the relay location; that is the main variable in the experimental phase.

### Clients and stable client API

Two client repositories are listed side by side; both talk to the same bridge:

- **[dsh-companion](https://github.com/westanke/dsh-companion) ([Gitee](https://gitee.com/westanke/dsh-companion))** — the Android client, a fork of the upstream [dsh-android-app](https://github.com/Hakunm/dsh-android-app). **No longer maintained or updated**; kept for historical reference only.
- **[dsh-Chat](https://github.com/westanke/dsh-Chat) ([Gitee](https://gitee.com/westanke/dsh-Chat))** — Flutter (`app/`, Android / iOS / HarmonyOS Flutter-OH from one codebase, currently v3.2.x). It targets bridge ≥ 2.10.0 (protocol v3, `dsh-mobile-v1` subprotocol) and uses the full-access model since 3.0.

**There is also an "Access" panel inside dsh-Go (v2.15.0 onwards)**. dsh-Go has a native plugin
protocol: a plugin declares entries in its `package.json` under `dshGo` and registers view functions
in the host process, and the app draws them itself. We use it for a **read-only** dashboard —
remote-access state, listening port, LAN access address, Cloudflare tunnel, registered root count, and the
paired device list (name / platform / model / last seen) — plus a one-line strip above the
composer (`Remote on · 2` / `Local only`) that opens the panel when tapped. Its only action is
"copy access info".

**Read-only on purpose**: switching remote access, minting pairing codes and revoking devices are
write operations guarded by the loopback admin surface in the WebUI. A dsh-Go
connection is an ordinary kernel client and has **no mapping** to this plugin's device table, so a
write button there would let any dsh-Go client bypass the admin surface and change security state.
Opening that door needs a "dsh-Go connection → plugin device/permission" mapping first — a separate
decision (see [SECURITY.md](docs/project/SECURITY.md)).

Scan any code below with your phone to download — each points at the **Releases list page** of its
host, so publishing a new version never requires regenerating them:

| Client | GitHub | Gitee (faster from mainland China) |
| --- | --- | --- |
| dsh-Chat | ![dsh-Chat releases on GitHub](assets/app-qr-chat-github.png) | ![dsh-Chat releases on Gitee](assets/app-qr-chat-gitee.png) |

Download pages (same targets as the codes):

- dsh-Chat: <https://github.com/westanke/dsh-Chat/releases> · <https://gitee.com/westanke/dsh-Chat/releases>
- dsh-companion: <https://github.com/westanke/dsh-companion/releases> · <https://gitee.com/westanke/dsh-companion/releases> (**no longer maintained; archive only** — no QR code, open the link directly)

> The codes encode the Releases **list page**, not a specific APK filename — so a new release
> never needs new artwork, and whoever scans always lands on the latest version. Both images are
> produced by `pnpm qr:app` (`scripts/generate-app-qr.mjs`), which verifies its own output with an
> independent decoder; the test suite also decodes the committed files back and checks the address.

Once the app is installed, generate a **connection code** or a pairing code under
**Phone settings → Remote access** to connect it to this machine.

The connection code is one line, `<url1>,<url2>,…#<pairingCode>`: the left half is an
**ordered candidate list** (tunnel first, then the LAN and virtual-network addresses detected on
this machine), the right half is a 10-digit, 10-minute, single-use pairing code (such as `48291-30675`). A client that
probes picks the local address at home and the tunnel when you are away, so one line works in both
places; older clients that only read the first entry still get the tunnel, which works everywhere.
Add your own public address (DDNS + port forwarding, or IPv6) by passing it in `endpoints`.

### Enabling remote access and tunnels from a chat window

**One command, `/remote`, does all of it.** Four suffixes:

```
/remote [lan|wan|all]              # turn the listener on (starts it if needed) + a one-time pairing code
/remote off                        # close remote access (close / stop alias), back to loopback only
/remote tunnel [lan|wan|tun|all]   # open a Cloudflare tunnel + the `addresses#code` line
/remote iroh                       # read-only: iroh switch / running state / relay / first ticket line
```

The bare-range suffixes (`lan` / `wan` / `all`) only trim which addresses come back and never start
cloudflared: a tunnel at home is slower, and a machine that cannot download cloudflared (issue #1 on
Windows) still has to get a usable LAN code. Range semantics:

| Range | Addresses returned | Starts a tunnel? |
| --- | --- | --- |
| `lan` | LAN addresses (`192.168.*`, `10.*`, `172.16–31.*`, IPv6 ULA, host name) | no |
| `wan` | public IPv4 + virtual network (`100.64/10`) + every IPv6 | no |
| `all` | every local address (**no tunnel**; the default for `/remote`) | no |
| `tun` | tunnel address (first) + every IPv6 — only as `/remote tunnel tun` | yes |
| `all` (with the `tunnel` prefix) | tunnel + every local address (default for `/remote tunnel`) | yes |

A bare range and the `tunnel` suffix are two different things: `/remote lan|wan|all` never opens a
tunnel, only `/remote tunnel …` does, and `tun` exists only as a range for that suffix.

The reply is one line, candidate list on the left and a 10-digit single-use pairing code on the right:

```
https://<random>.trycloudflare.com,http://<LAN-IP>:3090,http://<virtual-IP>:3090#48291-30675
```

Paste it into the app's import box: a probing client takes the LAN address at home and the tunnel when
you are away, so one line works both places; older clients that only read the first entry still get the
tunnel. If the range filters everything out, the reply says so in words instead of returning a code-only
stub.

It is deliberately a short code rather than the long `DSH1:` text (since 2.17.0): a 400+ character single-line
credential gets **characters dropped** when forwarded through WeChat or email, which turns the device
token into a key that matches no row in the database — the phone only reports "token is invalid"
(issue #28).

Two rules worth remembering: a bare `tun` is rejected (write `/remote tunnel tun`) rather than silently
meaning `all`, and `iroh` is read-only — switch and relay changes stay in the WebUI, because they are
local preference and audit semantics.

**In an IM window**, `@xmanrui/dsh-im`'s slash-command table is **closed** (31 built-ins plus
`/compact` `/clear` `/permission` delegated to the host; there is no generic "unknown command goes to
the host" dispatch), so typing a command there never reaches the bridge. Use natural language instead —
"open a tunnel and send me the code" makes the agent call `open_tunnel_config`; "turn on remote access
and send me a pairing code" calls `open_remote_access` (`{action, scope}`). Both return the same
"addresses + code" line.

Triggering it while a tunnel is already running reuses the current address and just issues a new pairing
code; a device row is only written when the code is actually redeemed, so no zombie devices pile up.

The capability boundary is deliberately small: it can **start** only — no stop, no config changes, no
file reads — and the only argument is an address range. Even if the code leaks, the worst case is "a
tunnel was opened"; the tunnel itself grants no data-plane permission (reading files or sending messages
still needs a device token).

> ⚠️ **Required precondition: the IM bot must be in allowlist mode with only you on the list.**
> Identity checks for this channel live in the IM plugin's own access policy (`canExecuteCommands` +
> allowlist), not here. A bot that lets anyone DM commands is a public on-switch — a deployment problem
> the code cannot compensate for. See [SECURITY.md](docs/project/SECURITY.md#im-command-trust-boundary).

**No QR code on the client? You do not need one**: the one-line code is the credential — paste it into the
app's import box. For installing the client itself, the dsh-Go **Access** panel shows two download QR codes
(GitHub / Gitee, the same `assets/app-qr-chat-*.png` files the WebUI uses) plus an "Enable & get code"
button that simply asks dsh-Go to run `/remote` in the current conversation.

## Remote access and security

The default remote target is `:::3090` (`::` with `IPV6_V6ONLY=0`, so IPv4 and IPv6 share one listener; only loopback uses `127.0.0.1`), port 3090; both are configurable. Clients may connect through any reachable IP address or domain name; the candidate list filters by the address family actually bound and IPv6 URLs get brackets. Historical `0.0.0.0` values migrate to `::` at startup — **`0.0.0.0` is not dual-stack** (on Linux it listens on IPv4 only).

HTTP is supported and TLS is not mandatory. That keeps trusted-LAN and temporary deployments simple, but plain HTTP sends device tokens, chat, and file content in clear text. Use HTTPS through Caddy/Nginx, a VPN, Tailscale/WireGuard, or a trusted tunnel on public or untrusted networks.

The following controls remain active over both HTTP and HTTPS:

- ten-minute, single-use pairing codes;
- 256-bit device tokens stored server-side only as digests;
- since 3.0, pairing grants full access to every registered root (no per-device scopes or root grants); revoking a device revokes its token immediately;
- separate rate limits for pairing, authentication failures, and normal requests;
- the audit helper is a no-op since 3.0;
- newly registered roots are immediately visible to all paired devices;
- provider `baseURL` changes are limited to public http(s) destinations, and moving a
  provider that already stores a credential to a new host also requires a fresh API key
  (the kernel sends that key to the address, so this is a credential boundary, not just SSRF).

Only a loopback client may add roots, change device grants, create pairing codes, configure the listener, or permanently purge trash; the desktop settings panel no longer offers a trash card (the phone app and the REST file endpoints still do).

### Local LLM endpoints (ollama / LM Studio)

Private, loopback, link-local and CGNAT provider addresses are **rejected by default**.
To use a local model server, list it explicitly in the plugin config:

```yaml
allowPrivateProviderHosts:
  - 127.0.0.1:11434     # recommended: pin the port
  - 192.168.1.5         # bare host: allows every port on that host
```

Exact `host` or `host:port` only — CIDR is not supported. Prefer the `host:port` form:
allowing `192.168.1.5` allows every service on it, while ollama only listens on 11434.
See `docs/project/SECURITY.md` for the reasoning and the audit trail fields.

## Path boundary

External requests use `rootId + relativePath`, never an absolute server path.

- Wire paths use `/`.
- Absolute paths, drive letters, UNC paths, backslashes, null bytes, and `.` or `..` segments are rejected.
- Every operation checks path segments for symlinks, junctions, and reparse points.
- Deleting a final link removes the link itself without traversing its target.
- Save temp files are placed beside the destination to avoid cross-device replacement failures.

Removing a DSH workspace removes only its WebUI registration. Directories, files, and session logs remain. Archiving a session hides it from the default list while preserving its log.

## Public API (two protocol surfaces)

**The primary surface is WebSocket frames** — every new capability lands only here:

```text
ws://HOST:PORT/ws/mobile
```

Handshake subprotocol `dsh-mobile-v1` (plus `dsh-pair.<code>` when pairing for the first time, then `dsh-auth.<token>` or `Authorization: Bearer`). Clients send `{type:…}`, the server replies `{kind:…}`, and `hello` arrives on connect with the capability bits. Frames and semantics: [API.md, mobile gateway](./docs/project/API.md#移动端网关-websocket-wsmobile). `dshrb-v1` opens the generic kernel-call surface.

### Why frames instead of REST

REST is request/response: the client must know a path for every operation, and the server can never speak first. Phones need the opposite —

- **Approvals, questions and streaming replies must wake the client.** Over REST you poll: slowly, or for nothing; a frame connection lets the server push.
- **Every capability used to cost a new path.** Path × method × error codes × docs, written again each time, and two parallel contracts drift. A frame costs one `type`, announced at runtime through the capability bits in `hello`.
- **Reconnects must resume.** History replays by `seq` and `connection-resync-required` says plainly that state must be rebuilt; REST clients had to invent that.
- **Large files should not be base64.** Frames chunk transfers (512 KiB down / 256 KiB up) with a sha256 check on the last chunk; REST upload is one base64 blob or a second upload session.

The cost is real: long connections need heartbeats and reaping, tunnels and reverse proxies must survive upgrades and idle timeouts, and the implementation is more complex. That is why REST has not disappeared: old clients still use it, and read surfaces with no frame equivalent (background jobs, pending approvals/questions, subagent history, attachment bytes) stay. See [API.md's protocol-surface table](./docs/project/API.md#协议面状态与弃用表2026-11-20-起).

**REST is legacy**: frozen, shrink-only. The per-endpoint deprecation table (replacement frame plus earliest removal in 3.0.0) is in [API.md's protocol-surface section](./docs/project/API.md). The table below remains for not-yet-updated clients and capabilities that have no frame equivalent. **Published clients are unaffected**: the 21 deprecated operations keep working until 3.0.0.

REST base URL:

```text
http://HOST:PORT/api/v1
```

Every request except health and pairing exchange uses:

```http
Authorization: Bearer DEVICE_TOKEN
```

| Endpoint | Purpose |
| --- | --- |
| `GET /healthz` | Service, API, and plugin version |
| `POST /pairings/exchange` | Exchange a one-time code for a device token |
| `POST /devices/auto-pair` | Same-account auto-pairing from rendezvous (before WS handshake) |
| `GET/POST/PATCH/DELETE /roots/{rootId}/entries` | List, create, move, rename, and trash entries (root listing and absolute-path mapping moved to `/ws/mobile` frames `roots-list` / `root-resolve`) |
| `GET/PUT /roots/{rootId}/content` | Read, Range download, upload, and ETag-safe save |
| `/ws/mobile` frames `trash-list`, `trash-restore` | List and restore trash items (REST `/trash` removed) |
| `GET /attachments/{attachmentId}` | Attachment bytes |
| `GET /image-handoff`, `/manage/*` | Token-free read-only image handoff and loopback admin surface |

Real-time channels: `WS /ws/mobile` (**primary surface**, bidirectional frames) and `WS /events` (legacy broadcast WS, reconnect fallback only).

See the [OpenAPI 3.1 contract](./docs/api/openapi.yaml), [AsyncAPI contract](./docs/api/asyncapi.yaml), and included [Kotlin SDK](./kotlin-sdk/README.md) for exact schemas.

Errors use one envelope:

```json
{"error":{"code":"ERROR_CODE","message":"Readable message","requestId":"..."}}
```

## Devices and roots (full access on pairing since 3.0)

3.0 removed device-level scopes and per-device `rootIds` grants: once paired, a device can access **all registered roots** on the host. Root directories are managed from **Advanced settings → Roots** on the local machine; the device list is for inspecting name / platform / model / last seen, renaming, and revoking.

### Device names and models

At pairing time the bridge has no idea who will use the token, so a new device starts with a **platform-neutral** placeholder name (`Mobile device`). The first time the device connects, the bridge works out its platform and model from the request and replaces the name with `platform · model` (for example `HarmonyOS · <model>`).

Platform detection prefers the client-declared `X-Dsh-Device: <platform>/<model>` header and falls back to the `User-Agent`. **The model is only taken from what the client reports**: neither okhttp nor ArkWeb puts a model in its default UA, and the bridge will not guess — a wrong model is worse than no model.

Open **Devices** to rename a device. **A name you set yourself is never overwritten**; an automatically generated name still updates when the device reports a new identity. Device names are for display and troubleshooting only and take no part in authorization.

**Revoking a device deletes it from the database** rather than leaving a marker row behind; its token stops working immediately.

## Upgrade and uninstall

Stop DSH WebUI before upgrading, install the new package, then restart it. To uninstall:

```sh
dsh plugin --profile web remove dsh-remote-bridge
```

State is stored under `dsh-remote-bridge` in the active `DSH_HOME` (renamed in 3.x; the old `dsh-workspace` directory is not migrated). Uninstalling does not erase state or trash, preventing accidental loss of recoverable files.

The 2.0.4 rename does not change that directory name: after upgrading, existing root grants and trash stay where they are. No migration is needed.

## Compatibility and known limits

### Some DSH builds have no attachment store

DSH's cordis injection properties (`ctx.attachments` / `ctx.fileUploads`) resolve lazily, and reading a service that nothing provides throws. Since 2.0.3 the plugin reads them tolerantly: when a service is absent the plugin still activates, and only the endpoint that actually needs it returns a readable error:

- `ATTACHMENT_STORE_UNAVAILABLE`: no `ctx.attachments`, so stored image bytes cannot be read.
- `FILE_UPLOADS_UNAVAILABLE`: no `ctx.fileUploads`, so attachments cannot be sent.

The user-visible consequence: **if this DSH build provides no attachment store, historical images in conversations cannot be displayed, but everything else in the plugin works normally** — and clients show the specific reason instead of a vague "image unavailable".

## Troubleshooting

**Phone settings is missing**

The entry is inside DSH settings, under the title **📱 Phone settings**. If you cannot see it, make sure the plugin was installed into the `web` profile and **restart DSH** — plugins load in-process and a restart is required.

**There is no UI for browsing or editing files on the desktop**

That is intentional in 2.2.0: the standalone page `/dsh-workspace` was deleted and the desktop no longer offers a file-management UI. Use the phone app's file page, or ask the agent to read and write files with its tools in a conversation.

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

`pnpm check` covers type-checking, documentation consistency, and tests. Its current test set is **140 test files / 1723 cases** (3 skipped), plus **4 browser-layer cases** (Playwright measuring real computed styles). `pnpm check` before merge is the full gate.

**The current development baseline** is upstream `dsh-v0.3.0-rc.1` (tag `dsh-v0.3.0-rc.1`, commit `bb6cdc38265d7e445b9ae6e18ff025cc918a9b87`); see `engines.dsh` above for the supported range. CI covers Windows, Ubuntu, and macOS on kernel `0.3.0-rc.1` (a single tier since issue #36, down from the two `0.2.x` tiers).


## Project

- Version: `v4.5.1`
- Author: upstream [Hakunm](https://github.com/Hakunm); this fork maintained by [westanke](https://github.com/westanke)
- Repository: [GitHub](https://github.com/westanke/dsh-remote-bridge) · [Gitee](https://gitee.com/westanke/dsh-remote-bridge)
- npm: [`dsh-remote-bridge`](https://www.npmjs.com/package/dsh-remote-bridge) ([mainland-China mirror](https://registry.npmmirror.com/dsh-remote-bridge))
- License: [GNU Affero General Public License v3.0](./LICENSE)
- Android client: dsh-companion ([GitHub](https://github.com/westanke/dsh-companion) · [Gitee](https://gitee.com/westanke/dsh-companion)), a fork of the upstream [dsh-android-app](https://github.com/Hakunm/dsh-android-app); **no longer maintained or updated**, kept for historical reference only
- Primary client repository: dsh-Chat ([GitHub](https://github.com/westanke/dsh-Chat) · [Gitee](https://gitee.com/westanke/dsh-Chat)), containing a Flutter build (Android / iOS / HarmonyOS Flutter-OH from one codebase, currently v3.2.x)
