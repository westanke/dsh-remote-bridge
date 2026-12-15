import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { manageIroh } from '../src/host/routes/iroh.ts'
import {
  DEFAULT_IROH_SETTINGS,
  IrohSettingsStore,
  IrohTunnelManager,
  extractTicket,
  isValidRelayUrl,
  parseIrohSettings,
  relayArgs,
} from '../src/host/iroh.ts'

/**
 * iroh 隧道（实验性第二 provider）的单元测试。
 *
 * 守四类会静默出错的不变量：
 * 1. **自建 relay 必填**：`custom` 却没有合法 https 地址时必须报错，不能悄悄退回公共 relay
 *    （否则「我的流量走了谁」永远查不出来）。
 * 2. **ticket 解析**：只认 `TICKET=` 行，且太短的不算（空行/占位符不能被当成就绪）。
 * 3. **进程状态**：`tunnelActive` 必须来自进程，不是请求头 —— 它是管理面判据 0 的输入。
 * 4. **改 relay 必须重启**：旧进程还挂在旧 relay 上，不重启就是假生效。
 */

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }).catch(() => {})
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'iroh-'))
  dirs.push(dir)
  return dir
}

/**
 * 造一个假 sidecar：打印 ticket 后挂住，收到 SIGTERM 才退出。
 *
 * Windows 不能 spawn `.sh`（`spawn EFTYPE`），所以那边写一个 `.mjs` 交给 node 跑；
 * `IrohTunnelManager` 见到 `.mjs`/`.js` 会用 `process.execPath` 起它 —— 只服务于测试替身，
 * 真二进制永远是 `iroh-serve` / `iroh-serve.exe`。
 */
async function fakeSidecar(dir: string, opts: { ticket?: string; exitCode?: number } = {}): Promise<string> {
  if (process.platform === 'win32') {
    const file = path.join(dir, 'fake-iroh-serve.mjs')
    const body = opts.exitCode === undefined
      ? `console.log('TICKET=${opts.ticket ?? 'endpointid1234@127.0.0.1:4433'}')\nsetTimeout(() => {}, 30000)\n`
      : `console.error('boom')\nprocess.exit(${opts.exitCode})\n`
    await writeFile(file, body, 'utf8')
    return file
  }
  const file = path.join(dir, 'fake-iroh-serve.sh')
  const body = opts.exitCode === undefined
    ? `#!/bin/sh\necho "TICKET=${opts.ticket ?? 'endpointid1234@127.0.0.1:4433'}"\nexec sleep 30\n`
    : `#!/bin/sh\necho "boom" >&2\nexit ${opts.exitCode}\n`
  await writeFile(file, body, 'utf8')
  await chmod(file, 0o755)
  return file
}

describe('parseIrohSettings', () => {
  it('falls back to the disabled/ap defaults for empty input', () => {
    expect(parseIrohSettings({})).toEqual(DEFAULT_IROH_SETTINGS)
    expect(DEFAULT_IROH_SETTINGS.enabled).toBe(false)
  })

  it('requires an https relayUrl when relayMode is custom', () => {
    expect(() => parseIrohSettings({ relayMode: 'custom' })).toThrow(/relayUrl/)
    expect(() => parseIrohSettings({ relayMode: 'custom', relayUrl: 'http://relay.local' })).toThrow(/relayUrl/)
    expect(parseIrohSettings({ relayMode: 'custom', relayUrl: 'https://relay.example.com' })).toMatchObject({
      relayMode: 'custom',
      relayUrl: 'https://relay.example.com',
    })
  })

  it('rejects unknown relay modes instead of silently defaulting', () => {
    expect(() => parseIrohSettings({ relayMode: 'public' })).toThrow(/relayMode/)
  })

  it('only treats explicit true as enabled', () => {
    expect(parseIrohSettings({ enabled: 'yes' }).enabled).toBe(false)
    expect(parseIrohSettings({ enabled: true }).enabled).toBe(true)
  })
})

describe('isValidRelayUrl', () => {
  it('accepts only https URLs with a host', () => {
    expect(isValidRelayUrl('https://relay.example.com')).toBe(true)
    expect(isValidRelayUrl('https://relay.example.com:8443/base')).toBe(true)
    expect(isValidRelayUrl('http://relay.example.com')).toBe(false)
    expect(isValidRelayUrl('relay.example.com')).toBe(false)
    expect(isValidRelayUrl('https://')).toBe(false)
  })
})

describe('extractTicket', () => {
  it('reads the TICKET= line from sidecar output', () => {
    expect(extractTicket('starting...\nTICKET=abcd1234@1.2.3.4:4433\n')).toBe('abcd1234@1.2.3.4:4433')
  })

  it('ignores output without a ticket or with a stub value', () => {
    expect(extractTicket('listening on 127.0.0.1')).toBeNull()
    expect(extractTicket('TICKET=abc')).toBeNull()
  })
})

describe('relayArgs', () => {
  it('maps relay modes onto sidecar flags', () => {
    expect(relayArgs({ enabled: true, relayMode: 'ap', relayUrl: '' })).toEqual(['--relay-mode', 'ap'])
    expect(relayArgs({ enabled: true, relayMode: 'off', relayUrl: '' })).toEqual(['--relay-mode', 'off'])
    expect(relayArgs({ enabled: true, relayMode: 'custom', relayUrl: 'https://r.example.com' })).toEqual([
      '--relay-mode', 'custom', '--relay-url', 'https://r.example.com',
    ])
  })
})

describe('IrohSettingsStore', () => {
  it('round-trips settings and falls back to defaults on corrupt files', async () => {
    const dir = await tempDir()
    const store = new IrohSettingsStore(dir)
    expect(store.load()).toEqual(DEFAULT_IROH_SETTINGS)
    store.save({ enabled: true, relayMode: 'custom', relayUrl: 'https://relay.example.com' })
    expect(store.load()).toEqual({ enabled: true, relayMode: 'custom', relayUrl: 'https://relay.example.com' })
    await writeFile(store.filePath, '{not json', 'utf8')
    expect(store.load()).toEqual(DEFAULT_IROH_SETTINGS)
  })
})

describe('IrohTunnelManager', () => {
  it('starts, captures the ticket, and stops', async () => {
    const dir = await tempDir()
    const bin = await fakeSidecar(dir)
    const mgr = new IrohTunnelManager(dir, bin)
    mgr.updateSettings({ enabled: true, relayMode: 'ap' })
    const started = await mgr.start(3091)
    expect(started.running).toBe(true)
    const ticket = await mgr.waitForTicket(3000)
    expect(ticket).toBe('endpointid1234@127.0.0.1:4433')
    expect(mgr.tunnelActive).toBe(true)
    expect(mgr.publicState.ticket).toBe(ticket)
    mgr.stop()
    expect(mgr.tunnelActive).toBe(false)
    expect(mgr.publicState.ticket).toBeNull()
  })

  it('refuses to start while disabled and reports a structured error key', async () => {
    const dir = await tempDir()
    const bin = await fakeSidecar(dir)
    const mgr = new IrohTunnelManager(dir, bin)
    await expect(mgr.start(3091)).rejects.toThrow(/disabled/)
    expect(mgr.publicState.errorKey).toBe('irohErrorDisabled')
  })

  it('reports a missing binary instead of ENOENT noise', async () => {
    const dir = await tempDir()
    const mgr = new IrohTunnelManager(dir, path.join(dir, 'missing-iroh-serve'))
    mgr.updateSettings({ enabled: true, relayMode: 'ap' })
    await expect(mgr.start(3091)).rejects.toThrow(/binary/)
    expect(mgr.publicState.errorKey).toBe('irohErrorBinaryMissing')
  })

  it('stops the running process when the relay setting changes', async () => {
    const dir = await tempDir()
    const bin = await fakeSidecar(dir)
    const mgr = new IrohTunnelManager(dir, bin)
    mgr.updateSettings({ enabled: true, relayMode: 'ap' })
    await mgr.start(3091)
    expect(mgr.tunnelActive).toBe(true)
    mgr.updateSettings({ relayMode: 'custom', relayUrl: 'https://relay.example.com' })
    expect(mgr.tunnelActive).toBe(false)
  })

  it('runs a .mjs test double through node (Windows has no spawn for shell scripts)', async () => {
    // Windows 上 `spawn('x.sh')` 直接 EFTYPE，CI 三行红（22/24 两个 node 版本 + pack）。
    // 这里把「.mjs 走 process.execPath」这条替身通路钉住，免得下次又只在 Windows 红。
    const dir = await tempDir()
    const file = path.join(dir, 'fake-iroh-serve.mjs')
    await writeFile(file, "console.log('TICKET=endpointid1234@127.0.0.1:4433')\nsetTimeout(() => {}, 30000)\n", 'utf8')
    const mgr = new IrohTunnelManager(dir, file)
    mgr.updateSettings({ enabled: true, relayMode: 'ap' })
    const started = await mgr.start(3091)
    expect(started.running).toBe(true)
    expect(await mgr.waitForTicket(3000)).toBe('endpointid1234@127.0.0.1:4433')
    mgr.stop()
    expect(mgr.tunnelActive).toBe(false)
  })

  it('never reports running without a live child process (judgement 0 input)', async () => {
    const dir = await tempDir()
    const bin = await fakeSidecar(dir)
    const mgr = new IrohTunnelManager(dir, bin)
    mgr.updateSettings({ enabled: true, relayMode: 'ap' })
    expect(mgr.tunnelActive).toBe(false)
    await mgr.start(3091)
    expect(mgr.publicState.running).toBe(true)
    mgr.stop()
    expect(mgr.publicState.running).toBe(false)
  })
})

describe('iroh 管理面豁免表', () => {
  it('exempts all four iroh endpoints from judgement 0 so two tunnels can coexist', async () => {
    const { TUNNEL_MODE_EXEMPT_PATHS } = await import('../src/host/router.ts')
    // 2026-12-15：cloudflared 在跑时本机面板必须仍能启动/配置 iroh（会合服务走内部
    // ensureIroh 本就能让两条隧道并存，面板不该被判据 0 挡住）。四条一起豁免判据 0。
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/iroh/status')).toBe(true)
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/iroh/stop')).toBe(true)
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/iroh/settings')).toBe(true)
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/iroh/start')).toBe(true)
    // 能签发令牌的端点依旧绝不豁免。
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/config/text')).toBe(false)
  })
})

describe('manageIroh 路由', () => {
  function ctxFor(pathname: string, method: string, body: unknown, mgr: IrohTunnelManager, port = 3091) {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
    const req = {
      headers: { 'content-length': String(chunks.reduce((n, c) => n + c.length, 0)) },
      async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk },
    } as unknown as Parameters<typeof manageIroh>[0]['req']
    const response: { status: number; body: string } = { status: 0, body: '' }
    const res = {
      writeHead(status: number) { response.status = status; return res },
      end(payload?: Buffer | string) { response.body = payload === undefined ? '' : String(payload) },
    } as unknown as Parameters<typeof manageIroh>[0]['res']
    const options = {
      iroh: mgr,
      remote: { status: () => ({ tunnelPort: port }) },
      database: { audit() {} },
    } as unknown as Parameters<typeof manageIroh>[0]['options']
    return {
      response,
      ctx: {
        options,
        bff: {} as never,
        req,
        res,
        url: new URL(`http://127.0.0.1${pathname}`),
        method,
        pathname,
        requestId: 'test-request',
      },
    }
  }

  it('returns 404-equivalent (no match) when the manager is not injected', async () => {
    const { manageIroh } = await import('../src/host/routes/iroh.ts')
    const { response, ctx } = ctxFor('/manage/iroh/status', 'GET', undefined, undefined as never)
    ;(ctx.options as { iroh?: unknown }).iroh = undefined
    expect(await manageIroh(ctx)).toBe(false)
    expect(response.status).toBe(0)
  })

  it('rejects a custom relay without an https URL with a structured 400', async () => {
    const { manageIroh } = await import('../src/host/routes/iroh.ts')
    const dir = await tempDir()
    const { ctx } = ctxFor('/manage/iroh/settings', 'POST', { relayMode: 'custom', relayUrl: '' }, new IrohTunnelManager(dir, '/nonexistent'))
    await expect(manageIroh(ctx)).rejects.toMatchObject({ status: 400, code: 'IROH_SETTINGS_INVALID' })
  })

  it('starts serve and returns the ticket on /start', async () => {
    const { manageIroh } = await import('../src/host/routes/iroh.ts')
    const dir = await tempDir()
    const bin = await fakeSidecar(dir)
    const mgr = new IrohTunnelManager(dir, bin)
    mgr.updateSettings({ enabled: true, relayMode: 'ap' })
    const { response, ctx } = ctxFor('/manage/iroh/start', 'POST', { ticket: true }, mgr)
    expect(await manageIroh(ctx)).toBe(true)
    expect(response.status).toBe(201)
    expect(JSON.parse(response.body)).toMatchObject({ running: true, ticket: 'endpointid1234@127.0.0.1:4433' })
    mgr.stop()
  })
})
