import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  IROH_SERVE_VERSION,
  defaultIrohServePath,
  ensureIrohServe,
  irohServeAssetName,
  irohServeBinaryName,
  probeMirrors,
} from '../src/host/iroh-bin.ts'
import { IrohTunnelManager } from '../src/host/iroh.ts'

/**
 * issue IL1X2U 的回归：Release 资产**本来就走 302 分发**，`downloadHttps` 不跟跳时，
 * 三条镜像在正常网络下也 100% 下载失败。
 *
 * 这里用本地 http 服务复刻三站行为：
 * - `/dl/*` → 302 到 `/real/*?sig=…`（签名在 query 里，跟跳必须原样保留）；
 * - `/loop` → 302 到自己（第 6 跳必须停）；
 * - AtomGit 那种 `HEAD 200 / GET 302`：探活改用 GET Range，能识别成「可用」。
 */

const ASSET_BYTES = Buffer.from('fake-iroh-serve-binary-for-redirect-test\n')
const ASSET_SHA = createHash('sha256').update(ASSET_BYTES).digest('hex')
const ASSET = irohServeAssetName(IROH_SERVE_VERSION, 'linux', 'x64')
/**
 * 服务端按**任意平台**的资产名响应：`ensureIrohServe()` 不传参，用的是本机平台
 * （CI 的 windows/macos runner 会去下 `…-windows-amd64.exe` / `…-darwin-arm64`）。
 * 早期这里只登记 linux 资产名，于是 Linux 绿、Windows/macOS 必红 —— 平台无关才对。
 */
const ASSET_RE = /^\/iroh-serve-v[^/]+\/([^/]+?)(\.sha256)?$/
const HOP_RE = /^\/hop\/iroh-serve-v[^/]+\/([^/]+)$/

let server: Server
let base = ''
const backup = process.env.IROH_SERVE_MIRRORS

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '/'
    // 首跳：模拟 Gitee/GitHub/AtomGit 的 Release 资产 302（任何平台的资产名）。
    const first = ASSET_RE.exec(url)
    if (first !== null) {
      const asset = first[1]!
      if (first[2] === '.sha256') {
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        res.end(`${ASSET_SHA}  ${asset}\n`)
        return
      }
      res.writeHead(302, { Location: `/real/${asset}?sig=abc123` })
      res.end()
      return
    }
    // 二跳：签名在 query 里；丢了 query 就当 404（断言「原样保留」）。
    const real = /^\/real\/([^?]+)\?sig=abc123$/.exec(url)
    if (req.method === 'GET' && real !== null) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(ASSET_BYTES.length) })
      res.end(ASSET_BYTES)
      return
    }
    // 探活用的另一条源：GET 也是 302 → 200（与 AtomGit 的 HEAD 200/GET 302 相反方向）。
    const hop = HOP_RE.exec(url)
    if (hop !== null) {
      res.writeHead(302, { Location: `/real/${hop[1]!}?sig=abc123` })
      res.end()
      return
    }
    // 无限重定向：跟跳上限必须生效，不能一直 302 下去。
    if (url.startsWith('/loop')) {
      res.writeHead(302, { Location: '/loop' })
      res.end()
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  process.env.IROH_SERVE_MIRRORS = base
})

afterAll(async () => {
  if (backup === undefined) delete process.env.IROH_SERVE_MIRRORS
  else process.env.IROH_SERVE_MIRRORS = backup
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('iroh-bin 下载跟跳（issue IL1X2U）', () => {
  it('302 到签名 CDN 时跟跳并原样保留 query，落地文件与 .sha256 一致', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'iroh-redirect-'))
    try {
      const file = await ensureIrohServe(dir)
      expect(file).toBe(path.join(dir, 'iroh-bin', irohServeBinaryName()))
      const bytes = await readFile(file)
      expect(bytes.equals(ASSET_BYTES)).toBe(true)
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(ASSET_SHA)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('探活走 GET Range 并跟跳：301/302 链最终 2xx 才算可用', async () => {
    const probes = await probeMirrors([`${base}/hop/iroh-serve-v${IROH_SERVE_VERSION}`], ASSET, 3000)
    expect(probes[0]!.ms).not.toBeNull()
  })

  it('无限 302 会在上限处停下并报「重定向次数过多」，不静默成功', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'iroh-loop-'))
    const previous = process.env.IROH_SERVE_MIRRORS
    process.env.IROH_SERVE_MIRRORS = `${base}/loop`
    try {
      const error = await ensureIrohServe(dir).catch((cause: unknown) => cause)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toContain('重定向次数过多')
    } finally {
      process.env.IROH_SERVE_MIRRORS = previous
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('下载失败时面板拿到的是 irohErrorDownloadFailed + 聚合详情，而不是「本地不存在」', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'iroh-manager-'))
    const previous = process.env.IROH_SERVE_MIRRORS
    process.env.IROH_SERVE_MIRRORS = `${base}/loop`
    try {
      const manager = new IrohTunnelManager(dir)
      manager.updateSettings({ enabled: true, relayMode: 'ap' })
      await expect(manager.start(3091)).rejects.toThrow(/重定向次数过多/)
      expect(manager.publicState.errorKey).toBe('irohErrorDownloadFailed')
      expect(manager.publicState.error).toContain('下载失败')
      expect(manager.publicState.error).toContain('重定向次数过多')
    } finally {
      process.env.IROH_SERVE_MIRRORS = previous
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('默认落盘路径在 Windows 上带 .exe（与下载器实际写的名字一致）', () => {
    expect(defaultIrohServePath('/data', 'win32')).toBe(path.join('/data', 'iroh-bin', 'iroh-serve.exe'))
    expect(defaultIrohServePath('/data', 'linux')).toBe(path.join('/data', 'iroh-bin', 'iroh-serve'))
  })
})
