import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { adminRefusal } from '../src/host/auth.ts'
import {
  DEFAULT_DEVBRIDGE_SETTINGS,
  DevBridgeSettingsStore,
  DevBridgeTunnelManager,
  devbridgeArchiveUrl,
  devbridgeBinaryName,
  defaultDevBridgeTunnelName,
  extractTunnelId,
  extractTunnelUrl,
  formatMirrorErrors,
  parseDevBridgeSettings,
  parsePortList,
  parseTunnelList,
  sanitizeTunnelName,
  tarBinary,
} from '../src/host/devbridge.ts'
import { rendezvousAddresses } from '../src/host/rendezvous/addresses.ts'
import { manageDevbridge } from '../src/host/routes/devbridge.ts'
import { TUNNEL_MODE_EXEMPT_PATHS } from '../src/host/router.ts'

/**
 * DevBridge（第三个隧道 provider）的不变量。
 *
 * 1. 解析必须吃下 CLI 的 ANSI 颜色码——实测 `Tunnel URL:` 行带 `\x1b[36m…\x1b[0m`。
 * 2. 凭据只认 CLI 本地登录态；未登录要有结构化 errorKey，不让用户看到裸 ENOENT。
 * 3. `tunnelActive` 来自进程，是管理面判据 0 的第三个输入。
 * 4. 公网地址是普通 https，会合地址裁剪里 Cloudflare 优先、DevBridge 兜底。
 *
 * 临时目录刻意建在工作区内（不用 os.tmpdir）：这台机器禁止往 /tmp 写。
 */

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }).catch(() => {})
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(process.cwd(), '.test-devbridge-'))
  dirs.push(dir)
  return dir
}

/** 假 CLI：`.mjs` 走 process.execPath，与 iroh 的测试替身同口径（Windows 也能跑）。 */
async function fakeCli(dir: string, mode: 'logged-in' | 'not-logged-in' | 'renew-login' = 'logged-in'): Promise<string> {
  const file = path.join(dir, 'fake-devbridge.mjs')
  const authLine = mode === 'renew-login'
    ? "if (a[0] === 'auth') { console.log(existsSync(flag) ? 'Logged in (Huawei Cloud IAM)' : 'Not logged in'); process.exit(0) }"
    : `if (a[0] === 'auth') { console.log(${JSON.stringify(mode === 'logged-in' ? 'Logged in (Huawei Cloud IAM)' : 'Not logged in')}); process.exit(0) }`
  const body = `import { writeFileSync, existsSync } from 'node:fs'
const a = process.argv.slice(2)
const flag = new URL('./.logged-in', import.meta.url)
if (a[0] === 'auth' && a[1] === 'login') { writeFileSync(flag, '1'); console.log('Login successful'); process.exit(0) }
${authLine}
if (a[0] === 'update') { writeFileSync(new URL('./.renewed', import.meta.url), a.join(' ')); console.log('Tunnel updated successfully'); process.exit(0) }
if (a[0] === 'list') { console.log('Tunnel ID  Name  Description  Tunnel Expiration  Port Count'); process.exit(0) }
if (a[0] === 'create') { console.log('Tunnel ID:            faketunnel123'); process.exit(0) }
if (a[0] === 'port' && a[1] === 'list') { console.log('Port   Protocol  Allow Anonymous  Tunnel ID'); process.exit(0) }
if (a[0] === 'port' && a[1] === 'create') { console.log('Port created successfully'); process.exit(0) }
if (a[0] === 'host') {
  console.log('Hosting port: 18888')
  console.log('Tunnel URL: \\x1b[36mhttps://faketunnel123-18888.devbridge-s2.hwtunnel.com\\x1b[0m')
  console.log('Ready to accept connections')
  setTimeout(() => {}, 30000)
}
`
  await writeFile(file, body, 'utf8')
  return file
}

describe('DevBridge CLI 输出解析', () => {
  it('extractTunnelId 剥掉 ANSI，且不把表头当成 ID', () => {
    expect(extractTunnelId('Tunnel ID:            \x1b[36mfaketunnel123\x1b[0m\nName: x')).toBe('faketunnel123')
    expect(extractTunnelId('Tunnel ID  Name  Description\n')).toBeNull()
  })

  it('extractTunnelUrl 只认带 https 的 Tunnel URL 行，剥掉 ANSI', () => {
    const text = '\nTunnel URL: \x1b[36mhttps://faketunnel123-18888.devbridge-s2.hwtunnel.com\x1b[0m\nReady\n'
    expect(extractTunnelUrl(text)).toBe('https://faketunnel123-18888.devbridge-s2.hwtunnel.com')
    expect(extractTunnelUrl('WebSocket handshake url=wss://tunnel/m34pidkc\n')).toBeNull()
  })

  it('parseTunnelList 排除表头，parsePortList 只认端口行', () => {
    const tunnels = `Tunnel ID  Name                    Description  Tunnel Expiration  Port Count
m34pidkc   dsh-devbridge-ws-probe               24 hours           1         `
    expect(parseTunnelList(tunnels)).toEqual([{ id: 'm34pidkc', name: 'dsh-devbridge-ws-probe' }])
    const ports = `Port   Protocol  Allow Anonymous  Tunnel ID
18888  http      true             m34pidkc`
    expect(parsePortList(ports)).toEqual([18888])
  })

  it('下载 URL 用国内源且带版本与平台归档名', () => {
    expect(devbridgeBinaryName('linux', 'x64')).toBe('devbridge_linux_amd64_0.3.0-release')
    expect(devbridgeArchiveUrl('https://gitcode.example/releases', 'linux', 'x64'))
      .toBe('https://gitcode.example/releases/0.3.0-release/devbridge_linux_amd64_0.3.0-release.tar.gz')
  })
})

describe('DevBridgeSettings', () => {
  it('默认关闭且有效期 720 小时，expirationHours 只收 1–720 的整数（issue #IL47HY）', () => {
    expect(parseDevBridgeSettings({})).toEqual(DEFAULT_DEVBRIDGE_SETTINGS)
    expect(parseDevBridgeSettings({}).expirationHours).toBe(720)
    expect(parseDevBridgeSettings({ expirationHours: 24 }).expirationHours).toBe(24)
    expect(parseDevBridgeSettings({ expirationHours: 720 }).expirationHours).toBe(720)
    expect(() => parseDevBridgeSettings({ expirationHours: 0 })).toThrow(/1 and 720/)
    expect(() => parseDevBridgeSettings({ expirationHours: 721 })).toThrow(/1 and 720/)
  })

  it('忽略老客户端上报的 tunnelName，返回设置里恒为空（issue #IL47HY）', () => {
    const parsed = parseDevBridgeSettings({ tunnelName: '随便写' })
    expect(parsed.tunnelName).toBe('')
    expect(parseDevBridgeSettings({ enabled: true, tunnelName: 'dsh-old' }).tunnelName).toBe('')
  })

  it('落盘文件是 0600，损坏时回退默认而不是让面板打不开', async () => {
    const dir = await tempDir()
    const store = new DevBridgeSettingsStore(dir)
    const saved = store.save({ enabled: true, tunnelName: 'dsh-test', expirationHours: 24, apiKey: '' })
    // issue #IL47HY：load() 走 parseDevBridgeSettings，旧字段 tunnelName 被归一成 ''。
    expect(store.load()).toEqual({ ...saved, tunnelName: '' })
    const { statSync } = await import('node:fs')
    // 0600 是 POSIX 权限位语义；Windows 的 Node 不保留 Unix mode 位（stat 恒报 0666），
    // 该数值断言只在 POSIX runner 上有意义。文件确实以最小权限落盘由 POSIX CI 覆盖，
    // Windows 上下面仍断言内容可写回、损坏可回退，不因平台差异漏掉实质行为。
    if (process.platform !== 'win32') {
      expect(statSync(store.filePath).mode & 0o777).toBe(0o600)
    }
    const { writeFileSync } = await import('node:fs')
    writeFileSync(store.filePath, '{broken', 'utf8')
    expect(store.load()).toEqual(DEFAULT_DEVBRIDGE_SETTINGS)
  })
})

describe('DevBridgeTunnelManager', () => {
  it('start 拿到隧道 ID 与带 ANSI 的 URL，stop 后判据 0 的输入归零', async () => {
    const dir = await tempDir()
    const mgr = new DevBridgeTunnelManager(dir, await fakeCli(dir))
    mgr.updateSettings({ enabled: true, tunnelName: 'dsh-test' })
    expect(mgr.tunnelActive).toBe(false)
    const state = await mgr.start(18888)
    expect(state.tunnelId).toBe('faketunnel123')
    expect(await mgr.waitForUrl(3_000)).toBe('https://faketunnel123-18888.devbridge-s2.hwtunnel.com')
    expect(mgr.tunnelActive).toBe(true)
    // 判据 0：DevBridge 在跑时管理面关门（与 cloudflared / iroh 同一探针输入）。
    const refusal = adminRefusalFor(mgr.tunnelActive)
    expect(refusal?.code).toBe('TUNNEL_MODE_ADMIN_DISABLED')
    mgr.stop()
    expect(mgr.tunnelActive).toBe(false)
    expect(mgr.publicState.url).toBeNull()
  })

  it('未登录时给出结构化 errorKey，不把 CLI 输出当成功', async () => {
    const dir = await tempDir()
    const mgr = new DevBridgeTunnelManager(dir, await fakeCli(dir, 'not-logged-in'))
    mgr.updateSettings({ enabled: true })
    await expect(mgr.start(18888)).rejects.toThrow(/not logged in/)
    expect(mgr.publicState.errorKey).toBe('devbridgeErrorNotLoggedIn')
  })

  it('未登录时用保存的 Key 自动 login，并每次把隧道有效期续满', async () => {
    const dir = await tempDir()
    const mgr = new DevBridgeTunnelManager(dir, await fakeCli(dir, 'renew-login'))
    mgr.updateSettings({ enabled: true, apiKey: 'devbridge_testkey123456789' })
    await mgr.start(18888)
    expect(mgr.tunnelActive).toBe(true)
    expect(mgr.publicState.apiKeyConfigured).toBe(true)
    expect(mgr.publicState.apiKeyMasked).toBe('devb****6789')
    // issue #IL47HY：默认有效期改成 720，update -e 720 是每次复用后续满有效期的落点。
    const { readFileSync } = await import('node:fs')
    expect(readFileSync(path.join(dir, '.renewed'), 'utf8')).toMatch(/update faketunnel123 -e 720/)
    mgr.stop()
  })

  it('关掉 enabled 时自动停掉在跑的 host', async () => {
    const dir = await tempDir()
    const mgr = new DevBridgeTunnelManager(dir, await fakeCli(dir))
    mgr.updateSettings({ enabled: true })
    await mgr.start(18888)
    mgr.updateSettings({ enabled: false })
    expect(mgr.tunnelActive).toBe(false)
  })

  it('公开状态不泄露完整 Key，只出配置状态与脱敏串（落盘是 0600 明文）', async () => {
    const dir = await tempDir()
    const mgr = new DevBridgeTunnelManager(dir, await fakeCli(dir))
    mgr.updateSettings({ enabled: true, apiKey: 'devbridge_supersecret1234' })
    const state = mgr.publicState
    expect(JSON.stringify(state)).not.toContain('devbridge_supersecret1234')
    expect(state.apiKeyConfigured).toBe(true)
    expect(state.apiKeyMasked).toBe('devb****1234')
    const store = new DevBridgeSettingsStore(dir)
    const { statSync } = await import('node:fs')
    // 同上：0600 数值断言只适用于 POSIX；Windows 上由下一行的内容断言兜底。
    if (process.platform !== 'win32') {
      expect(statSync(store.filePath).mode & 0o777).toBe(0o600)
    }
    expect(await readFile(store.filePath, 'utf8')).toContain('devbridge_supersecret1234')
  })
})

describe('manageDevbridge 路由', () => {
  function ctxFor(pathname: string, method: string, body: unknown, mgr: DevBridgeTunnelManager | undefined, port = 3091) {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
    const req = {
      headers: { 'content-length': String(chunks.reduce((n, c) => n + c.length, 0)) },
      async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk },
    } as unknown as Parameters<typeof manageDevbridge>[0]['req']
    const response: { status: number; body: string } = { status: 0, body: '' }
    const res = {
      writeHead(status: number) { response.status = status; return res },
      end(payload?: Buffer | string) { response.body = payload === undefined ? '' : String(payload) },
    } as unknown as Parameters<typeof manageDevbridge>[0]['res']
    const options = {
      devbridge: mgr,
      remote: { status: () => ({ tunnelPort: port }) },
      database: { audit() {} },
    } as unknown as Parameters<typeof manageDevbridge>[0]['options']
    return {
      response,
      ctx: {
        options, bff: {} as never, req, res,
        url: new URL(`http://127.0.0.1${pathname}`),
        method, pathname, requestId: 'test-request',
      },
    }
  }

  it('未注入 manager 时不匹配（404）', async () => {
    const { ctx, response } = ctxFor('/manage/devbridge/status', 'GET', undefined, undefined)
    expect(await manageDevbridge(ctx)).toBe(false)
    expect(response.status).toBe(0)
  })

  it('status / settings / stop 都通，非法 expiration 是 400', async () => {
    const dir = await tempDir()
    const mgr = new DevBridgeTunnelManager(dir, await fakeCli(dir))
    const status = ctxFor('/manage/devbridge/status', 'GET', undefined, mgr)
    expect(await manageDevbridge(status.ctx)).toBe(true)
    expect(JSON.parse(status.response.body)).toMatchObject({ running: false })

    const bad = ctxFor('/manage/devbridge/settings', 'POST', { expirationHours: 999 }, mgr)
    await expect(manageDevbridge(bad.ctx)).rejects.toMatchObject({ status: 400 })

    const stop = ctxFor('/manage/devbridge/stop', 'POST', undefined, mgr)
    expect(await manageDevbridge(stop.ctx)).toBe(true)
    expect(JSON.parse(stop.response.body).running).toBe(false)
  })

  it('settings 响应不回显完整 API Key', async () => {
    const dir = await tempDir()
    const mgr = new DevBridgeTunnelManager(dir, await fakeCli(dir))
    mgr.updateSettings({ enabled: true, apiKey: 'devbridge_supersecret1234' })
    const { ctx, response } = ctxFor('/manage/devbridge/settings', 'POST', {}, mgr)
    expect(await manageDevbridge(ctx)).toBe(true)
    expect(response.body).not.toContain('devbridge_supersecret1234')
    expect(JSON.parse(response.body).state.apiKeyMasked).toBeTruthy()
  })

  it('settings 收到旧 tunnelName 字段：设置里为空、publicState 为自动名（issue #IL47HY）', async () => {
    const dir = await tempDir()
    const mgr = new DevBridgeTunnelManager(dir, await fakeCli(dir))
    const { ctx, response } = ctxFor('/manage/devbridge/settings', 'POST', { tunnelName: '随便写' }, mgr)
    expect(await manageDevbridge(ctx)).toBe(true)
    const body = JSON.parse(response.body)
    expect(body.settings.tunnelName).toBe('')
    expect(body.state.tunnelName).toBe(defaultDevBridgeTunnelName())
  })

  it('四条 DevBridge 管理路径豁免判据 0，config/text 不豁免', () => {
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/devbridge/status')).toBe(true)
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/devbridge/stop')).toBe(true)
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/devbridge/start')).toBe(true)
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/devbridge/settings')).toBe(true)
    expect(TUNNEL_MODE_EXEMPT_PATHS.has('/manage/config/text')).toBe(false)
  })
})

describe('会合地址裁剪', () => {
  it('Cloudflare 未开时由 DevBridge 顶上，且未勾选就不上报', () => {
    const base = { remote: { remoteEnabled: false, port: 3090, host: '127.0.0.1' }, scope: 'all' as const }
    expect(rendezvousAddresses({ ...base, cloudflare: { enabled: false, url: null }, devbridge: { enabled: true, url: 'https://db.example' } }))
      .toEqual(['https://db.example'])
    expect(rendezvousAddresses({ ...base, cloudflare: { enabled: false, url: null }, devbridge: { enabled: false, url: 'https://db.example' } }))
      .toEqual([])
  })

  it('两条隧道都开启时全量上报，Cloudflare 在 DevBridge 之前（issue IL46ST）', () => {
    expect(rendezvousAddresses({
      remote: { remoteEnabled: false, port: 3090, host: '127.0.0.1' },
      cloudflare: { enabled: true, url: 'https://cf.example' },
      devbridge: { enabled: true, url: 'https://db.example' },
      scope: 'all',
    })).toEqual(['https://cf.example', 'https://db.example'])
  })
})

/** 判据 0 的最小请求：隧道在跑就先返回，其余字段不重要。 */
function adminRefusalFor(tunnelActive: boolean) {
  return adminRefusal(
    { headers: { host: '127.0.0.1:3090' }, socket: { remoteAddress: '127.0.0.1' } } as never,
    { tunnelActive },
  )
}

describe('Windows tar 回退与错误聚合（issue #IL44AP）', () => {
  it('Windows 用 SystemRoot 下的 tar.exe，不再依赖 PATH', () => {
    expect(tarBinary('win32', 'D:\\Win')).toBe(path.join('D:\\Win', 'System32', 'tar.exe'))
    expect(tarBinary('win32', undefined)).toBe(path.join('C:\\Windows', 'System32', 'tar.exe'))
    expect(tarBinary('linux', 'D:\\Win')).toBe('tar')
  })

  it('错误聚合保留每个镜像的真实原因，不再只报最后一个 403', () => {
    const text = formatMirrorErrors([
      { mirror: 'https://gitcode.com/CloudDeveloperDepartment/devbrige/releases/download', message: 'tar 解包失败：spawn tar ENOENT' },
      { mirror: 'https://tools-artifact.developer.huaweicloud.com/sharedata/devbridge', message: 'HTTP 403' },
    ])
    expect(text).toContain('gitcode.com: tar 解包失败：spawn tar ENOENT')
    expect(text).toContain('tools-artifact.developer.huaweicloud.com: HTTP 403')
    expect(text).toContain('2 个源均失败')
  })
})

describe('隧道名与凭据回显', () => {
  it('默认隧道名洗成 CLI 接受的形状（点号、首尾连字符都不合法）', () => {
    expect(sanitizeTunnelName('.dsh-remote-bridge')).toBe('dsh-remote-bridge')
    expect(sanitizeTunnelName('dsh-bridge-.dsh-remote-')).toBe('dsh-bridge-dsh-remote')
    expect(sanitizeTunnelName('-中文 test-')).toBe('中文test')
    expect(sanitizeTunnelName('a'.repeat(70)).length).toBe(64)
  })

})

describe('defaultDevBridgeTunnelName（issue #IL47HY）', () => {
  it('常规 hostname 洗成小写、只留 [a-z0-9-]，首尾连字符去掉', () => {
    expect(defaultDevBridgeTunnelName('Def-4C8G11700')).toBe('dsh-bridge-def-4c8g11700')
    expect(defaultDevBridgeTunnelName('中文-PC')).toBe('dsh-bridge-pc')
    expect(defaultDevBridgeTunnelName('PC_01')).toBe('dsh-bridge-pc01')
    expect(defaultDevBridgeTunnelName('---ABC---')).toBe('dsh-bridge-abc')
  })

  it('中文/纯符号/纯空格主机名走 SHA-256 前 12 位兜底，稳定且不撞名', () => {
    const hosts = ['我的电脑', '___', '...', '   ']
    const names = hosts.map(host => defaultDevBridgeTunnelName(host))
    for (const name of names) expect(name).toMatch(/^dsh-bridge-[0-9a-f]{12}$/)
    expect(new Set(names).size).toBe(hosts.length)
    expect(defaultDevBridgeTunnelName('我的电脑')).toBe(defaultDevBridgeTunnelName('我的电脑'))
  })

  it('80 字符 hostname 截成 63 字符（前缀 11 + 52），不再二次截断', () => {
    const name = defaultDevBridgeTunnelName('a'.repeat(80))
    expect(name).toBe(`dsh-bridge-${'a'.repeat(52)}`)
    expect(name.length).toBe(63)
  })

  it('任何 hostname 都产出纯 ASCII 隧道名', () => {
    const hosts = ['Def-4C8G11700', '我的电脑', '中文-PC', 'PC_01', '___', '...', 'a'.repeat(80), 'A B C']
    for (const host of hosts) {
      const name = defaultDevBridgeTunnelName(host)
      expect(name).toMatch(/^[\x20-\x7E]+$/)
      expect(name).toMatch(/^dsh-bridge-[a-z0-9-]+$/)
    }
  })
})
