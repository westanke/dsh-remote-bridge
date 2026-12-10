// iroh-serve 可执行文件的**分发**层：按平台挑资产、多镜像测速择源、校验后落盘。
//
// ## 为什么要有这个文件
//
// `iroh-serve` 是本仓 `iroh-serve/` 那个 Rust crate 编出来的**我们自己的**二进制
// （serve 把本机 TCP 端口桥成 iroh 流），不是 iroh 官方 CLI 的等价物，所以上游没有
// 现成发布物可下。Rust 产物按目标三元组编，没有「通用包」，一个平台一份：
//
//   linux-amd64 / linux-arm64 / darwin-amd64 / darwin-arm64 / windows-amd64.exe
//
// 这些产物由 `.github/workflows/iroh-serve.yml` 在打 `iroh-serve-v<ver>` 标签时编好，
// 挂到 **三个站** 的同名 Release 上（AtomGit 备 / Gitee 主 / GitHub 从），客户端下载时
// 按「先测速、后下载」挑最快的那条 —— 与 cloudflared 的择源思路一致，但这里多一步
// **竞速探测**：国内直连 GitHub Release 时好时坏，固定顺序会在慢源上白等。
//
// ## 为什么是裸二进制，不是 tar/zip
//
// 5.5MB（`lto=fat + strip` 之后）不值得再加一层压缩；裸文件省掉解包步骤，
// Windows 上也不必假设 `tar` 存在。校验用同目录的 `<asset>.sha256` 单行文件。
//
// ## 与 cloudflared 的关系
//
// `downloadHttps` / `verifySha256` 直接复用 `cloudflared.ts` 的实现（同一套超时与
// 大小写兼容口径），本文件只补「iroh 特有的资产命名 + 镜像列表 + 竞速择源」。

import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { downloadHttps, verifySha256 } from './cloudflared.ts'

/** 发布版本：与 `iroh-serve/Cargo.toml` 的 version 一起改，Release 标签是 `iroh-serve-v<ver>`。 */
export const IROH_SERVE_VERSION = '0.1.0'

/** 仓库三站（与 `scripts/push-all.sh` 的远端拓扑一致）：国内站排前面。 */
export const IROH_SERVE_REPO = {
  atomgit: 'westanke163/dsh-remote-bridge',
  gitee: 'westanke/dsh-remote-bridge',
  github: 'westanke/dsh-remote-bridge',
} as const

/**
 * 镜像基址（**按国内优先排序**，最终顺序由测速决定）。
 *
 * 三条都是 Release 资产直链，路径形状一致：`<base>/iroh-serve-v<ver>/<asset>`。
 * `IROH_SERVE_MIRRORS` 环境变量可以整体覆盖（逗号分隔，用来挂自建镜像 / 内网缓存）。
 */
export function mirrorBases(version: string = IROH_SERVE_VERSION): string[] {
  const override = process.env.IROH_SERVE_MIRRORS?.trim()
  if (override !== undefined && override !== '') {
    return override
      .split(',')
      .map((base) => base.trim().replace(/\/+$/, ''))
      .filter((base) => base !== '')
      .map((base) => `${base}/iroh-serve-v${version}`)
  }
  return [
    `https://atomgit.com/${IROH_SERVE_REPO.atomgit}/releases/download/iroh-serve-v${version}`,
    `https://gitee.com/${IROH_SERVE_REPO.gitee}/releases/download/iroh-serve-v${version}`,
    `https://github.com/${IROH_SERVE_REPO.github}/releases/download/iroh-serve-v${version}`,
  ]
}

/**
 * 平台键：`linux-amd64` / `darwin-arm64` / `windows-amd64` 这一套（与资产名同形）。
 *
 * 注意 `process.platform` 在 Windows 上是 **`win32`**，而发布资产用的是 `windows`
 * （GitHub runner 的 `runner.os` 叫 Windows，CI 里手写的矩阵也按 `windows-*` 命名）。
 * 这里必须翻译一次，否则 Windows 客户端会去下 `iroh-serve-x-win32-amd64.exe` → 404。
 */
export function irohServePlatformKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  const archName = arch === 'x64' ? 'amd64' : arch
  if (platform === 'linux' || platform === 'darwin' || platform === 'win32') {
    if (archName !== 'amd64' && archName !== 'arm64') {
      throw new Error(`iroh-serve 尚不支持 ${arch} 架构（${platform}）。`)
    }
    const os = platform === 'win32' ? 'windows' : platform
    return `${os}-${archName}`
  }
  throw new Error(`iroh-serve 尚不支持 ${platform} 平台。`)
}

/** Release 资产名：`iroh-serve-0.1.0-linux-amd64`（Windows 带 `.exe`）。 */
export function irohServeAssetName(
  version: string = IROH_SERVE_VERSION,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  const key = irohServePlatformKey(platform, arch)
  return `iroh-serve-${version}-${key}${platform === 'win32' ? '.exe' : ''}`
}

/** 落盘文件名：Windows 要 `.exe` 才能执行。 */
export function irohServeBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'iroh-serve.exe' : 'iroh-serve'
}

/** 下载阶段回调（面板据此显示进度；与 cloudflared 的 TunnelActivity 同思路但更窄）。 */
export interface IrohServeProgress {
  stage: 'probing' | 'downloading'
  /** 正在尝试的镜像基址（不含资产名），便于面板/日志显示「走的是哪条」。 */
  mirror: string
  received?: number
  total?: number
}

/** 一次探测的结果：越小的 `ms` 越快；`null` 表示这条源不可用（超时/4xx/5xx）。 */
export interface MirrorProbe {
  base: string
  ms: number | null
}

/**
 * 竞速探测：并发请求每个镜像的资产地址，取「最终响应头」到达时间。
 *
 * ## 为什么不是 HEAD（issue IL1X2U）
 *
 * Release 资产走 CDN，`HEAD` 与 `GET` 的语义在那里并不等价：AtomGit 实测
 * `HEAD 200` / `GET 302`，于是 HEAD 探活把「真下载必失败」的源排到第一。
 * 现在用 `GET Range: bytes=0-0`（只要 1 字节，最多浪费一个包）并**自己跟一次跳**，
 * 以最终 2xx 才算可用 —— 探活结论与下载结论对齐。
 *
 * 全部不可用时返回**原始顺序**（让后面的下载报出真实错误，而不是静默换源）。
 */
export async function probeMirrors(
  bases: string[],
  asset: string,
  ms = 1500,
  head: (url: string, ms: number) => Promise<number | null> = defaultProbe,
): Promise<MirrorProbe[]> {
  const results = await Promise.all(
    bases.map(async (base): Promise<MirrorProbe> => {
      const url = `${base}/${asset}`
      try {
        const latency = await head(url, ms)
        return { base, ms: latency }
      } catch {
        return { base, ms: null }
      }
    }),
  )
  const alive = results.filter((r) => r.ms !== null).sort((a, b) => (a.ms! - b.ms!))
  if (alive.length === 0) return results
  return [...alive, ...results.filter((r) => r.ms === null)]
}

/** 重定向状态码（与 `cloudflared.ts` 的下载口径同一组）。 */
const PROBE_REDIRECT = new Set([301, 302, 303, 307, 308])

/** 探活最多跟几跳（Release 资产一般只跳一次）。 */
const PROBE_MAX_REDIRECTS = 5

/**
 * 默认探活：`GET Range: bytes=0-0` + 跟跳，最终 2xx 才算可用；返回**整条链**的耗时。
 *
 * 只读响应头就收工（`req.destroy()`），Range 命中时最多读 1 字节，不会为了测速把
 * 4.4MB 资产整个拖下来。超时是整条链的预算，避免「5 跳 × ms」把面板卡死。
 */
async function defaultProbe(url: string, ms: number): Promise<number> {
  const startedAt = Date.now()
  const deadline = Date.now() + ms
  let current = url
  for (let hop = 0; ; hop += 1) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new Error(`探测超时 ${ms}ms`)
    const { status, location } = await probeHop(current, remaining)
    if (PROBE_REDIRECT.has(status)) {
      if (location === undefined) throw new Error(`HTTP ${status}（无 Location）`)
      if (hop >= PROBE_MAX_REDIRECTS) throw new Error('重定向次数过多')
      current = new URL(location, current).href
      continue
    }
    if (status >= 200 && status < 300) return Date.now() - startedAt
    throw new Error(`HTTP ${status}`)
  }
}

/** 发一跳 `GET Range: bytes=0-0`，只读到响应头就返回。 */
async function probeHop(url: string, ms: number): Promise<{ status: number; location?: string }> {
  const mod = url.startsWith('http:') ? await import('node:http') : await import('node:https')
  return await new Promise((resolve, reject) => {
    let settled = false
    let timer: NodeJS.Timeout | undefined
    const finish = (action: () => void): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      action()
    }
    const req = mod.request(
      url,
      {
        method: 'GET',
        headers: {
          'User-Agent': 'dsh-remote-bridge',
          // 只要第一个字节：既能验证「边缘真的有这份文件」，又不会把整包拖下来。
          Range: 'bytes=0-0',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        const location = res.headers.location
        res.resume()
        req.destroy()
        finish(() => resolve({
          status,
          ...(typeof location === 'string' ? { location } : {}),
        }))
      },
    )
    timer = setTimeout(() => {
      req.destroy(new Error(`探测超时 ${ms}ms`))
    }, ms)
    req.on('error', (cause) => finish(() => reject(cause)))
    req.end()
  })
}

/** 默认落盘路径：必须与下载器实际写入的名字一致（Windows 上是 `iroh-serve.exe`）。 */
export function defaultIrohServePath(
  dataDir: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return path.join(dataDir, 'iroh-bin', irohServeBinaryName(platform))
}

/** 解析 `<asset>.sha256` 单行文本（允许 `sha256:` 前缀与文件名后缀，取第一段十六进制）。 */
export function parseSha256File(text: string): string | null {
  const match = /([0-9a-f]{64})/i.exec(text)
  return match === null ? null : match[1]!.toLowerCase()
}

/**
 * 确保 `iroh-serve` 就位，返回可执行文件路径。
 *
 * 顺序：**已存在就复用**（不重复下载，也不因为离线而失败）→ 测速择源 → 下载 →
 * 校验 → 原子落盘。全部源失败时抛出聚合错误（面板显示每条源的具体原因）。
 */
export async function ensureIrohServe(
  dataDir: string,
  report?: (event: IrohServeProgress) => void,
): Promise<string> {
  const target = defaultIrohServePath(dataDir)
  if (await isUsableFile(target)) return target

  const asset = irohServeAssetName()
  const bases = mirrorBases()
  const probes = await probeMirrors(bases, asset)
  const order = probes.map((probe) => probe.base)

  const errors: string[] = []
  for (const base of order) {
    const url = `${base}/${asset}`
    report?.({ stage: 'downloading', mirror: base })
    try {
      const res = await downloadHttps(url, 20_000, (received, total) => {
        report?.({ stage: 'downloading', mirror: base, received, total })
      })
      if (!res.ok) {
        errors.push(`${base}: HTTP ${res.status}`)
        continue
      }
      const expected = await fetchChecksum(base, asset)
      if (expected !== null && !verifySha256(res.body, expected)) {
        errors.push(`${base}: sha256 不匹配（期望 ${expected.slice(0, 12)}…）`)
        continue
      }
      await mkdir(path.dirname(target), { recursive: true })
      const staging = `${target}.download`
      await writeFile(staging, res.body)
      if (process.platform !== 'win32') await chmod(staging, 0o755)
      await rename(staging, target)
      return target
    } catch (cause) {
      errors.push(`${base}: ${cause instanceof Error ? cause.message : String(cause)}`)
      await rm(`${target}.download`, { force: true })
    }
  }

  throw new Error(
    `iroh-serve 下载失败（${asset}）。已试 ${order.length} 条源：\n${errors.join('\n')}`,
  )
}

/**
 * 取 `<asset>.sha256`。**拿不到不阻断**：返回 null 时下载照常进行，只把「未校验」
 * 留给调用方显示（与 cloudflared 的 `expectedSha256From` 同一口径）。
 */
async function fetchChecksum(base: string, asset: string): Promise<string | null> {
  try {
    const res = await downloadHttps(`${base}/${asset}.sha256`, 8000)
    if (!res.ok) return null
    return parseSha256File(res.body.toString('utf8'))
  } catch {
    return null
  }
}

/** 文件存在且非空（空文件多半是上次中断留下的残骸）。 */
async function isUsableFile(file: string): Promise<boolean> {
  try {
    const info = await stat(file)
    return info.isFile() && info.size > 0
  } catch {
    return false
  }
}

/** 计算本地文件的 sha256（发布脚本与自测用；不在下载主路径上）。 */
export async function sha256OfFile(file: string): Promise<string> {
  const bytes = await readFile(file)
  return createHash('sha256').update(bytes).digest('hex')
}
