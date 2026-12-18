/**
 * 华为 DevBridge 隧道 —— cloudflared / iroh 之外的第三条公网入口。
 *
 * ## 为什么是 CLI 子进程
 *
 * DevBridge 官方只提供 Go SDK，TS 插件无法直接链接；CLI 本身是完整入口（建隧道、管端口、
 * Host 转发、登录态），所以这里照 iroh 的做法起一个子进程，状态从 stdout 解析。
 *
 * ## 数据面指向隧道专用端口（不指向主端口）
 *
 * 实测（2026-12-17，报告见 `调查报告/`）：DevBridge 网关会把 `Host` 改写成
 * `127.0.0.1:<port>`，且**不注入**任何 `X-Forwarded-*` / `cf-*` 请求头；桥的转发头判据
 * 因此拦不到它。唯一可靠的防护是拓扑：`host` 指向 `RemoteApiServer` 的隧道专用端口
 * （`tunnel-listener.ts`，只有 `/ws/mobile` + `/api/v1/**`，管理面在公网上根本不存在），
 * 与 cloudflared / iroh 同口径。
 *
 * ## 凭据边界
 *
 * API Key 由用户在面板填一次，落 `<dataDir>/devbridge-tunnel.json`（0600，仅本机可读）。
 * `start()` 检测到 CLI 未登录时用保存的 Key 自动 `auth login --api-key`，并每次复用隧道前
 * `update -e` 续满有效期（24 小时的公网域名过期即失效）。
 * 公开状态只回「是否已配置」与脱敏串；完整 Key 不进状态帧、日志、审计或会合载荷。
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import path from 'node:path'

import { downloadHttps, sanitizeDownloadError } from './cloudflared.ts'

/** CLI 给「Tunnel URL」等行加了 ANSI 颜色码（实测 `\x1b[36m…\x1b[0m`），解析前先剥掉。 */
function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/g, '')
}

/** 与云端 Release 对齐；升级要同时改下载 URL 与解包内部文件名。 */
export const DEVBRIDGE_VERSION = '0.3.0-release'
/** 国内源优先（GitCode 镜像）；华为云 OBS 作备源。 */
export const DEVBRIDGE_MIRRORS = [
  'https://gitcode.com/CloudDeveloperDepartment/devbrige/releases/download',
  'https://tools-artifact.developer.huaweicloud.com/sharedata/devbridge',
] as const

export interface DevBridgeSettings {
  /** 面板总开关。关 = 不起 host，地址也不下发。 */
  enabled: boolean
  /** 云端隧道名（兼容旧客户端字段）。issue #IL47HY 起服务端恒忽略，实际名见 defaultDevBridgeTunnelName。 */
  tunnelName: string
  /** 隧道有效期（1–720 小时）。 */
  expirationHours: number
  /** 华为云 DevBridge 场景 API Key；0600 落盘，不回显。 */
  apiKey: string
}

/** 新入口默认关闭；隧道名恒为空（issue #IL47HY：实际名由 defaultDevBridgeTunnelName 自动派生）。 */
export const DEFAULT_DEVBRIDGE_SETTINGS: DevBridgeSettings = {
  enabled: false,
  tunnelName: '',
  expirationHours: 720,
  apiKey: '',
}

export interface DevBridgeTunnelState {
  enabled: boolean
  running: boolean
  /** 公网入口 `https://<id>-<port>.devbridge-s2.hwtunnel.com`。未就绪为 null。 */
  url: string | null
  tunnelId: string | null
  tunnelName: string
  expirationHours: number
  /** 是否已配置 API Key（完整 Key 永不出 net 状态面）。 */
  apiKeyConfigured: boolean
  /** 脱敏串，如 `devb****6O`；仅用于面板确认填的是哪一把。 */
  apiKeyMasked: string
  error?: string
  errorKey?: DevBridgeErrorKey
  errorParams?: Record<string, string | number>
}

export type DevBridgeErrorKey =
  | 'devbridgeErrorBinaryMissing'
  | 'devbridgeErrorDownloadFailed'
  | 'devbridgeErrorNotLoggedIn'
  | 'devbridgeErrorDisabled'
  | 'devbridgeErrorAlreadyRunning'
  | 'devbridgeErrorExited'
  | 'devbridgeErrorUrlTimeout'

/**
 * DevBridge 隧道名只收中文/字母/数字/连字符（连字符不在首尾），长度 1–64（CLI 实测口径）。
 * issue #IL47HY 起自动名改走 defaultDevBridgeTunnelName；本函数只留作旧字段兼容与测试口径。
 */
export function sanitizeTunnelName(raw: string): string {
  return raw
    .replace(/[^\p{Script=Han}A-Za-z0-9-]/gu, '')
    .replace(/^-+/, '')
    .slice(0, 64)
    .replace(/-+$/, '')
}

/**
 * 自动隧道名：由本机 hostname 洗成纯 ASCII（issue #IL47HY）。
 *
 * 中文/纯符号主机名洗完为空时退回 hostname 的 SHA-256 前 12 位——稳定且不同机器不撞名，
 * 避免所有中文 Windows 机器挤到同一个名字上。前缀 `dsh-bridge-` 11 字符 + 52 字符主机名
 * = 63 ≤ CLI 的 64 上限，故不再二次截断。`host` 入参仅便于测试注入，不影响生产调用。
 */
export function defaultDevBridgeTunnelName(host: string = hostname()): string {
  const washed = host
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+/, '')
    .slice(0, 52)
    .replace(/-+$/, '')
  const suffix = washed === ''
    ? createHash('sha256').update(host).digest('hex').slice(0, 12)
    : washed
  return `dsh-bridge-${suffix}`
}

/** 严进严出：非法值报错而不是静默退回，否则「我填的 720 怎么变成 1 小时」查不出来。 */
export function parseDevBridgeSettings(raw: unknown): DevBridgeSettings {
  const body = (raw !== null && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const enabled = body.enabled === undefined ? DEFAULT_DEVBRIDGE_SETTINGS.enabled : body.enabled === true
  // issue #IL47HY：老客户端仍会上报 tunnelName，静默忽略——隧道名恒为服务端自动派生。
  const tunnelName = ''
  const rawHours = body.expirationHours === undefined ? DEFAULT_DEVBRIDGE_SETTINGS.expirationHours : body.expirationHours
  const expirationHours = typeof rawHours === 'number' && Number.isInteger(rawHours) && rawHours >= 1 && rawHours <= 720
    ? rawHours
    : null
  if (expirationHours === null) throw new Error('expirationHours must be an integer between 1 and 720')
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim().slice(0, 200) : ''
  return { enabled, tunnelName, expirationHours, apiKey }
}

/** 面板只回脱敏串：前后各 4 位，中间固定四颗星。 */
function maskApiKey(key: string): string {
  if (key === '') return ''
  if (key.length <= 10) return '****'
  return `${key.slice(0, 4)}****${key.slice(-4)}`
}

/** 设置落盘：`<dataDir>/devbridge-tunnel.json`。损坏/缺失都退回默认，绝不让面板打不开。 */
export class DevBridgeSettingsStore {
  private readonly file: string

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'devbridge-tunnel.json')
  }

  get filePath(): string {
    return this.file
  }

  load(): DevBridgeSettings {
    try {
      return parseDevBridgeSettings(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      return { ...DEFAULT_DEVBRIDGE_SETTINGS }
    }
  }

  save(settings: DevBridgeSettings): DevBridgeSettings {
    mkdirSync(path.dirname(this.file), { recursive: true })
    writeFileSync(this.file, `${JSON.stringify(settings, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    return settings
  }
}

/** 归档名与内部二进制名（实测 0.3.0-release：包名小写 linux/darwin/windows）。 */
export function devbridgeBinaryName(platform: NodeJS.Platform = process.platform, arch = process.arch): string {
  const os = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'darwin' : 'linux'
  const cpu = arch === 'x64' ? 'amd64' : arch === 'arm64' ? 'arm64' : arch
  return `devbridge_${os}_${cpu}_${DEVBRIDGE_VERSION}${platform === 'win32' ? '.exe' : ''}`
}

export function defaultDevBridgePath(dataDir: string): string {
  return path.join(dataDir, 'devbridge-bin', process.platform === 'win32' ? 'devbridge.exe' : 'devbridge')
}

export function devbridgeArchiveUrl(mirror: string, platform: NodeJS.Platform, arch: NodeJS.Architecture): string {
  return `${mirror.replace(/\/$/, '')}/${DEVBRIDGE_VERSION}/${devbridgeBinaryName(platform, arch)}.tar.gz`
}

/**
 * 解包用的 tar 命令。
 *
 * Windows 上 DSH Host 进程的 PATH 常只含 node 目录、不含 `C:\Windows\System32`
 * （Gitee issue #IL44AP 实测 `tar` ENOENT），所以直接回退到 SystemRoot 下的
 * tar.exe，别让「解包失败」被误报成「镜像 403」。
 */
export function tarBinary(
  platform: NodeJS.Platform = process.platform,
  systemRoot = process.env.SystemRoot,
): string {
  if (platform !== 'win32') return 'tar'
  return path.join(systemRoot || 'C:\\Windows', 'System32', 'tar.exe')
}

/** 每个镜像一行，保留全部失败原因；不再用最后一个源的 403 盖掉首个源的真实错误。 */
export function formatMirrorErrors(errors: ReadonlyArray<{ mirror: string; message: string }>): string {
  if (errors.length === 0) return 'DevBridge CLI 下载失败：未知原因'
  const lines = errors.map(({ mirror, message }) => {
    let host = mirror
    try {
      host = new URL(mirror).hostname
    } catch {
      // 非 URL 镜像配置原样保留，便于排查。
    }
    return `  ${host}: ${message}`
  })
  return `DevBridge CLI 下载失败（${errors.length} 个源均失败）：\n${lines.join('\n')}`
}

/** 下载 + 解包；返回落盘路径。解包文件名由 Release 约定，不扫描任意路径。 */
export async function ensureDevBridge(dataDir: string): Promise<string> {
  const out = defaultDevBridgePath(dataDir)
  const expected = devbridgeBinaryName()
  const archiveName = `${expected}.tar.gz`
  const errors: Array<{ mirror: string; message: string }> = []
  const untar = tarBinary()
  for (const mirror of DEVBRIDGE_MIRRORS) {
    try {
      const res = await downloadHttps(devbridgeArchiveUrl(mirror, process.platform, process.arch), 60_000)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const work = path.join(dataDir, 'devbridge-bin')
      await mkdir(work, { recursive: true })
      const archivePath = path.join(work, `.${archiveName}-${process.pid}`)
      const extractDir = path.join(work, `.extract-${process.pid}`)
      await writeFile(archivePath, res.body)
      await rm(extractDir, { recursive: true, force: true }).catch(() => {})
      await mkdir(extractDir, { recursive: true })
      try {
        await new Promise<void>((resolve, reject) => {
          execFile(untar, ['-xzf', archivePath, '-C', extractDir], (err) => {
            if (err === null) resolve()
            else reject(new Error(sanitizeDownloadError(`tar 解包失败：${err.message}`)))
          })
        })
        const inner = path.join(extractDir, expected)
        const bin = await readFile(inner)
        if (bin.byteLength === 0) throw new Error('解包后的 devbridge 是空文件')
        await writeFile(out, bin, { mode: 0o755 })
        await chmod(out, 0o755)
        return out
      } finally {
        await rm(archivePath, { force: true }).catch(() => {})
        await rm(extractDir, { recursive: true, force: true }).catch(() => {})
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      errors.push({ mirror, message: sanitizeDownloadError(message) })
    }
  }
  throw new Error(formatMirrorErrors(errors))
}

/** 从 `create` 输出取隧道 ID。 */
export function extractTunnelId(text: string): string | null {
  const match = /(?:^|\n)\s*Tunnel ID:\s*([A-Za-z0-9_-]{4,64})\s*(?:\n|$)/i.exec(stripAnsi(text))
  return match === null ? null : match[1]!.trim()
}

/** 从 `host` 输出取公网 URL。只认 https，防误吃日志里的 wss 网关地址。 */
export function extractTunnelUrl(text: string): string | null {
  const match = /(?:^|\n)\s*Tunnel URL:\s*(https:\/\/\S+)/i.exec(stripAnsi(text))
  if (match === null) return null
  const url = match[1]!.trim().replace(/[),。]+$/, '')
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname.length > 0 ? url : null
  } catch {
    return null
  }
}

/** `list` 表格：第一列是隧道 ID，第二列是名字（名字里可能有空格，用前缀匹配）。 */
export function parseTunnelList(text: string): Array<{ id: string; name: string }> {
  const rows: Array<{ id: string; name: string }> = []
  for (const line of stripAnsi(text).split(/\r?\n/)) {
    // 云端隧道 ID 实测是小写字母数字（如 `m34pidkc`）；表头 `Tunnel ID` 首字母大写，自然排除。
    const m = /^\s*([a-z0-9][a-z0-9_-]{3,63})\s+(\S.*?)\s{2,}/.exec(line)
    if (m !== null) rows.push({ id: m[1]!, name: m[2]!.trim() })
  }
  return rows
}

/** `port list` 表格：第一列是端口号。 */
export function parsePortList(text: string): number[] {
  const ports: number[] = []
  for (const line of stripAnsi(text).split(/\r?\n/)) {
    const m = /^\s*(\d{1,5})\s+(?:http|https|auto)\b/i.exec(line)
    if (m !== null) ports.push(Number(m[1]))
  }
  return ports
}

/** 执行一次 CLI 命令（非长驻）。测试替身用 `.mjs`/`.js` 交给 node。 */
async function runCli(binary: string, args: string[], timeoutMs = 20_000): Promise<string> {
  const scriptLike = /\.(mjs|js)$/i.test(binary)
  const command = scriptLike ? process.execPath : binary
  const commandArgs = scriptLike ? [binary, ...args] : args
  return await new Promise<string>((resolve, reject) => {
    execFile(command, commandArgs, { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err === null) {
        resolve(`${stdout ?? ''}${stderr ?? ''}`)
        return
      }
      // 原始 execFile 错误含绝对路径；只回一句脱敏摘要，不回 stdout（可能含 token）。
      reject(new Error(`DevBridge CLI ${args[0] ?? ''} 失败：${err.message.split('\n')[0]}`))
    })
  })
}

/** 一次 DevBridge host 子进程的生命周期 + 对外状态机（与 IrohTunnelManager 同形）。 */
export class DevBridgeTunnelManager {
  private process: ChildProcess | null = null
  private url: string | null = null
  private tunnelId: string | null = null
  private errorText: string | undefined = undefined
  private errorKey: DevBridgeErrorKey | undefined = undefined
  private errorParams: Record<string, string | number> | undefined = undefined
  private listeners: Array<() => void> = []
  private store: DevBridgeSettingsStore
  private settingsCache: DevBridgeSettings
  private readonly binPath: string
  private readonly dataDir: string
  private readonly explicitBin: boolean

  constructor(dataDir: string, binPath?: string) {
    this.store = new DevBridgeSettingsStore(dataDir)
    this.settingsCache = this.store.load()
    this.dataDir = dataDir
    const envBin = process.env.DEVBRIDGE_BIN?.trim()
    this.explicitBin = binPath !== undefined || (envBin !== undefined && envBin !== '')
    this.binPath = binPath ?? (envBin !== undefined && envBin !== '' ? envBin : defaultDevBridgePath(dataDir))
  }

  get settings(): DevBridgeSettings {
    return this.settingsCache
  }

  get binaryPath(): string {
    return this.binPath
  }

  /** 判据 0 的第三个输入：host 在跑就把主端口管理面关门。 */
  get tunnelActive(): boolean {
    return this.process !== null && !this.process.killed
  }

  get publicState(): DevBridgeTunnelState {
    return {
      enabled: this.settingsCache.enabled,
      running: this.tunnelActive,
      url: this.url,
      tunnelId: this.tunnelId,
      tunnelName: defaultDevBridgeTunnelName(),
      expirationHours: this.settingsCache.expirationHours,
      apiKeyConfigured: this.settingsCache.apiKey !== '',
      apiKeyMasked: maskApiKey(this.settingsCache.apiKey),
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

  private setError(key: DevBridgeErrorKey, message: string, params?: Record<string, string | number>): void {
    this.errorText = message
    this.errorKey = key
    this.errorParams = params
    this.emit()
  }

  updateSettings(patch: unknown): DevBridgeSettings {
    const next = parseDevBridgeSettings({ ...this.settingsCache, ...(patch as Record<string, unknown>) })
    // issue #IL47HY：隧道名不可变（自动派生），不再参与 changed 判据。
    const changed = next.expirationHours !== this.settingsCache.expirationHours
    this.settingsCache = this.store.save(next)
    this.errorText = undefined
    this.errorKey = undefined
    this.errorParams = undefined
    if (changed && this.tunnelActive) this.stop()
    if (!next.enabled && this.tunnelActive) this.stop()
    this.emit()
    return this.settingsCache
  }

  /**
   * 启动 host：`devbridge host <id>`，云端端口指向隧道专用监听 targetPort。
   * 隧道名相同则复用云端隧道，只更新端口；凭据只认 CLI 本地登录态。
   */
  async start(targetPort: number): Promise<DevBridgeTunnelState> {
    if (this.tunnelActive) {
      this.setError('devbridgeErrorAlreadyRunning', 'DevBridge 隧道已在运行，请先停止。')
      throw new Error('devbridge host is already running')
    }
    if (!this.settingsCache.enabled) {
      this.setError('devbridgeErrorDisabled', 'DevBridge 隧道未启用：先在设置里打开开关。')
      throw new Error('devbridge tunnel is disabled')
    }

    let binary = this.binPath
    if (!existsSync(binary)) {
      if (this.explicitBin) {
        this.setError('devbridgeErrorBinaryMissing', `DevBridge CLI 不存在：${binary}`, { path: binary })
        throw new Error('devbridge binary not found')
      }
      try {
        binary = await ensureDevBridge(this.dataDir)
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause)
        this.setError('devbridgeErrorDownloadFailed', message)
        throw new Error(message)
      }
    }

    try {
      let status = await runCli(binary, ['auth', 'status'])
      if (/not logged in/i.test(status)) {
        const key = this.settingsCache.apiKey.trim()
        if (key === '') {
          this.setError(
            'devbridgeErrorNotLoggedIn',
            'DevBridge 未登录：请在设置里填 API Key，或在本机执行 devbridge auth login --api-key <key>。',
          )
          throw new Error('devbridge is not logged in')
        }
        // 用保存的 Key 自动拉起登录；execFile 的错误摘要不含参数，不会把 Key 带进日志。
        await runCli(binary, ['auth', 'login', '--api-key', key])
        status = await runCli(binary, ['auth', 'status'])
        if (/not logged in/i.test(status)) {
          this.setError('devbridgeErrorNotLoggedIn', '用保存的 API Key 登录失败：请检查 Key 是否已被撤销。')
          throw new Error('devbridge login with saved key failed')
        }
      }

      // issue #IL47HY：隧道名恒由本机 hostname 派生，不再读缓存里的旧字段。
      const name = defaultDevBridgeTunnelName()
      const listText = await runCli(binary, ['list'])
      let id = parseTunnelList(listText).find((row) => row.name === name)?.id ?? null
      if (id === null) {
        const created = await runCli(binary, ['create', name, '-e', String(this.settingsCache.expirationHours)])
        id = extractTunnelId(created)
        if (id === null) throw new Error('DevBridge CLI 未返回隧道 ID')
      }
      // 每次复用都把有效期续满：公网域名过期即失效。update 失败不阻断启动
      // （新隧道或老 CLI 可能不支持），host 仍可继续。
      await runCli(binary, ['update', id, '-e', String(this.settingsCache.expirationHours)]).catch(() => {})

      const portText = await runCli(binary, ['port', 'list', id])
      const existing = parsePortList(portText)
      for (const old of existing) {
        if (old !== targetPort) await runCli(binary, ['port', 'delete', id, '-p', String(old)]).catch(() => {})
      }
      if (!existing.includes(targetPort)) {
        await runCli(binary, ['port', 'create', id, '-p', String(targetPort), '--protocol', 'http', '-a'])
      }

      this.errorText = undefined
      this.errorKey = undefined
      this.errorParams = undefined
      this.url = null
      this.tunnelId = id

      const scriptLike = /\.(mjs|js)$/i.test(binary)
      const command = scriptLike ? process.execPath : binary
      const commandArgs = scriptLike ? [binary, 'host', id] : ['host', id]
      const child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
      this.process = child
      this.emit()

      let output = ''
      const onData = (buf: Buffer): void => {
        // URL 可能跨 chunk 被拆开，累积后再匹配；只留尾部 64KB 防长日志占内存。
        output = `${output}${buf.toString('utf8')}`.slice(-64 * 1024)
        const found = extractTunnelUrl(output)
        if (found !== null && this.url !== found) {
          this.url = found
          this.emit()
        }
      }
      child.stdout?.on('data', onData)
      child.stderr?.on('data', onData)
      child.on('exit', (code, signal) => {
        const wasThis = this.process === child
        this.process = null
        this.url = null
        if (wasThis) {
          this.setError(
            'devbridgeErrorExited',
            `DevBridge host exited (code=${code ?? '?'}, signal=${signal ?? '?'}).`,
            { code: String(code ?? '?'), signal: String(signal ?? '?') },
          )
        } else {
          this.emit()
        }
      })
      return this.publicState
    } catch (cause) {
      // 上面已经 setError 的分支不重复覆盖；这里兜住 CLI 调用失败。
      if (this.errorKey === undefined) {
        const message = cause instanceof Error ? cause.message : String(cause)
        this.setError('devbridgeErrorExited', message)
      }
      throw cause
    }
  }

  /** 等公网 URL 就绪（一键出码与配置文本用）。超时 resolve null，不抛。 */
  async waitForUrl(timeoutMs = 15_000, signal?: AbortSignal): Promise<string | null> {
    if (this.url !== null) return this.url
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
        if (this.url !== null) finish(this.url)
        else if (!this.tunnelActive) finish(null)
      })
      const onAbort = (): void => finish(null)
      const timer = setTimeout(() => finish(null), timeoutMs)
      timer.unref?.()
      signal?.addEventListener('abort', onAbort, { once: true })
      if (this.url !== null) finish(this.url)
      else if (!this.tunnelActive) finish(null)
    })
  }

  stop(): DevBridgeTunnelState {
    const child = this.process
    if (child !== null && !child.killed) child.kill('SIGTERM')
    this.process = null
    this.url = null
    this.emit()
    return this.publicState
  }

  /** 清掉落盘设置（测试与「恢复出厂」用）；云端隧道不在这里删，避免误删同名人工隧道。 */
  resetSettings(): DevBridgeSettings {
    this.stop()
    rmSync(this.store.filePath, { force: true })
    this.settingsCache = { ...DEFAULT_DEVBRIDGE_SETTINGS }
    this.emit()
    return this.settingsCache
  }
}
