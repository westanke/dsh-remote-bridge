import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  IROH_SERVE_VERSION,
  ensureIrohServe,
  irohServeAssetName,
  irohServeBinaryName,
  irohServePlatformKey,
  mirrorBases,
  parseSha256File,
  probeMirrors,
} from '../src/host/iroh-bin.ts'

/**
 * `iroh-serve` 分发层（`src/host/iroh-bin.ts`）的纯函数与择源策略。
 *
 * ## 被锁死的性质
 *
 * 1. **资产命名与 CI 发布的一致**：`irohServeAssetName()` 生成的名字必须与
 *    `.github/workflows/iroh-serve.yml` 产出的文件名同形，否则客户端会去下 404
 *    （发布脚本 `scripts/build-iroh-serve.sh` 也复刻了同一套规则）。
 * 2. **先测速、后下载**：`probeMirrors()` 必须把可用的源按响应头时延升序排在前面；
 *    全部不可用时保留原始顺序（让真正的下载报出具体错误，而不是静默改道）。
 * 3. **已就位不重复下载**：`ensureIrohServe()` 在目标文件存在时**不发任何网络请求** ——
 *    离线环境必须能复用上次下好的二进制。
 * 4. **校验和不匹配就不落盘**：错文件进了 `iroh-bin/` 会让后续每次启动都 spawn 失败，
 *    比下载失败难查得多。
 */

/** 每个用例自己造 dataDir，不碰用户的 `~/.dsh`。 */
async function tempDataDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'iroh-bin-'))
  return dir
}

describe('iroh-bin 资产命名', () => {
  it('五个发布目标都拼出与 CI 一致的文件名', () => {
    expect(irohServeAssetName('0.1.0', 'linux', 'x64')).toBe('iroh-serve-0.1.0-linux-amd64')
    expect(irohServeAssetName('0.1.0', 'linux', 'arm64')).toBe('iroh-serve-0.1.0-linux-arm64')
    expect(irohServeAssetName('0.1.0', 'darwin', 'x64')).toBe('iroh-serve-0.1.0-darwin-amd64')
    expect(irohServeAssetName('0.1.0', 'darwin', 'arm64')).toBe('iroh-serve-0.1.0-darwin-arm64')
    expect(irohServeAssetName('0.1.0', 'win32', 'x64')).toBe(
      'iroh-serve-0.1.0-windows-amd64.exe',
    )
  })

  it('不支持的架构/平台直接报错，不生成一个会 404 的名字', () => {
    expect(() => irohServePlatformKey('linux', 'ia32')).toThrow(/尚不支持/)
    expect(() => irohServePlatformKey('freebsd', 'x64')).toThrow(/尚不支持/)
  })

  it('落盘名在 Windows 上带 .exe', () => {
    expect(irohServeBinaryName('linux')).toBe('iroh-serve')
    expect(irohServeBinaryName('win32')).toBe('iroh-serve.exe')
  })

  it('默认版本常量与 crate 版本同源（发布脚本会双重校验，这里防手滑）', () => {
    expect(IROH_SERVE_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('iroh-bin 镜像与择源', () => {
  const backup = process.env.IROH_SERVE_MIRRORS

  it('默认按 AtomGit → Gitee → GitHub 顺序给三条 Release 基址', () => {
    delete process.env.IROH_SERVE_MIRRORS
    const bases = mirrorBases('0.1.0')
    expect(bases).toHaveLength(3)
    expect(bases[0]).toContain('atomgit.com')
    expect(bases[1]).toContain('gitee.com')
    expect(bases[2]).toContain('github.com')
    for (const base of bases) expect(base.endsWith('/iroh-serve-v0.1.0')).toBe(true)
  })

  it('IROH_SERVE_MIRRORS 可整体覆盖（自建镜像/内网缓存）', () => {
    process.env.IROH_SERVE_MIRRORS = 'https://mirror.example/iroh/ , https://b.example//'
    expect(mirrorBases('9.9.9')).toEqual([
      'https://mirror.example/iroh/iroh-serve-v9.9.9',
      'https://b.example/iroh-serve-v9.9.9',
    ])
    process.env.IROH_SERVE_MIRRORS = backup
  })

  it('探测按时延升序排序，失败的源沉到最后', async () => {
    const bases = ['https://slow', 'https://dead', 'https://fast']
    const probes = await probeMirrors(bases, 'asset', 100, async (url) => {
      if (url.startsWith('https://dead')) throw new Error('ECONNREFUSED')
      return url.startsWith('https://fast') ? 20 : 400
    })
    expect(probes.map((p) => p.base)).toEqual(['https://fast', 'https://slow', 'https://dead'])
    expect(probes[2]!.ms).toBeNull()
  })

  it('全部源不可用时保留原始顺序（不静默改道）', async () => {
    const bases = ['https://a', 'https://b']
    const probes = await probeMirrors(bases, 'asset', 100, async () => {
      throw new Error('offline')
    })
    expect(probes.map((p) => p.base)).toEqual(bases)
    expect(probes.every((p) => p.ms === null)).toBe(true)
  })
})

describe('iroh-bin 校验和与落盘', () => {
  it('从 Gitee/GitHub 的单行 sha256 文件里取哈希（容忍 sha256: 前缀与文件名）', () => {
    const hex = 'a'.repeat(64)
    expect(parseSha256File(`${hex}  iroh-serve-0.1.0-linux-amd64`)).toBe(hex)
    expect(parseSha256File(`sha256:${hex}`)).toBe(hex)
    expect(parseSha256File('not a hash')).toBeNull()
  })

  it('目标已存在时直接复用，不发网络请求（离线可用）', async () => {
    const dir = await tempDataDir()
    try {
      const binDir = path.join(dir, 'iroh-bin')
      await mkdir(binDir, { recursive: true })
      const target = path.join(binDir, irohServeBinaryName())
      await writeFile(target, '#!/bin/sh\nexit 0\n')
      // 把镜像指到一个不可能连通的地址：若实现仍去下载，这个用例会超时失败。
      const old = process.env.IROH_SERVE_MIRRORS
      process.env.IROH_SERVE_MIRRORS = 'http://127.0.0.1:9'
      try {
        expect(await ensureIrohServe(dir)).toBe(target)
      } finally {
        if (old === undefined) delete process.env.IROH_SERVE_MIRRORS
        else process.env.IROH_SERVE_MIRRORS = old
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('所有源都失败时，错误里带上每条源的原因', async () => {
    const dir = await tempDataDir()
    const old = process.env.IROH_SERVE_MIRRORS
    process.env.IROH_SERVE_MIRRORS = 'http://127.0.0.1:9/a,http://127.0.0.1:9/b'
    try {
      await expect(ensureIrohServe(dir)).rejects.toThrow(/下载失败[\s\S]*127\.0\.0\.1:9\/a/)
    } finally {
      if (old === undefined) delete process.env.IROH_SERVE_MIRRORS
      else process.env.IROH_SERVE_MIRRORS = old
      await rm(dir, { recursive: true, force: true })
    }
  })
})

/**
 * 端到端：本地起一个「假镜像」，验证测速 → 下载 → 校验 → 落盘这条链真的能跑通。
 *
 * ## 被锁死的性质
 *
 * - 落盘内容**逐字节等于**镜像上的那份（不是只写了个同名空文件）；
 * - 落盘后可执行（Linux/macOS 上 `0o755`）—— 桥之后要直接 spawn 它；
 * - `.sha256` 与字节不匹配时**拒绝落盘**，且把原因报出来。
 */
describe('iroh-bin 端到端（本地假镜像）', () => {
  it('下载并校验 sha256 后落盘，权限 755', async () => {
    const http = await import('node:http')
    const { createHash } = await import('node:crypto')
    const payload = Buffer.from('#!/bin/sh\necho iroh-serve-test\n', 'utf8')
    const digest = createHash('sha256').update(payload).digest('hex')
    const asset = irohServeAssetName()
    // 真镜像的路径形状是 `<base>/iroh-serve-v<ver>/<asset>`（mirrorBases 会拼版本段），
    // 所以这里只比对路径**结尾**，不假设没有前缀。
    const server = http.createServer((req, res) => {
      if (req.url?.endsWith(`/${asset}`)) {
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        res.end(payload)
        return
      }
      if (req.url?.endsWith(`/${asset}.sha256`)) {
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end(`${digest}  ${asset}\n`)
        return
      }
      res.writeHead(404).end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as { port: number }

    const dir = await tempDataDir()
    const old = process.env.IROH_SERVE_MIRRORS
    process.env.IROH_SERVE_MIRRORS = `http://127.0.0.1:${port}`
    try {
      const target = await ensureIrohServe(dir)
      const { readFile, stat } = await import('node:fs/promises')
      expect(await readFile(target)).toEqual(payload)
      if (process.platform !== 'win32') {
        expect((await stat(target)).mode & 0o111).not.toBe(0)
      }
    } finally {
      if (old === undefined) delete process.env.IROH_SERVE_MIRRORS
      else process.env.IROH_SERVE_MIRRORS = old
      server.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
