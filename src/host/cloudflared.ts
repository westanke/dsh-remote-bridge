import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

/**
 * Cloudflare 隧道（cloudflared）管理。
 *
 * ## 它解决什么
 *
 * 用户在外网想连回家里的电脑。bridge 默认只监听本机/局域网，公网不可达。
 * Cloudflare Tunnel 让电脑**主动连出**到 Cloudflare 边缘，换取一个 `wss://` 地址，
 * 两个 Channel：
 *
 * - **命名隧道（Named Channel）**：需要 Cloudflare 账户 + 域名（DNS）→ 固定地址。
 * - **快速隧道（Quick Tunnel）**：一条命令即起、无需账户域名 → 临时地址。
 *
 * 本模块直接实现 **Quick Tunnel 的自动拉起**（「无账户、一键"国内优先 + 自动创建"」的最小
 * 闭环）；命名隧道因需要交互式登录 + 域名 DNS，面板只负责指示用户手动配置后，
 * 用 `setNamed` 把地址喂进来，走同一套 `DSH1:` 生成。
 *
 * ## 为什么用子进程
 *
 * cloudflared 是 Cloudflare 官方 Go 二进制，本仓不自带（体积大、无原生 TS 等价物），
 * 必须下载到本机再 `spawn`。这也是「国内优先下载核心功能」的落点之一。
 *
 * ## 下载与版本
 *
 * cloudflared 官方二进制只在 GitHub Releases（`cloudflared-linux-amd64` 等）。
 * 国内裸连 GitHub 时好时坏。设计上：
 * - 架构按 `process.platform/arch` 判定（UOS20 x86_64 → linux-amd64），**不**写死；
 * - 下载源用环境变量 `CLOUDFLARED_MIRROR` 控制：裸二进制镜像基址（拼架构后缀）
 *   或 `deb+` 前缀的 .deb 完整地址（下载后 `dpkg-deb -x` 提取 `usr/bin/cloudflared`）；
 * - 已存在的可执行文件直接复用，不重复下载。
 *
 * **真实择源**：`deb+https://pkg.cloudflare.com/cloudflared/pool/main/c/cloudflared/cloudflared_2026.10.1_amd64.deb`
 * 已在真机（GitHub 直连被墙的环境）验证可下载解包并成功拉起 Quick Tunnel——官方 `pkg.cloudflare.com`
 * 仓库比 GitHub 直连更稳。见 PITFALLS §国内下载 cloudflared 必须择源。
 *
 * ## 进程生命周期
 *
 * - [startQuick] 最多 spawn 3 次（失败递增退避、单次 15s 超时，issue IL2W5T）；[stop] 结束进程并中断重试。
 *   命中带 `Retry-After` 的 429/1015 时按服务端给的时刻预约**一次**自动重试（issue #IL479C）。
 * - 进程非预期退出会通过 [onStatus] 回调把状态推进到 `stopped` 并留错误摘要。
 *
 * ## 地址归一
 *
 * Quick Tunnel 从进程输出抓到的原生地址是 `https://<random>.trycloudflare.com`。
 * 放进 `DSH1:` 配置文本时客户端只认 `http(s)://` 前缀（App 会自动拼 `/events` 并把 https
 * 升级成 wss），所以模块对外统一暴露 `https://` 原文 —— 见 PITFALLS §wss 端点必须归一成 https。
 */

/** 隧道当前状态（面板据此渲染按钮/提示）。 */
export type TunnelChannel = 'quick' | 'named'

export interface TunnelPublicState {
  channel: TunnelChannel | null
  /** 对外地址，已统一为 `https://` 前缀原文，供配置文本直接使用。 */
  url: string | null
  running: boolean
  /**
   * 用户是否选择开启 Cloudflare 隧道（落盘偏好，不是进程状态）。
   *
   * `running` 是本拍进程真相，`enabled` 是用户选择：会合服务只上报 `enabled` 的通道，
   * 面板勾选框也读它 —— 勾上即启动、取消即停止，进程意外退出不会把用户的选择抹掉。
   */
  enabled: boolean
  /**
   * 兜底的**英文短消息**（调试/日志用）。
   *
   * 2.5.2 起它**已脱敏**：不含完整 URL、不含绝对路径（见 `sanitizeDownloadError`）。
   * 客户端应优先用 `errorKey` 本地化；这个字段只在没有键可用时兜底。
   */
  error?: string
  /**
   * 结构化错误键（客户端据此本地化）。渲染优先级 **errorKey > error**。
   */
  errorKey?: TunnelErrorKey
  /** `errorKey` 的插值参数。 */
  errorParams?: Record<string, string | number>
  /**
   * issue #IL479C：命中带 `Retry-After` 的限流后，下一次自动重试的预定时刻（epoch 毫秒）。
   *
   * 仅在该次限流事件窗口内出现；`stop()` / 新一轮启动 / 重试成功都会清掉。
   * 老客户端忽略未知字段，协议向后兼容（client 侧字段由 lead 同步）。
   */
  nextRetryAt?: number
}

/** 「创建云隧道」进行中任务的阶段状态，供前端轮询显示进度。`percent=null` 表示该阶段无确定百分比（流动条）。 */
export interface TunnelActivity {
  /** 阶段标识：locating / downloading / unpacking / starting；`idle` 表示当前无进行中任务。 */
  stage: 'idle' | 'locating' | 'downloading' | 'unpacking' | 'starting'
  /**
   * 阶段文案的 **i18n 键**（不是给人看的句子）。
   *
   * 2.5.2 起取代原来的 `label: string`：服务端不再决定用哪种语言说这句话，
   * 由客户端按自己的界面语言渲染。`''` 表示 idle（无进行中任务）。
   *
   * 键清单是**跨端契约**（见 `TunnelStageKeys`），改名会让 UI 显示原始键名。
   * `''` = idle（没有进行中的任务，UI 不显示进度条）。
   */
  labelKey: TunnelStageKey | ''
  /** 键里的插值参数（如下载进度的 `{ mb, all }`）。 */
  labelParams?: Record<string, string | number>
  /** 0-100 的进度百分比；null = 该阶段无法量化（前端显示流动条）。 */
  percent: number | null
}

/**
 * 隧道阶段文案的 i18n 键 —— **跨端契约，不得随意改名**。
 *
 * 客户端（历史 `dsh-companion`，已停止更新 / 桌面面板）按这套键查词典。改名 = UI 直接显示键名。
 */
export type TunnelStageKey =
  /** 正在定位本机二进制。 */
  | 'tunnelStageLocating'
  /** 已找到本机二进制，直接复用（不需要下载）。 */
  | 'tunnelStageBinaryFound'
  /** 正在从官方 GitHub 下载。 */
  | 'tunnelStageDownloadGithub'
  /** 正在从官方 deb 仓库下载。 */
  | 'tunnelStageDownloadDeb'
  /** 下载中，带进度：`labelParams = { mb, all }`。 */
  | 'tunnelStageDownloadProgress'
  /** 下载完成但**没有校验和可用**：内容未经验证（H5 的可见化）。 */
  | 'tunnelStageDownloadUnverified'
  /** 正在解包 deb 并提取二进制。 */
  | 'tunnelStageUnpackDeb'
  /** 正在解包 darwin `.tgz` 并提取二进制。 */
  | 'tunnelStageUnpackTgz'
  /** 正在写入二进制并赋执行权限。 */
  | 'tunnelStageWriteBinary'
  /** 正在启动 cloudflared 隧道。 */
  | 'tunnelStageStarting'

/** 键的**有序**清单，供客户端词典覆盖度检查与测试断言。 */
export const TunnelStageKeys: readonly TunnelStageKey[] = [
  'tunnelStageLocating',
  'tunnelStageBinaryFound',
  'tunnelStageDownloadGithub',
  'tunnelStageDownloadDeb',
  'tunnelStageDownloadProgress',
  'tunnelStageUnpackDeb',
  'tunnelStageUnpackTgz',
  'tunnelStageWriteBinary',
  'tunnelStageStarting',
] as const

/** 「下载完成但未校验」的键（不在常规阶段序列里，由校验和缺席时上报）。 */
export const UNVERIFIED_DOWNLOAD_KEY = 'tunnelStageDownloadUnverified' as const

/**
 * 隧道错误的结构化键。与 `error`（兜底英文短消息）并存：
 * 客户端渲染优先级 **errorKey > error**。
 */
export type TunnelErrorKey =
  /** cloudflared 进程退出且没拿到地址：`errorParams = { code, signal }`。 */
  | 'tunnelErrorExited'
  /** Cloudflare 边缘对 Quick Tunnel 限流（stderr 有 429 / 1015），重试也全撞在窗口内。 */
  | 'tunnelErrorRateLimited'
  /** 下载/解包失败（已脱敏，无参数）。 */
  | 'tunnelErrorDownload'
  /** 已经在运行，拒绝重复启动。 */
  | 'tunnelErrorAlreadyRunning'

/**
 * 平台/架构 -> cloudflared 归档后缀。
 *
 * **架构必须能单独传**，不能读 `process.arch`：
 * 2026-10-20 CI 实锤 —— 旧实现里 platform 是参数、arch 却写死 `process.arch`，
 * 于是 `archSuffix('linux')` 在 macOS runner（arm64）上返回 `linux-arm64`，
 * 而调用方要的是「linux 平台该用哪个官方归档」。同一函数里 platform 可控、
 * arch 不可控，是**自相矛盾的设计**；测试在 macOS 上红、Linux 上绿，全平台矩阵
 * （ubuntu/windows/macos × 两个 Node 版本）里只有 Linux 那两格能过。
 *
 * 两个参数都带默认值时保持旧行为（本机平台 + 本机架构）；显式传入时，
 * 结果只由入参决定 —— 这才让「算一个别的平台的后缀」成为可能。
 */
export function archSuffix(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  if (platform === 'linux') {
    switch (arch) {
      case 'x64':
        return 'linux-amd64'
      case 'arm64':
        return 'linux-arm64'
      default:
        throw new Error(`cloudflared 尚不支持 ${arch} 架构（${platform}）。`)
    }
  }
  if (platform === 'win32') {
    // 官方资产只有 `cloudflared-windows-amd64.exe` 与 `-386.exe`，
    // **没有** arm64 的 exe；不要凭空拼一个会 404 的名字。
    switch (arch) {
      case 'x64':
        return 'windows-amd64.exe'
      case 'ia32':
        return 'windows-386.exe'
      default:
        throw new Error(`cloudflared 尚不支持 ${arch} 架构（${platform}）。`)
    }
  }
  if (platform === 'darwin') {
    switch (arch) {
      case 'x64':
        return 'darwin-amd64.tgz'
      case 'arm64':
        return 'darwin-arm64.tgz'
      default:
        throw new Error(`cloudflared 尚不支持 ${arch} 架构（${platform}）。`)
    }
  }
  throw new Error(`cloudflared 尚不支持 ${platform} 平台。`)
}

/** cloudflared 可执行文件名：Windows 必须带 `.exe`，否则 `spawn` 找不到。 */
export function cloudflaredBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
}

/** deb 兜底仓库使用的架构名（`amd64`/`arm64`/`386`，与官方归档名不同）。 */
function debArch(arch: string = process.arch): string {
  switch (arch) {
    case 'x64':
      return 'amd64'
    case 'arm64':
      return 'arm64'
    case 'ia32':
      return '386'
    default:
      return 'amd64'
  }
}

/**
 * cloudflared 的**唯一**版本号（导出给测试与配置文本用）。
 *
 * ⚠️ 「钉版本」必须只有一处事实来源：2.5.1 及之前 GitHub 基线钉 `2024.11.1`，
 * 而 deb 兜底 URL 里写死了另一个版本 `2026.10.1` —— 同一个函数对「装哪个版本」
 * 给出两个不同答案，等于**没有钉住**。现在 deb URL 也从这里派生。
 */
export const CLOUDFLARED_VERSION = '2026.12.0'
const OFFICIAL_BASE =
  `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-`

/**
 * 国内镜像（AtomGit Release，固定 tag `mirror`，全部官方附件同名同步）。
 *
 * 用户的镜像仓库：https://atomgit.com/westanke163/cloudflared-mirror
 * 直链格式：
 * `https://api.atomgit.com/api/v5/repos/westanke163/cloudflared-mirror/releases/mirror/attach_files/<文件名>/download`
 *
 * 文件名与官方完全一致（`cloudflared-<archSuffix>`），版本更新后直链不变，
 * 所以这里**不带版本号**；`CLOUDFLARED_VERSION` 只约束官方 GitHub / deb 兜底。
 * 2026-12-14 实测国内 CDN ~11.6 MB/s，GitHub 直连 ~0.03 MB/s。
 */
export const ATOMGIT_MIRROR_BASE =
  'https://api.atomgit.com/api/v5/repos/westanke163/cloudflared-mirror/releases/mirror/attach_files/cloudflared-'

/** 国内镜像上的 cloudflared 下载地址（填官方同名附件）。 */
export function cloudflaredMirrorUrl(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  return `${ATOMGIT_MIRROR_BASE}${archSuffix(platform, arch)}/download`
}

/** 官方 GitHub 下载地址（镜像失败时的第二源）。 */
export function cloudflaredOfficialUrl(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  return `${OFFICIAL_BASE}${archSuffix(platform, arch)}`
}

/**
 * 官方 deb 兜底仓库（GitHub 被墙时回退）。
 *
 * `pkg.cloudflare.com` 是 Cloudflare 官方仓库，实测在 GitHub 直连被墙的机器上可达可用
 * （见 PITFALLS §国内下载 cloudflared 必须择源）。仅在官方 GitHub 失败时兜底，
 * 不改变「默认先 GitHub」的语义。
 *
 * 版本**从 `CLOUDFLARED_VERSION` 派生**，不再写死第二个版本号。
 */
export function debFallbackUrl(debArch: string): string {
  return `https://pkg.cloudflare.com/cloudflared/pool/main/c/cloudflared/cloudflared_${CLOUDFLARED_VERSION}_${debArch}.deb`
}

/** 单跳下载结果（含重定向所需的 `Location`）。 */
interface DownloadHop {
  ok: boolean
  status: number
  body: Buffer
  /** 3xx 的 `Location` 头（相对地址由调用方按当前 URL 解析）。 */
  location?: string
}

/** 重定向状态码：Release 资产在三站都是「302 到另一台 CDN」，不跟就是必然下载失败。 */
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308])

/** 最多跟几跳。签名 CDN 一般只跳一次，5 跳足够兜住中间多一层边缘调度。 */
const MAX_REDIRECTS = 5

/** 下载结果：`ok` 只看**最终**一跳的状态码。 */
export interface DownloadResult {
  ok: boolean
  status: number
  body: Buffer
}

/** 下载进度回调：已收到字节数 / Content-Length（未知为 -1）。 */
export type DownloadProgress = (received: number, total: number) => void

/**
 * 用原生 `node:https` 下载完整文件（Buffer），配合 `setTimeout` 硬销毁 socket。
 *
 * 为什么不用全局 `fetch`：被墙网络的 TCP 连接是「半开挂起」，Node 24 的 `fetch`（undici）
 * 对这类连接**不响应 `AbortController.abort()`**（实测 15s 超时根本不触发，请求永久挂起）。
 * 而 `req.destroy()` 从 socket 层直接掐断，必然立刻触发 `error`/`abort` 回调返回。
 * 见 PITFALLS §国内下载 cloudflared 必须择源（真机实测：GitHub 被墙连接 fetch 超时失效）。
 *
 * 超时语义：`ms` 只约束「到响应头为止」（连接/TTFB），且是**整条重定向链**的预算。
 * 一旦收到最终响应头进入流传，就放开，让大文件（deb ≈20MB）慢慢下完——否则会把
 * 「下载慢」误判成「超时源不可达」。
 *
 * ## 为什么必须跟跳（issue IL1X2U）
 *
 * GitHub / Gitee / AtomGit 的 Release 资产**本来就走重定向分发**（302 →
 * `release-assets.githubusercontent.com` / `attach_files/.../download` /
 * `file-cdn.gitcode.com`）。`node:https` 的 `get()` 只发一跳、`statusOk` 只认 2xx，
 * 于是三条源全部「HTTP 302」被判失败——功能上线以来在正常网络下也从未下载成功过。
 *
 * 跳转目标都是**带签名、有时效**的临时地址：`Location` 的查询串必须原样保留；
 * 每一跳都只带 `User-Agent`（不重放 `Authorization`/`Cookie`），跨域到 CDN 才不会 403。
 *
 * 返回 `{ ok, status, body }`：`ok/status` 来自**最终**一跳；超过 `MAX_REDIRECTS`
 * 抛错（不发第 6 跳请求）。
 */
export async function downloadHttps(
  url: string,
  ms: number,
  onProgress?: DownloadProgress,
): Promise<DownloadResult> {
  const deadline = Number.isFinite(ms) ? Date.now() + ms : Number.POSITIVE_INFINITY
  let current = url
  for (let hop = 0; ; hop += 1) {
    const remaining = deadline === Number.POSITIVE_INFINITY ? ms : deadline - Date.now()
    if (remaining <= 0) throw new Error(`连接${ms}ms无响应：${url}`)
    const res = await downloadHop(current, remaining, onProgress)
    if (!REDIRECT_STATUS.has(res.status)) return { ok: res.ok, status: res.status, body: res.body }
    if (res.location === undefined) {
      throw new Error(`HTTP ${res.status} 缺少 Location：${current}`)
    }
    if (hop >= MAX_REDIRECTS) {
      throw new Error(`重定向次数过多（>${MAX_REDIRECTS}）：${url}`)
    }
    // `new URL(location, current)` 同时处理绝对与相对 Location，并**原样保留查询串**
    // （签名在 query 里）。下一跳重新构造 headers，天然不会带上 Cookie/Authorization。
    current = new URL(res.location, current).href
  }
}

/** 发一跳 GET；遇到 3xx 立即读完响应头返回（不把重定向响应当正文下载）。 */
async function downloadHop(url: string, ms: number, onProgress?: DownloadProgress): Promise<DownloadHop> {
  // 仅支持 http/https；本模块下载源都是 https。
  const mod = url.startsWith('http:') ? await import('node:http') : await import('node:https')
  return await new Promise<DownloadHop>((resolve, reject) => {
    let settled = false
    let timer: NodeJS.Timeout | undefined
    const finish = (action: () => void): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      action()
    }
    const req = mod.get(url, { headers: { 'User-Agent': 'dsh-remote-bridge' } }, (response) => {
      const status = response.statusCode ?? 0
      if (REDIRECT_STATUS.has(status)) {
        const location = response.headers.location
        response.resume()
        finish(() => resolve({
          ok: false,
          status,
          body: Buffer.alloc(0),
          ...(typeof location === 'string' ? { location } : {}),
        }))
        return
      }
      // 收到响应头：超时目标已达成，放开，让响应流慢慢收。
      if (timer !== undefined) clearTimeout(timer)
      const total = Number(response.headers['content-length'] ?? -1)
      const chunks: Buffer[] = []
      let received = 0
      response.on('data', (c) => {
        const buf = c as Buffer
        chunks.push(buf)
        received += buf.length
        onProgress?.(received, total)
      })
      response.on('error', (cause) => finish(() => reject(new Error(`下载中止：${url}（${cause.message}）`))))
      response.on('end', () => {
        finish(() => resolve({ ok: statusOk(status), status, body: Buffer.concat(chunks) }))
      })
    })
    // 到「响应头」为止硬超时：连接挂起/被墙/TTFB 太久都在这掐断。
    timer = setTimeout(() => {
      req.destroy(ms < Number.POSITIVE_INFINITY ? new Error(`连接${ms}ms无响应：${url}`) : undefined)
    }, ms)
    req.on('error', (cause) => finish(() => reject(new Error(`下载失败：${url}（${cause.message}）`))))
    req.on('close', () => { if (timer !== undefined) clearTimeout(timer) })
  })
}

function statusOk(code: number | undefined): boolean {
  return typeof code === 'number' && code >= 200 && code < 300
}

/**
 * 校验下载到的字节是否匹配期望的 SHA-256。
 *
 * 大小写不敏感、允许 `sha256:` 前缀（常见发行格式）。**长度不对一律 false** ——
 * 不做「宽松接受」：一个 3 字符的期望值只可能是配置错误，接受它就是放弃校验。
 */
export function verifySha256(bytes: Uint8Array, expectedHex: string): boolean {
  const normalized = expectedHex.trim().replace(/^sha256:/i, '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(normalized)) return false
  const actual = createHash('sha256').update(bytes).digest('hex')
  return actual === normalized
}

/**
 * 期望的校验和：读 `CLOUDFLARED_SHA256` 环境变量。
 *
 * 空串/纯空白视为**没有声明**（返回 undefined）—— 否则「随手 export 一个空值」
 * 会让所有下载都被判成不匹配。
 */
export function expectedSha256From(): string | undefined {
  const raw = process.env.CLOUDFLARED_SHA256?.trim() ?? ''
  return raw === '' ? undefined : raw
}

/**
 * 把下载/解包错误**脱敏**成可以对外（与本机日志）说的一行字。
 *
 * ## 为什么需要它
 *
 * 底层错误有三类敏感残留：
 * 1. **完整 URL** —— `downloadHttps` 的 `` `下载失败：${url}（${cause.message}）` ``，
 *    而镜像 URL 可能带 token（`https://mirror/token/...`）；
 * 2. **绝对路径** —— `execFile('dpkg-deb', ...)` 的错误形如
 *    `Command failed: dpkg-deb -x /home/user/.../x.deb /home/user/.../dir`；
 * 3. 两者都可能被 `router.ts` 原样塞进 502 响应体。
 *
 * ## 取舍
 *
 * 保留**可诊断的线索**（host 名、文件名），去掉**不该外传的部分**（完整 URL、目录）。
 * 一句话：能说「哪个源、哪个文件」；不能说「你家目录长什么样、URL 里那个 token 是什么」。
 */
export function sanitizeDownloadError(message: string): string {
  let safe = message
  // 1) URL → host（保留可诊断性）。
  safe = safe.replace(/https?:\/\/[^\s）)（("']+/gi, (raw) => {
    try {
      return `host:${new URL(raw).host}`
    } catch {
      return 'host:unknown'
    }
  })
  // 2) 绝对路径 → basename。
  //    只匹配「以 / 或盘符开头、且至少含一个分隔符」的串，避免把 `HTTP 404` 这类误伤。
  safe = safe.replace(/(?:[A-Za-z]:)?(?:\/[^\s:：/（）()]+)+\/?/g, (raw) => {
    const trimmed = raw.replace(/[\/]+$/, '')
    const base = trimmed.split(/[\\/]/).pop() ?? trimmed
    return base === '' ? trimmed : base
  })
  return safe
}

/** 环境变量注入的下载源配置；空则回退官方。 */
function mirrorBase(): string {
  return process.env.CLOUDFLARED_MIRROR?.trim() ?? ''
}

/**
 * 判定当前下载源是否为「Deb 仓库」。用 `deb+` 前缀声明：后续拼一个 `https://...deb` 完整地址。
 * 例：`CLOUDFLARED_MIRROR=deb+https://pkg.cloudflare.com/cloudflared/pool/main/c/cloudflared/cloudflared_2026.10.1_amd64.deb`
 * 与「裸二进制基址」镜像（拼 `cloudflared-linux-amd64`）区分开。
 */
export function isDebSource(): boolean {
  return mirrorBase().startsWith('deb+')
}

/**
 * 返回要下载的主源 URL：deb 源返回完整 .deb 地址；裸镜像基址拼架构后缀；
 * 未设置 `CLOUDFLARED_MIRROR` 时默认用国内 AtomGit 镜像（失败再回退官方 GitHub）。
 *
 * **platform/arch 都能显式传入**（2026-10-20 CI 实锤后加）：旧实现里
 * `downloadUrlFor()` 走 `archSuffix()` 的默认参数 —— 也就是**本机** platform/arch。
 * 于是这个函数在 macOS runner 上直接抛「尚不支持 darwin 平台」，
 * 而它要回答的问题其实是「linux 的 cloudflared 该从哪下」。
 *
 * 默认值保持本机（生产调用点 `ensureCloudflared` 就在 linux 上跑，行为不变），
 * 但显式传入后结果只由入参决定 —— 这才让「算别的平台的 URL」成为可能，
 * 也让测试不依赖跑在什么机器上。
 */
export function downloadUrlFor(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  const suffix = archSuffix(platform, arch)
  const mirror = mirrorBase()
  if (mirror === '') return `${ATOMGIT_MIRROR_BASE}${suffix}/download`
  if (mirror.startsWith('deb+')) return mirror.slice(4)
  return `${mirror}${suffix}`
}

/** 从进程输出文本提取 `trycloudflare.com` 地址；找不到返回 null。 */
export function extractQuickTunnelUrl(text: string): string | null {
  const match = /https:\/\/([a-z0-9-]+\.trycloudflare\.com)/i.exec(text)
  return match?.[1] ? `https://${match[1]}` : null
}

/**
 * issue #IL479C：从 cloudflared 的 stdout/stderr 解析 `Retry-After` 秒数。
 *
 * 两种都认（大小写不敏感）：
 * - `Retry-After: 1234`（HTTP 风格冒号）；
 * - `retry_after=1234` / `retry_after: 1234` / `retry_after 1234`（结构化日志风格）。
 *
 * 解析不到返回 undefined —— 调用方据此维持旧的「3 次 5s/10s 退避」行为，
 * 而不是自己编一个等待时长。
 */
const RETRY_AFTER_PATTERNS = [
  /Retry-After:\s*(\d+)/i,
  /retry_after[=: ]\s*(\d+)/i,
] as const

export function parseRetryAfterSec(text: string): number | undefined {
  for (const pattern of RETRY_AFTER_PATTERNS) {
    const match = pattern.exec(text)
    if (match?.[1] === undefined) continue
    const sec = Number(match[1])
    if (Number.isFinite(sec) && sec >= 0) return sec
  }
  return undefined
}

/** issue #IL479C：限流文案复用一处，首轮预约与自动重试刷新都走 `setError`。 */
const RATE_LIMIT_MESSAGE =
  'Cloudflare is rate-limiting quick tunnels (429/1015). Wait a few minutes and retry.'

/**
 * 确保 cloudflared 可执行文件就位：先看 `dataDir/cloudflared` 是否已存在，否则下载。
 * 返回可执行文件绝对路径。
 *
 * 下载失败会把错误抛给调用方（router -> 面板可见），不会把半个文件当「已就位」——
 * 用临时文件 + rename 原子落盘。
 *
 * @param report 可选进度上报：下载/解包过程各阶段推进时回调（前端据此渲染进度条）。
 */
export async function ensureCloudflared(
  dataDir: string,
  report?: (a: TunnelActivity) => void,
): Promise<string> {
  report?.({ stage: 'locating', labelKey: 'tunnelStageLocating', percent: null })
  // 顺序：本插件自己下的 → DSH 生态缓存 → PATH。命中就**不再下载**，
  // 这也是 Windows 用户「机器上已经有 cloudflared、插件却永远下载失败」的修复（issue #1）。
  const found = await findExistingCloudflared(dataDir)
  if (found !== null) {
    report?.({ stage: 'locating', labelKey: 'tunnelStageBinaryFound', percent: 100 })
    return found
  }
  await mkdir(dataDir, { recursive: true })
  const destination = path.join(dataDir, cloudflaredBinaryName())

  // 取源顺序：显式 `CLOUDFLARED_MIRROR`（若设）→ 国内 AtomGit 镜像 → 官方 GitHub →
  // 官方 deb 兜底（仅 Linux：deb 靠 `dpkg-deb` 解包，Windows/macOS 没有这个工具，
  // 也没有对应 deb 资产）。镜像与 deb 兜底都只在上一源失败后才尝试。
  // 逐个尝试，命中即落盘；全部失败则抛出带具体原因的错误（面板可见）。
  const explicit = mirrorBase()
  const candidates: Array<{ url: string; deb: boolean }> =
    explicit !== ''
      ? [{ url: downloadUrlFor(), deb: isDebSource() }]
      : [
          { url: cloudflaredMirrorUrl(), deb: false },
          { url: cloudflaredOfficialUrl(), deb: false },
          ...(process.platform === 'linux' ? [{ url: debFallbackUrl(debArch()), deb: true }] : []),
        ]

  // 期望校验和：声明了就**强校验**（不匹配即拒绝落盘），没声明就放行但把
  // 「未校验」显式上报。理由见文件头 H5 那一段与 `verifySha256` 的注释。
  const expected = expectedSha256From()

  const errors: string[] = []
  for (const { url, deb } of candidates) {
    report?.({
      stage: 'downloading',
      labelKey: deb ? 'tunnelStageDownloadDeb' : 'tunnelStageDownloadGithub',
      percent: null,
    })
    try {
      const res = await downloadHttps(url, 15_000, (received, total) => {
        const percent = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : null
        if (percent !== null) {
          const mb = (received / 1024 / 1024).toFixed(1)
          const all = (total / 1024 / 1024).toFixed(1)
          report?.({
            stage: 'downloading',
            labelKey: 'tunnelStageDownloadProgress',
            labelParams: { mb, all },
            percent,
          })
        }
      })
      if (!res.ok) {
        errors.push(`HTTP ${res.status}`)
        continue
      }
      // ---- 校验（H5）----
      if (expected !== undefined && !verifySha256(res.body, expected)) {
        // 声明了期望值却对不上 → **拒绝落盘**，并尝试下一个源。
        // 报错本身也脱敏（不含完整 URL）。
        errors.push('SHA-256 mismatch')
        continue
      }
      if (expected === undefined) {
        // 没有校验和可用：放行，但让这件事**可见**（UI 显示「未校验」标记）。
        report?.({
          stage: 'downloading',
          labelKey: 'tunnelStageDownloadUnverified',
          percent: 100,
        })
      }
      if (deb) {
        report?.({ stage: 'unpacking', labelKey: 'tunnelStageUnpackDeb', percent: null })
        return writeFromDeb(dataDir, res.body, url)
      }
      if (isTarball(url)) {
        report?.({ stage: 'unpacking', labelKey: 'tunnelStageUnpackTgz', percent: null })
        return writeFromTgz(dataDir, res.body, url)
      }
      report?.({ stage: 'unpacking', labelKey: 'tunnelStageWriteBinary', percent: null })
      // 临时名同样带随机后缀（#11）：并发调用共用 `.tmp-<pid>` 时，A 的 rename 可能
      // 拿到 B 写了一半的文件，或 B 的 writeFile 截断 A 正在 rename 的源。
      const tmp = path.join(dataDir, `.cloudflared.tmp-${process.pid}-${randomBytes(6).toString('hex')}`)
      await writeFile(tmp, res.body)
      await chmod(tmp, 0o755)
      await rename(tmp, destination)
      return destination
    } catch (cause) {
      // 脱敏后再收集（H7）：完整 URL 与绝对路径都不留。
      errors.push(sanitizeDownloadError(cause instanceof Error ? cause.message : String(cause)))
    }
  }
  // 只报**数量与源的 host**，不报完整 URL 列表 —— 后者可能带镜像 token。
  const triedHosts = [...new Set(candidates.map((c) => {
    try { return new URL(c.url).host } catch { return 'unknown' }
  }))].join(', ')
  throw new Error(
    `下载 cloudflared 失败（已尝试 ${candidates.length} 个源：${triedHosts}）`
    + (errors.length === 0 ? '' : `；原因：${errors.join('；')}`),
  )
}

/** 下载 URL 是否是 tar.gz / tgz 归档（darwin 资产是 `.tgz`）。 */
function isTarball(url: string): boolean {
  try {
    return /\.(tgz|tar\.gz)$/i.test(new URL(url).pathname)
  } catch {
    return false
  }
}

async function isFile(candidate: string): Promise<boolean> {
  try {
    return (await stat(candidate)).isFile()
  } catch {
    return false
  }
}

/**
 * 在磁盘上找一个可复用的 cloudflared，找不到返回 null。
 *
 * 1. `<dataDir>/cloudflared[.exe]` —— 本插件自己下载的；
 * 2. `<dataDir>/../cloudflared-bin/`、`~/.dsh/cloudflared-bin/` —— DSH 生态
 *    （其他 DSH 插件）已经下过的缓存；
 * 3. `PATH` 里的 `cloudflared[.exe]` —— 用户系统级安装。
 *
 * 第 2/3 步是 issue #1 要求的：Windows 用户机器上已有
 * `2026.9.3-win32-x64.exe`，插件却只认 `<dataDir>/cloudflared`，于是每次都走下载。
 *
 * 安全边界：只接受**普通文件**，且必须在上述三个位置之一（不递归、不 glob）；
 * PATH 是用户自己控制的进程环境，能改写 PATH 的攻击者本来就能劫持 node 本身。
 */
async function findExistingCloudflared(dataDir: string): Promise<string | null> {
  const own = path.join(dataDir, cloudflaredBinaryName())
  if (await isFile(own)) return own

  const ext = process.platform === 'win32' ? '.exe' : ''
  const cacheDirs = new Set([
    path.join(path.dirname(dataDir), 'cloudflared-bin'),
    path.join(homedir(), '.dsh', 'cloudflared-bin'),
  ])
  for (const dir of cacheDirs) {
    const hit = await findInCacheDir(dir, ext)
    if (hit !== null) return hit
  }
  return findOnPath()
}

async function findInCacheDir(dir: string, ext: string): Promise<string | null> {
  const fixed = path.join(dir, `cloudflared${ext}`)
  if (await isFile(fixed)) return fixed
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return null
  }
  // mgw 的落盘名是 `<version>-<platform>-<arch>[.exe]`；同平台同架构可能留了多个版本，
  // 按版本号从大到小取第一个存在的。
  const suffix = `-${process.platform}-${process.arch}${ext}`
  const matches = names
    .filter((name) => name.endsWith(suffix))
    .sort((a, b) => compareVersion(b.slice(0, -suffix.length), a.slice(0, -suffix.length)))
  for (const name of matches) {
    const candidate = path.join(dir, name)
    if (await isFile(candidate)) return candidate
  }
  return null
}

function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  const n = Math.max(pa.length, pb.length)
  for (let i = 0; i < n; i += 1) {
    const delta = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (delta !== 0) return delta
  }
  return 0
}

async function findOnPath(): Promise<string | null> {
  const exe = cloudflaredBinaryName()
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter((dir) => dir !== '')
  for (const dir of dirs) {
    const candidate = path.join(dir, exe)
    if (await isFile(candidate)) return candidate
  }
  return null
}

/**
 * 从 `.deb` 包字节中提取 `usr/bin/cloudflared`，原子落到 `dataDir/cloudflared`。
 * 不调用系统 `dpkg -i`（避免污染包数据库），只做解包 + 提取。
 *
 * 失败时抛出的错误**已脱敏**：`execFile` 的原始错误含两个绝对路径
 * （deb 与解包目录），直接外传会泄露本机目录结构。
 *
 * 导出仅供回归测试用（#11 并发竞态）：生产入口是 `ensureCloudflared`。
 */
export async function writeFromDeb(dataDir: string, debBuffer: Buffer, url: string): Promise<string> {
  await mkdir(dataDir, { recursive: true })
  // 临时名必须**每次调用唯一**，不能只用 pid：插件跑在 DSH 主进程内，同一 pid 会并发
  // 处理多个 create 请求（客户端超时重试是常态），同名临时文件会让两个解包链路互相
  // 踩——先完成者的 finally rm 会删掉后写者刚落的 deb，dpkg-deb 报「读取归档失败:
  // 没有那个文件或目录」（2026-11-04 真机复现，#11）。随机后缀从根上消除共享名。
  const uniq = `${process.pid}-${randomBytes(6).toString('hex')}`
  const debPath = path.join(dataDir, `.cloudflared.deb-${uniq}`)
  const extractDir = path.join(dataDir, `.cloudflared-extract-${uniq}`)
  await writeFile(debPath, debBuffer)
  await mkdir(extractDir, { recursive: true })
  try {
    await new Promise<void>((resolve, reject) => {
      execFile('dpkg-deb', ['-x', debPath, extractDir], (err) => {
        if (err === null) {
          resolve()
          return
        }
        // 只保留 basename 与退出状态：绝对路径在这条错误里出现过（H7）。
        reject(new Error(sanitizeDownloadError(`dpkg-deb 解包失败：${err.message}`)))
      })
    })
    const inner = path.join(extractDir, 'usr', 'bin', 'cloudflared')
    const out = path.join(dataDir, cloudflaredBinaryName())
    // 解包里没有那个二进制（损坏的 deb / 结构不符）必须明确报错，
    // 而不是把空文件当成功 —— 否则下一次 spawn 会在更难懂的地方失败。
    const bin = await readFile(inner)
    if (bin.byteLength === 0) throw new Error('解包后的 cloudflared 为空文件')
    await writeFile(out, bin)
    await chmod(out, 0o755)
    return out
  } finally {
    await rm(debPath, { force: true }).catch(() => {})
    await rm(extractDir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * 从 darwin 官方的 `.tgz` 归档中解出 `cloudflared`，原子落到 `dataDir/cloudflared`。
 *
 * macOS 资产是 `cloudflared-darwin-<arch>.tgz`（不是裸二进制，也没有 deb），
 * 必须解包。用系统 `tar`（macOS 自带 bsdtar，Windows 10+ 也自带）而不是引入新依赖。
 *
 * 错误脱敏同 `writeFromDeb`：`execFile` 的原始错误含绝对路径。
 * 导出仅供回归测试用，生产入口是 `ensureCloudflared`。
 */
export async function writeFromTgz(dataDir: string, tgzBuffer: Buffer, url: string): Promise<string> {
  await mkdir(dataDir, { recursive: true })
  const uniq = `${process.pid}-${randomBytes(6).toString('hex')}`
  const archivePath = path.join(dataDir, `.cloudflared.tgz-${uniq}`)
  const extractDir = path.join(dataDir, `.cloudflared-extract-${uniq}`)
  await writeFile(archivePath, tgzBuffer)
  await mkdir(extractDir, { recursive: true })
  try {
    await new Promise<void>((resolve, reject) => {
      execFile('tar', ['-xzf', archivePath, '-C', extractDir], (err) => {
        if (err === null) {
          resolve()
          return
        }
        reject(new Error(sanitizeDownloadError(`tar 解包失败：${err.message}`)))
      })
    })
    const inner = path.join(extractDir, 'cloudflared')
    const out = path.join(dataDir, cloudflaredBinaryName())
    const bin = await readFile(inner)
    if (bin.byteLength === 0) throw new Error('解包后的 cloudflared 为空文件')
    await writeFile(out, bin)
    await chmod(out, 0o755)
    return out
  } finally {
    await rm(archivePath, { force: true }).catch(() => {})
    await rm(extractDir, { recursive: true, force: true }).catch(() => {})
  }
}

/** `enabled` 偏好的读/写口，由宿主注入（数据库或内存），管理器本身不碰存储。 */
export interface TunnelEnabledStore {
  read(): boolean
  write(enabled: boolean): void
}

/** 一次 cloudflared 子进程生命周期 + 对外状态机。 */
/**
 * Quick Tunnel 启动参数。失败重试的退避与超时由实现固定，不在此暴露；
 * 这里只给测试注入 subprocess seam，生产代码不要传。
 */
export interface StartQuickOptions {
  /** 仅测试注入：替换 spawn；默认走 node:child_process.spawn。 */
  spawnFn?: typeof spawn
  /** 仅测试注入：替换退避 sleep；默认 setTimeout。 */
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** issue #IL479C 测试注入：替换当前时间读数；默认 Date.now。 */
  nowFn?: () => number
  /** issue #IL479C 测试注入：替换自动重试定时器；默认 setTimeout（自动 unref）。 */
  scheduleFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
}

/** 单次 spawn 失败的结算；`retryAfterSec` 是 issue #IL479C 新增的限流时间提示。 */
type QuickFailure = {
  code: string
  signal: string
  rateLimited: boolean
  retryAfterSec?: number
}

/** 单次 spawn 尝试的结算。 */
type QuickAttemptResult =
  | { kind: 'url' }
  | { kind: 'aborted' }
  | { kind: 'failed'; failure: QuickFailure }

export class CloudflaredTunnelManager {
  private process: ChildProcess | null = null
  private url: string | null = null
  private channel: TunnelChannel | null = null
  private errorText: string | undefined = undefined
  private errorKey: TunnelErrorKey | undefined = undefined
  private errorParams: Record<string, string | number> | undefined = undefined
  private listeners: Array<() => void> = []
  private activity: TunnelActivity = { stage: 'idle', labelKey: '', percent: null }
  /** 进行中的 startQuick 重试循环控制器；stop() 用它中断退避/重试。 */
  private startController: AbortController | null = null
  /** issue #IL479C：预约的一次性自动重试计时器；stop()/新一轮启动必须清掉。 */
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  /** issue #IL479C：下次自动重试的 epoch 毫秒，仅对外暴露在 publicState。 */
  private nextRetryAt: number | undefined = undefined

  constructor(private readonly enabledStore?: TunnelEnabledStore) {}

  /** 用户是否选择开启 Cloudflare 隧道（没有注入存储时按关闭处理）。 */
  get enabled(): boolean {
    return this.enabledStore?.read() ?? false
  }

  /**
   * 落盘「是否开启」并通知订阅者。
   *
   * 只写偏好，不动进程：调用方（create/stop 路由）自己决定起停。这样进程意外退出时
   * 偏好仍然是用户最后一次的选择，面板不会自己变成未勾选。
   */
  setEnabled(enabled: boolean): TunnelPublicState {
    this.enabledStore?.write(enabled)
    this.emit()
    return this.publicState
  }

  /** 当前进行中任务的阶段进度（无任务时 stage 为 idle）。 */
  get activityState(): TunnelActivity {
    return this.activity
  }

  /** 上报一条阶段进度（前端轮询 /cloudflare/activity 可见）。 */
  reportActivity(a: TunnelActivity): void {
    this.activity = a
    this.emit()
  }

  /** 任务结束（成功或失败）时清空进行中进度。 */
  clearActivity(): void {
    this.activity = { stage: 'idle', labelKey: '', percent: null }
    this.emit()
  }

  /**
   * 是否有隧道在运行 —— 管理面鉴权的**判据 0**。
   *
   * 判据取自**进程持有状态**，不是请求头，所以它对「隧道把外部流量转进 127.0.0.1」
   * 这条绕过路径 100% 可靠：不管转发进来的请求长什么样，只要隧道开着，管理面就关门。
   * 见 `auth.ts` 的 `adminRefusal` 与 `PITFALLS.md` §隧道让回环判据失效。
   *
   * `running` 与 `publicState.running` 是同一个表达式（同一份真相），这里单独暴露是为了
   * 让鉴权层不必构造一个含 url 的视图对象 —— 少一处把地址带进意外地方的机会。
   */
  get tunnelActive(): boolean {
    return this.process !== null && !this.process.killed
  }

  get publicState(): TunnelPublicState {
    return {
      channel: this.channel,
      url: this.url,
      running: this.tunnelActive,
      enabled: this.enabled,
      ...(this.errorText === undefined ? {} : { error: this.errorText }),
      ...(this.errorKey === undefined ? {} : { errorKey: this.errorKey }),
      ...(this.errorParams === undefined ? {} : { errorParams: this.errorParams }),
      ...(this.nextRetryAt === undefined ? {} : { nextRetryAt: this.nextRetryAt }),
    }
  }

  /** 订阅状态变化；返回取消函数。 */
  onStatus(cb: () => void): () => void {
    this.listeners.push(cb)
    return () => this.offStatus(cb)
  }

  /** 取消一个状态订阅（onStatus 返回的函数与 waitForUrl 共用）。 */
  private offStatus(cb: () => void): void {
    this.listeners = this.listeners.filter((fn) => fn !== cb)
  }

  private emit(): void {
    for (const fn of this.listeners) fn()
  }

  /**
   * 记录一次错误。`error` 保留脱敏后的短消息（兜底/日志），
   * `errorKey` + `errorParams` 供客户端本地化（优先级 errorKey > error）。
   */
  private setError(errorKey: TunnelErrorKey, message: string, errorParams?: Record<string, string | number>): void {
    this.errorText = message
    this.errorKey = errorKey
    this.errorParams = errorParams
    this.emit()
  }

  /**
   * 启动一次 Quick Tunnel。
   *
   * Quick Tunnel 的随机域名由 Cloudflare 边缘分配，偶发会在拿到地址前就退出
   * （Cloudflare 1015 限流、invalid UUID length:0 等，issue IL2W5T）。旧实现只 spawn
   * 一次就报 `tunnelErrorExited`，用户只能手动重试。这里改成**最多 3 次**、每次失败
   * 递增退避 1s→2s、单次启动 15s 超时，且全程可被外部 [stop] 中断；全部失败才落结构化
   * `tunnelErrorExited`，阶段键沿用 `tunnelStageStarting`，不新增跨端词典项。
   *
   * issue #IL479C：命中带 `Retry-After` 的 429/1015 时跳出上述循环，按服务端给的
   * 时刻只预约**一次**自动重试（缓存同一份 exe/port）；自动重试那次仍限流则刷新
   * 状态与错误文案后交回用户，不再排下一次定时器。
   *
   * @param exe cloudflared 可执行文件路径（来自 [ensureCloudflared]）
   * @param port bridge 监听端口，cloudflared 把外网请求转发到 localhost:port
   * @param opts 仅测试注入用；生产调用不要传。
   */
  async startQuick(exe: string, port: number, opts: StartQuickOptions = {}): Promise<TunnelPublicState> {
    // issue #IL479C：用户重新点「开隧道」= 自己接手，作废上一次预约的自动重试。
    this.clearRetryTimer()
    this.nextRetryAt = undefined
    return await this.runQuick(exe, port, opts, false)
  }

  /** issue #IL479C：清掉预约的自动重试计时器（stop / 新一轮启动 / 卸载共用）。 */
  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  /**
   * issue #IL479C：真正的启动循环。`isAutoRetry=true` 表示这次由限流计时器触发，
   * 于是「仍限流」分支只刷新状态，不再排下一次定时器（每次限流事件最多自动重试一次）。
   */
  private async runQuick(
    exe: string,
    port: number,
    opts: StartQuickOptions,
    isAutoRetry: boolean,
  ): Promise<TunnelPublicState> {
    if (this.process !== null && !this.process.killed) {
      // 结构化：客户端按 `tunnelErrorAlreadyRunning` 本地化，不需要读懂这句英文。
      // 这里抛 Error 而不是 ApiError：调用方（router）会把它包成 502/409，
      // 错误键通过 activity/state 传达，不走异常消息。
      throw new Error('Tunnel is already running; stop it first.')
    }
    this.errorText = undefined
    this.errorKey = undefined
    this.errorParams = undefined
    this.nextRetryAt = undefined
    this.reportActivity({ stage: 'starting', labelKey: 'tunnelStageStarting', percent: null })

    // 重试/退避/超时的固定口径（IL2W5T）：只在本函数内定义，不给调用方制造可漂移的配置面。
    const MAX_ATTEMPTS = 3
    const ATTEMPT_TIMEOUT_MS = 15_000
    const sleep = opts.sleepFn ?? ((ms, signal) => new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms)
      timer.unref?.()
      signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
    }))
    // issue #IL479C：计时刻度与定时器的测试 seam，只在本 interface 暴露；生产走真实 Date/setTimeout。
    const now = opts.nowFn ?? Date.now
    const schedule = opts.scheduleFn ?? ((fn: () => void, ms: number) => {
      const timer = setTimeout(fn, ms)
      timer.unref?.()
      return timer
    })

    // stop() 期间发起的重试要用一个可中断的控制器；每次 startQuick 都换新的，
    // 旧的 stop 不会误伤下一次启动。
    const runController = new AbortController()
    this.startController = runController
    const spawnFn = opts.spawnFn ?? spawn

    // 单次 spawn + 等地址：认「还活着才算我们的」，避免陈旧子进程 exit 回调
    // 把新一轮刚拿到的 url 清掉。地址由 onData 写进 this.url 并 emit。
    const spawnOnce = (): Promise<QuickAttemptResult> => new Promise((resolve) => {
      let child: ChildProcess | null = null
      let settled = false
      // issue #IL479C：累积整段的 stdout+stderr 再判定限流/Retry-After，
      // 避免关键词或数字被 chunk 边界切开时漏判。
      let output = ''
      const failureOf = (code: string, signal: string): QuickFailure => {
        const rateLimited = /\b429\b|status\s*1015|error\s*1015|TOO_MANY_REQUESTS/i.test(output)
        const retryAfterSec = parseRetryAfterSec(output)
        return {
          code,
          signal,
          rateLimited,
          ...(retryAfterSec === undefined ? {} : { retryAfterSec }),
        }
      }
      const finish = (value: QuickAttemptResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        runController.signal.removeEventListener('abort', onAbort)
        resolve(value)
      }
      const onAbort = (): void => {
        if (child !== null && !child.killed) child.kill('SIGTERM')
        finish({ kind: 'aborted' })
      }
      const timer = setTimeout(() => {
        // 超时：杀掉本轮子进程，避免它稍后打印地址造成「状态说失败、url 却冒出来」的分裂。
        if (child !== null && !child.killed) child.kill('SIGTERM')
        finish({ kind: 'failed', failure: failureOf('timeout', '?') })
      }, ATTEMPT_TIMEOUT_MS)
      timer.unref?.()
      runController.signal.addEventListener('abort', onAbort, { once: true })

      child = spawnFn(
        exe,
        ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      )
      this.process = child
      this.channel = 'quick'
      this.emit()

      const onData = (buf: Buffer): void => {
        const text = buf.toString('utf8')
        output += text
        const found = extractQuickTunnelUrl(text)
        if (found !== null && this.url === null) {
          this.url = found
          this.emit()
          finish({ kind: 'url' })
        }
      }
      child.stdout?.on('data', onData)
      child.stderr?.on('data', onData)
      child.on('exit', (code, signal) => {
        const wasThis = this.process === child
        if (!wasThis) return // 已被 stop()/新一轮接管，忽略陈旧 exit
        this.process = null
        this.channel = null
        this.emit()
        if (this.url !== null) {
          finish({ kind: 'url' })
        } else {
          finish({
            kind: 'failed',
            failure: failureOf(String(code ?? '?'), String(signal ?? '?')),
          })
        }
      })
    })

    let lastFailure: QuickFailure | null = null
    // 限流退避比普通失败更长：1s/2s 会连续撞在 Cloudflare 的限流窗口里白等，
    // 改成 5s/10s 给窗口一点恢复时间（仍可被 stop() 中断）。
    const RATE_LIMIT_BACKOFF = [5_000, 10_000]
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      if (runController.signal.aborted) {
        this.clearActivity()
        this.startController = null
        return this.publicState
      }
      const result = await spawnOnce()
      if (result.kind === 'url') {
        // 地址已由 onData 写进 this.url 并 emit；重试循环到此为止。
        this.clearRetryTimer()
        this.nextRetryAt = undefined
        this.clearActivity()
        this.startController = null
        return this.publicState
      }
      if (result.kind === 'aborted') {
        // 外部 stop()：不落错误、不继续重试，活动阶段交给 stop() 清。
        this.clearActivity()
        this.startController = null
        return this.publicState
      }
      lastFailure = result.failure
      // issue #IL479C：拿到 Retry-After 的限流立刻跳出 3 次循环（不再做 5s/10s 无效重试），
      // 按服务端给的时刻只预约一次自动重试（exe/port 原样缓存）。
      if (result.failure.rateLimited && result.failure.retryAfterSec !== undefined) {
        const sec = result.failure.retryAfterSec
        this.nextRetryAt = now() + sec * 1000
        this.setError('tunnelErrorRateLimited', RATE_LIMIT_MESSAGE, { retryAfterSec: sec })
        if (isAutoRetry) {
          // 已经自动重试过一次：刷新 nextRetryAt 与错误文案，但不再排下一次定时器。
          this.retryTimer = null
        } else {
          this.clearRetryTimer()
          this.retryTimer = schedule(() => {
            // stop()/新一轮启动会清掉 retryTimer；陈旧回调到此为止。
            if (this.retryTimer === null) return
            this.retryTimer = null
            // issue #IL479C：阶段刷新 + emit，让界面反映「正在重试」。
            this.reportActivity({ stage: 'starting', labelKey: 'tunnelStageStarting', percent: null })
            void this.runQuick(exe, port, opts, true)
          }, Math.max(0, sec * 1000))
        }
        this.url = null
        this.clearActivity()
        this.startController = null
        return this.publicState
      }
      if (attempt < MAX_ATTEMPTS) {
        const backoff = result.failure.rateLimited
          ? (RATE_LIMIT_BACKOFF[attempt - 1] ?? 10_000)
          : attempt * 1000 // 普通失败仍 1s → 2s
        await sleep(backoff, runController.signal)
        if (runController.signal.aborted) {
          this.clearActivity()
          this.startController = null
          return this.publicState
        }
      }
    }

    const code = lastFailure?.code ?? '?'
    const signal = lastFailure?.signal ?? '?'
    // 限流是外部服务端状态，快速重试只会加重；给用户明确文案，引导稍后再试。
    if (lastFailure?.rateLimited) {
      // 走到这里的限流没有 Retry-After（已被上面分支提前返回），维持旧文案与空参数。
      this.setError('tunnelErrorRateLimited', RATE_LIMIT_MESSAGE, {})
    } else {
      this.setError(
        'tunnelErrorExited',
        `cloudflared exited (code=${code}, signal=${signal}) without a tunnel URL.`,
        { code, signal },
      )
    }
    this.url = null
    this.clearActivity()
    this.startController = null
    return this.publicState
  }

  /**
   * 等待子进程把随机域名打印到 stdout（spawn 后 `url` 通常还要几秒才有）。
   *
   * 存在的理由（2.5.2）：`POST /manage/cloudflare/create` 发生在隧道**起来之前**，
   * 此刻管理面还没被判据 0 关门；一旦在这次请求里等出地址并顺带出令牌配置文本，
   * 客户端就不必在隧道运行后再打一次 `/manage/config/text`（那时必然 403，
   * 这正是「一键开隧道+出令牌」失效的根因）。
   *
   * 任一条件满足即结算：地址出现 → resolve(url)；进程退出/超时 → resolve(null)
   * （不抛，调用方据 null 决定要不要让客户端走轮询补一步）。调用方传 AbortSignal 可提前走人。
   */
  async waitForUrl(timeoutMs = 12_000, signal?: AbortSignal): Promise<string | null> {
    if (this.url !== null) return this.url
    if (this.process === null || this.process.killed) return null
    return await new Promise<string | null>((resolve) => {
      let settled = false
      const finish = (value: string | null): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.offStatus(observer)
        signal?.removeEventListener('abort', onAbort)
        resolve(value)
      }
      const observer = (): void => {
        if (this.url !== null) finish(this.url)
        else if (this.process === null || this.process.killed) finish(null)
      }
      const onAbort = (): void => finish(null)
      const timer = setTimeout(() => finish(null), timeoutMs)
      timer.unref?.()
      signal?.addEventListener('abort', onAbort, { once: true })
      this.onStatus(observer)
      // 注册后再看一眼，防地址在 await 间隙已到。
      observer()
    })
  }

  /** 停止当前隧道。 */
  stop(): TunnelPublicState {
    // issue #IL479C：先撤掉预约的自动重试，避免用户点停止 / 取消勾选后还有后台动作。
    this.clearRetryTimer()
    this.nextRetryAt = undefined
    // 重试循环中的退避/等待也要被 stop 打断，否则用户点了停止还会看到第 2/3 次重试。
    this.startController?.abort()
    this.startController = null
    const child = this.process
    if (child !== null && !child.killed) child.kill('SIGTERM')
    this.process = null
    this.channel = null
    this.url = null
    this.clearActivity()
    this.emit()
    return this.publicState
  }

  /**
   * issue #IL479C：宿主/插件卸载入口，与 stop 等价——不残留进程与后台重试计时器。
   * 当前宿主只订阅 onStatus，未显式调用；保留方法让生命周期契约可见、可测。
   */
  dispose(): TunnelPublicState {
    return this.stop()
  }

  /** 注入已抓到的地址 + 通道（命名隧道用）。 */
  setNamed(url: string): TunnelPublicState {
    this.url = url
    this.channel = 'named'
    this.emit()
    return this.publicState
  }
}
