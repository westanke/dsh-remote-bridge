/**
 * iroh 隧道（实验性）—— cloudflared 之外的第二条公网入口。
 *
 * ## 为什么需要第二个 provider
 *
 * cloudflared 的 Quick Tunnel 在**国内**的可达性取决于 Cloudflare 边缘，实测首字节常需
 * 数秒；iroh 走 QUIC 打洞 + 公共 relay 协调，在国内一侧能把建连压到亚秒级
 * （见桥仓外 `调查报告-iroh-连通性最小验证`）。但 iroh 是**端到端**协议：服务端 `serve`
 * 与客户端 `dial` 各跑一个进程，桥这里只负责服务端那一半。
 *
 * ## 与 cloudflared 的差异（决定了接口形状）
 *
 * 1. **不是 URL，是 ticket**。cloudflared 对外给 `https://xxx.trycloudflare.com`，浏览器/
 *    WebView 直接能用；iroh 给的是端点 id + 地址的 ticket，必须由客户端**本地** dial 成
 *    `http://127.0.0.1:<port>` 才能被现有客户端消费。所以这里不产出 `url`，产出 `ticket`。
 * 2. **数据面仍是桥的隧道端口**。serve 的 `--target` 指向 `RemoteApiServer` 的隧道专用端口
 *    （`/ws/mobile` + `/api/v1/**`，管理面拓扑上不存在），与 cloudflared 同一套守门，
 *    判据 0 的语义不变。
 * 3. **relay 是启动参数，不是二进制内置**。自建 relay 的地址是用户设置，必填校验在
 *    [parseIrohSettings]；`ap` 指 n0 的亚太 relay（实测比默认落区快一个数量级）。
 *
 * ## 二进制从哪来
 *
 * 与 cloudflared 不同，iroh serve 是本仓研究阶段就编出来的独立 sidecar，**不随插件发布**
 * （体积 + 平台矩阵）。路径优先级：`IROH_SERVE_BIN` 环境变量 → `<dataDir>/iroh-bin/iroh-serve`。
 * 找不到就报结构化错误（`irohErrorBinaryMissing`），不让用户看到 ENOENT。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { defaultIrohServePath, ensureIrohServe } from './iroh-bin.ts'

/** relay 走哪：n0 亚太公共 relay / 自建 / 不用 relay（仅同网段直连可行）。 */
export type IrohRelayMode = 'ap' | 'custom' | 'off'

export interface IrohSettings {
  /** 面板上的总开关。关掉 = 不启动 serve，客户端也拿不到 ticket。 */
  enabled: boolean
  relayMode: IrohRelayMode
  /** 自建 relay 的地址；`relayMode==='custom'` 时必填。 */
  relayUrl: string
}

/** 出厂默认：开关关（新的网络入口不能默认打开），relay 选实测最快的亚太。 */
export const DEFAULT_IROH_SETTINGS: IrohSettings = {
  enabled: false,
  relayMode: 'ap',
  relayUrl: '',
}

/** 面板/客户端可见的状态。`errorKey` 优先于 `error`，与 cloudflared 同一约定。 */
export interface IrohTunnelState {
  enabled: boolean
  running: boolean
  relayMode: IrohRelayMode
  /** 自建 relay 地址（脱敏不需要：它是用户自己填的，不含凭据）。 */
  relayUrl?: string
  /** 端点 ticket（`<endpointid>@<addr>,...`）。未就绪时为 null。 */
  ticket: string | null
  error?: string
  errorKey?: string
  errorParams?: Record<string, string | number>
}

export type IrohErrorKey =
  | 'irohErrorBinaryMissing'
  /** 自动下载失败：三条镜像都没取到可用文件（详情在 `error` 聚合里）。 */
  | 'irohErrorDownloadFailed'
  | 'irohErrorExited'
  | 'irohErrorTicketTimeout'
  | 'irohErrorRelayRequired'
  | 'irohErrorDisabled'
  | 'irohErrorAlreadyRunning'

/** relay 地址校验：必须是 https URL 且带主机名（自建 relay 走 TLS）。 */
export function isValidRelayUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && url.hostname.length > 0
  } catch {
    return false
  }
}

/**
 * 把一段不受信任的 JSON 收敛成合法设置。
 *
 * 规则刻意「严进严出」：`relayMode=custom` 而 `relayUrl` 为空/不是 https，**直接报错**，
 * 不静默退回默认 —— 用户选了自建就说明他要一个确定的入口，悄悄换成公共 relay 会让
 * 「为什么我的流量走了别人的中继」永远查不出来。
 */
export function parseIrohSettings(raw: unknown): IrohSettings {
  const body = (raw !== null && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const enabled = body.enabled === undefined ? DEFAULT_IROH_SETTINGS.enabled : body.enabled === true
  const relayMode = body.relayMode === undefined
    ? DEFAULT_IROH_SETTINGS.relayMode
    : (body.relayMode === 'ap' || body.relayMode === 'custom' || body.relayMode === 'off'
      ? body.relayMode
      : null)
  if (relayMode === null) {
    throw new Error('relayMode must be one of ap / custom / off')
  }
  const relayUrl = typeof body.relayUrl === 'string' ? body.relayUrl.trim() : ''
  if (relayMode === 'custom' && !isValidRelayUrl(relayUrl)) {
    throw new Error('relayUrl is required and must be an https URL when relayMode is custom')
  }
  return { enabled, relayMode, relayUrl }
}

/** 设置落盘：`<dataDir>/iroh-tunnel.json`。损坏/缺失都退回默认值，绝让面板打不开。 */
export class IrohSettingsStore {
  private readonly file: string

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'iroh-tunnel.json')
  }

  /** 设置文件路径（测试与「恢复出厂」用）。 */
  get filePath(): string {
    return this.file
  }

  load(): IrohSettings {
    try {
      return parseIrohSettings(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      return { ...DEFAULT_IROH_SETTINGS }
    }
  }

  save(settings: IrohSettings): IrohSettings {
    mkdirSync(path.dirname(this.file), { recursive: true })
    writeFileSync(this.file, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
    return settings
  }
}

/** 解析 sidecar 的 ticket 行。sidecar 在 stdout 打 `TICKET=<url>`（一行）。 */
export function extractTicket(text: string): string | null {
  const match = /(?:^|\n)\s*TICKET=(\S+)/.exec(text)
  if (match === null) return null
  const ticket = match[1]!.trim()
  return ticket.length > 8 ? ticket : null
}

/** relay 设置 → sidecar 命令行参数。 */
export function relayArgs(settings: IrohSettings): string[] {
  switch (settings.relayMode) {
    case 'custom':
      return ['--relay-mode', 'custom', '--relay-url', settings.relayUrl]
    case 'off':
      return ['--relay-mode', 'off']
    default:
      return ['--relay-mode', 'ap']
  }
}

/** 一次 iroh serve 子进程的生命周期 + 对外状态机（与 CloudflaredTunnelManager 同形）。 */
export class IrohTunnelManager {
  private process: ChildProcess | null = null
  private ticket: string | null = null
  private errorText: string | undefined = undefined
  private errorKey: IrohErrorKey | undefined = undefined
  private errorParams: Record<string, string | number> | undefined = undefined
  private listeners: Array<() => void> = []
  private store: IrohSettingsStore
  private settingsCache: IrohSettings
  private readonly binPath: string
  private readonly dataDir: string
  /**
   * 二进制路径是**外部指定**的（构造参数或 `IROH_SERVE_BIN`）→ 缺了就报错，不自动下载。
   *
   * 判据必须在**构造时**就定下来：等 `start()` 再读环境变量的话，测试里换了 env
   * 就会让「显式路径缺失」和「默认路径缺失」走成两条不同的路（一次会触发下载）。
   */
  private readonly explicitBin: boolean

  constructor(dataDir: string, binPath?: string) {
    this.store = new IrohSettingsStore(dataDir)
    this.settingsCache = this.store.load()
    this.dataDir = dataDir
    const envBin = process.env.IROH_SERVE_BIN?.trim()
    this.explicitBin = binPath !== undefined || (envBin !== undefined && envBin !== '')
    // 默认路径必须与下载器落盘名同源：Windows 上落盘是 `iroh-serve.exe`，
    // 写死 `iroh-serve` 会让面板文案指向一个下载器永远不会写的文件名（issue IL1X2U）。
    this.binPath = binPath ?? (envBin !== undefined && envBin !== '' ? envBin : defaultIrohServePath(dataDir))
  }

  get settings(): IrohSettings {
    return this.settingsCache
  }

  get binaryPath(): string {
    return this.binPath
  }

  /** 判据 0 的输入之一：iroh serve 在跑，管理面整体关门（与 cloudflared 并列）。 */
  get tunnelActive(): boolean {
    return this.process !== null && !this.process.killed
  }

  get publicState(): IrohTunnelState {
    const s = this.settingsCache
    return {
      enabled: s.enabled,
      running: this.tunnelActive,
      relayMode: s.relayMode,
      ...(s.relayUrl === '' ? {} : { relayUrl: s.relayUrl }),
      ticket: this.ticket,
      ...(this.errorText === undefined ? {} : { error: this.errorText }),
      ...(this.errorKey === undefined ? {} : { errorKey: this.errorKey }),
      ...(this.errorParams === undefined ? {} : { errorParams: this.errorParams }),
    }
  }

  onStatus(cb: () => void): () => void {
    this.listeners.push(cb)
    return () => { this.listeners = this.listeners.filter((fn) => fn !== cb) }
  }

  private emit(): void {
    for (const fn of this.listeners) fn()
  }

  private setError(errorKey: IrohErrorKey, message: string, errorParams?: Record<string, string | number>): void {
    this.errorText = message
    this.errorKey = errorKey
    this.errorParams = errorParams
    this.emit()
  }

  /**
   * 改设置并落盘。relay 变了就把正在跑的 serve 停掉 —— 旧进程还挂在旧 relay 上，
   * 不重启会让「改了设置没生效」变成一个要查半小时的假 bug。
   */
  updateSettings(patch: unknown): IrohSettings {
    const next = parseIrohSettings({ ...this.settingsCache, ...(patch as Record<string, unknown>) })
    const relayChanged = next.relayMode !== this.settingsCache.relayMode || next.relayUrl !== this.settingsCache.relayUrl
    this.settingsCache = this.store.save(next)
    this.errorText = undefined
    this.errorKey = undefined
    this.errorParams = undefined
    if (relayChanged && this.tunnelActive) this.stop()
    if (!next.enabled && this.tunnelActive) this.stop()
    this.emit()
    return this.settingsCache
  }

  /**
   * 启动 serve：`iroh-serve serve --target 127.0.0.1:<隧道端口>`。
   *
   * 不再从 stdout 解析地址后再转发 —— serve 自己就是转发器，target 由调用方给。
   */
  async start(targetPort: number): Promise<IrohTunnelState> {
    if (this.tunnelActive) {
      throw new Error('iroh serve is already running; stop it first.')
    }
    if (!this.settingsCache.enabled) {
      this.setError('irohErrorDisabled', 'iroh 隧道未启用：先在设置里打开开关。')
      throw new Error('iroh tunnel is disabled')
    }
    if (this.settingsCache.relayMode === 'custom' && !isValidRelayUrl(this.settingsCache.relayUrl)) {
      this.setError('irohErrorRelayRequired', 'relayMode 为自建时 relayUrl 必填（https://）。')
      throw new Error('relayUrl is required')
    }
    // 缺二进制就按平台下载（三站测速择源）。显式 `IROH_SERVE_BIN` 指向的路径**不下载**：
    // 用户自己指定了文件，再偷偷下第二份只会让「我明明换了包为什么没生效」更难查。
    let binary = this.binPath
    if (!existsSync(binary)) {
      if (this.explicitBin) {
        this.setError('irohErrorBinaryMissing', `iroh-serve 不存在：${binary}`, { path: binary })
        throw new Error('iroh-serve binary not found')
      }
      try {
        binary = await ensureIrohServe(this.dataDir)
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause)
        // 下载失败 ≠ 本地不存在：面板模板走「下载失败」，聚合的每源原因放 `error` 详情行。
        this.setError('irohErrorDownloadFailed', message, { path: this.binPath })
        throw new Error(message)
      }
    }
    this.errorText = undefined
    this.errorKey = undefined
    this.errorParams = undefined
    this.ticket = null
    // 测试替身：Windows 不能 spawn `.sh`（EFTYPE），用例里改写成 `.mjs` 交给 node 起。
    // 只认 `.mjs`/`.js` 后缀，真二进制（`iroh-serve` / `iroh-serve.exe`）永远走原路径。
    const scriptLike = /\.(mjs|js)$/i.test(binary)
    const command = scriptLike ? process.execPath : binary
    const commandArgs = scriptLike
      ? [binary, 'serve', '--target', `127.0.0.1:${targetPort}`, ...relayArgs(this.settingsCache)]
      : ['serve', '--target', `127.0.0.1:${targetPort}`, ...relayArgs(this.settingsCache)]
    const child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
    this.process = child
    this.emit()

    const onData = (buf: Buffer): void => {
      const found = extractTicket(buf.toString('utf8'))
      if (found !== null && this.ticket === null) {
        this.ticket = found
        this.emit()
      }
    }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)
    child.on('exit', (code, signal) => {
      const wasThis = this.process === child
      this.process = null
      this.ticket = null
      if (wasThis) {
        this.setError(
          'irohErrorExited',
          `iroh-serve exited (code=${code ?? '?'}, signal=${signal ?? '?'}).`,
          { code: String(code ?? '?'), signal: String(signal ?? '?') },
        )
      } else {
        this.emit()
      }
    })
    return this.publicState
  }

  /** 等 ticket 就绪（`--config` 与一键出码用）。超时 resolve null，不抛。 */
  async waitForTicket(timeoutMs = 15_000, signal?: AbortSignal): Promise<string | null> {
    if (this.ticket !== null) return this.ticket
    if (!this.tunnelActive) return null
    return await new Promise<string | null>((resolve) => {
      let settled = false
      const finish = (value: string | null): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        off()
        signal?.removeEventListener('abort', onAbort)
        resolve(value)
      }
      const off = this.onStatus(() => {
        if (this.ticket !== null) finish(this.ticket)
        else if (!this.tunnelActive) finish(null)
      })
      const onAbort = (): void => finish(null)
      const timer = setTimeout(() => finish(null), timeoutMs)
      timer.unref?.()
      signal?.addEventListener('abort', onAbort, { once: true })
      // 注册后再看一眼，防 ticket 在 await 间隙已到。
      if (this.ticket !== null) finish(this.ticket)
      else if (!this.tunnelActive) finish(null)
    })
  }

  stop(): IrohTunnelState {
    const child = this.process
    if (child !== null && !child.killed) child.kill('SIGTERM')
    this.process = null
    this.ticket = null
    this.emit()
    return this.publicState
  }

  /** 清掉落盘设置（测试与「恢复出厂」用）。 */
  resetSettings(): IrohSettings {
    this.stop()
    rmSync(this.store.filePath, { force: true })
    this.settingsCache = { ...DEFAULT_IROH_SETTINGS }
    this.emit()
    return this.settingsCache
  }
}
