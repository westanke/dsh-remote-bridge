import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthService, isByteStreamRequest } from '../src/host/auth.ts'
import { ApiError } from '../src/host/errors.ts'
import { ApiRouter } from '../src/host/router.ts'

/**
 * 【可用性缺陷｜中危】读图把主配额吃光（2026-12-08 修复）。
 *
 * ## 被修复的性质
 *
 * 主桶 120/60s 是按「一屏应用层调用」估的，而渲染一屏图片客户端要发**两次**
 * 请求/张（`roots/resolve` → `roots/{id}/content`，见 `dsh-Chat` 的
 * `gateway_rest.dart:171`/`:379`）。40 张图 = 80 次，落在同一个桶里，滚一屏多一点
 * 就把配额吃光，之后连 `chat/sessions/{id}/messages` 也 429 —— 症状是「图片一直
 * 显示取图中」，根因是配额被字节读挤占，不是限流参数调小了。
 *
 * ## 修法与三条断言
 *
 * 字节流只读的**四条**路由（`roots/resolve`、`roots/{id}/content`、
 * `attachments/{id}`、`image-handoff`）走独立读桶 600/60s：
 *
 * 1. **白名单 fail-closed**：只有 `GET` + 精确路径命中才进读桶；同路径 `POST`
 *    仍走主桶（写操作不许被放宽），`roots/{id}/entries`、`messages` 这类只读但
 *    非字节流的路径也仍走主桶。
 * 2. **两条桶互不连坐**：读桶耗尽不影响主桶，反之亦然；两侧阈值相等
 *    （本机更宽 = 伪装成本机的动机，见 `rate-limit-peer-class.spec.ts` 文件头）。
 * 3. **429 带 `Retry-After`**：客户端不必猜退避时长（`gateway_retry.dart` 注释
 *    自认「撞上 429 是常态」）。
 */

const make = (headers: Record<string, string> = {}, remote = '127.0.0.1'): IncomingMessage => ({
  headers,
  socket: { remoteAddress: remote },
} as unknown as IncomingMessage)

/** 本机管理员请求：带 `x-dsh-remote-bridge-admin: 1` 之外一律走 Bearer；这里只要配额，用错 token 即可。 */
const withBearer = (token: string, remote = '127.0.0.1'): IncomingMessage =>
  make({ authorization: `Bearer ${token}` }, remote)

describe('isByteStreamRequest：白名单是穷举且 fail-closed', () => {
  it('accepts the four byte-stream GET routes the image path actually uses', () => {
    expect(isByteStreamRequest('GET', '/api/v1/roots/resolve')).toBe(true)
    expect(isByteStreamRequest('GET', '/api/v1/roots/root-1/content')).toBe(true)
    expect(isByteStreamRequest('GET', '/api/v1/attachments/sha256:abc')).toBe(true)
    expect(isByteStreamRequest('GET', '/api/v1/image-handoff')).toBe(true)
  })

  it('rejects the same paths when the method is not GET', () => {
    // 写操作（`PUT .../content` 覆盖文件）绝不允许被放宽到 600/60s。
    for (const pathname of [
      '/api/v1/roots/resolve',
      '/api/v1/roots/root-1/content',
      '/api/v1/attachments/sha256:abc',
      '/api/v1/image-handoff',
    ]) {
      expect(isByteStreamRequest('POST', pathname), pathname).toBe(false)
      expect(isByteStreamRequest('PUT', pathname), pathname).toBe(false)
    }
  })

  it('rejects other read-only paths that are not part of the image render chain', () => {
    // 「只读」不是判据 —— 否则每个读端点都要争论一次。判据是「渲染一屏图片必经」。
    for (const pathname of [
      '/api/v1/roots',
      '/api/v1/roots/root-1/entries',
      '/api/v1/chat/sessions/s1/messages',
      '/api/v1/trash',
      '/api/v1/image-handoff/extra',
      '/dsh-remote-bridge-api/api/v1/roots/root-1/content', // 带前缀的原始形态不许命中
    ]) {
      expect(isByteStreamRequest('GET', pathname), pathname).toBe(false)
    }
  })
})

describe('AuthService：读桶与主桶分开计', () => {
  it('exposes an independent, stable read limiter per peer class', () => {
    const auth = new AuthService({} as never)
    const local = make()
    const tunnelled = make({ 'cf-connecting-ip': '203.0.113.9' })
    expect(auth.readLimiter(local)).not.toBe(auth.requestLimiter(local))
    expect(auth.readLimiter(local)).not.toBe(auth.readLimiter(tunnelled))
    expect(auth.readLimiter(local)).toBe(auth.readLimiter(local))
  })

  it('exhausting the read budget leaves the main budget intact', () => {
    const auth = new AuthService({} as never)
    const req = withBearer('device-token')
    const read = auth.readLimiter(req)
    for (let index = 0; index < 600; index += 1) read.consume('local:127.0.0.1')
    expect(() => read.consume('local:127.0.0.1')).toThrowError(ApiError)
    // 主桶一次都没被扣 —— 这就是「读图不吃应用层配额」。
    for (let index = 0; index < 120; index += 1) auth.requestLimiter(req).consume('local:127.0.0.1')
    expect(() => auth.requestLimiter(req).consume('local:127.0.0.1')).toThrowError(ApiError)
  })

  it('gives the read budget equal thresholds on both peer classes', () => {
    const auth = new AuthService({} as never)
    // 隧道侧 600 打满；本机侧必须仍是 600（更宽就成了「伪装成本机」的动机）。
    const tunnelled = make({ 'cf-connecting-ip': '203.0.113.9' })
    for (let index = 0; index < 600; index += 1) auth.readLimiter(tunnelled).consume('tunnelled:203.0.113.9')
    expect(() => auth.readLimiter(tunnelled).consume('tunnelled:203.0.113.9')).toThrowError(ApiError)
    for (let index = 0; index < 600; index += 1) auth.readLimiter(make()).consume('local:127.0.0.1')
    expect(() => auth.readLimiter(make()).consume('local:127.0.0.1')).toThrowError(ApiError)
  })

  it('defaults to the main bucket when the caller does not ask for the read bucket', () => {
    // 一个永远认证成功的假库：这条用例只关心「哪个桶被扣」，不关心身份细节。
    const device = { id: 'd1', name: 'probe', scopes: ['files.read'], rootIds: [], allowAllPaths: false }
    const auth = new AuthService({
      authenticate: () => device,
      recordDeviceIdentity: () => false,
    } as never)
    const req = withBearer('device-token')
    // 缺省必须走主桶：调用方忘传/传错只会「更严」，不会放宽。
    for (let index = 0; index < 120; index += 1) auth.principal(req)
    expect(() => auth.principal(req)).toThrowError(ApiError)
    // 读桶此刻还没被扣过 —— 还能用完它自己的 600。
    for (let index = 0; index < 600; index += 1) auth.principal(req, { bucket: 'read' })
    expect(() => auth.principal(req, { bucket: 'read' })).toThrowError(ApiError)
  })
})

describe('ApiRouter：按路径选桶（接线）', () => {
  const handled: Array<Record<string, unknown>> = []
  let close: (() => Promise<void>) | undefined
  let dataDir: string | undefined

  afterEach(async () => {
    await close?.()
    close = undefined
    if (dataDir !== undefined) await rm(dataDir, { recursive: true, force: true })
    dataDir = undefined
    handled.length = 0
  })

  const start = async (): Promise<string> => {
    dataDir = await mkdtemp(join(tmpdir(), 'daw-read-bucket-'))
    const router = new ApiRouter({
      database: { dataDir } as never,
      auth: {
        principal: (_req: unknown, options: Record<string, unknown> = {}) => {
          handled.push(options)
          return { kind: 'device' }
        },
        requireAdmin: () => undefined,
        pairingLimiter: () => ({ consume: () => undefined }),
        failureLimiter: () => ({ consume: () => undefined }),
      } as never,
      files: {} as never,
      chat: {} as never,
      settings: {} as never,
      remote: {} as never,
      maxUploadBytes: 1024,
    })
    const server = createServer((req: IncomingMessage, res: ServerResponse) => { void router.handle(req, res) })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    close = () => new Promise<void>(resolve => { server.close(() => resolve()) })
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  it('passes bucket:"read" only for the whitelisted GET paths', async () => {
    const base = await start()
    // 404/500 都是预期（路由体是 stub）—— 这条用例只钉「选桶」这一步。
    await fetch(`${base}/api/v1/roots/resolve?path=a.png`).catch(() => undefined)
    await fetch(`${base}/api/v1/roots/root-1/content?path=a.png`).catch(() => undefined)
    await fetch(`${base}/api/v1/roots/root-1/entries?path=.`).catch(() => undefined)
    await fetch(`${base}/api/v1/chat/sessions/s1/messages`).catch(() => undefined)
    expect(handled.map(options => options.bucket ?? null)).toEqual(['read', 'read', null, null])
    // `allowAdmin` 一列没变 —— 读桶只换配额，不碰身份判据。
    expect(handled.every(options => options.allowAdmin === true)).toBe(true)
  })
})

describe('429 响应带 Retry-After', () => {
  let close: (() => Promise<void>) | undefined
  let dataDir: string | undefined

  afterEach(async () => {
    await close?.()
    close = undefined
    if (dataDir !== undefined) await rm(dataDir, { recursive: true, force: true })
    dataDir = undefined
  })

  it('turns details.retryAfterMs into a Retry-After seconds header', async () => {
    // 配对兑换免令牌、10/10min 配额 —— 最容易在真 HTTP 层撞出 429 的一条。
    dataDir = await mkdtemp(join(tmpdir(), 'daw-retry-after-'))
    const auth = new AuthService({} as never)
    const router = new ApiRouter({
      database: { dataDir } as never,
      auth,
      files: {} as never,
      chat: {} as never,
      settings: {} as never,
      remote: {} as never,
      maxUploadBytes: 1024,
    })
    const server = createServer((req: IncomingMessage, res: ServerResponse) => { void router.handle(req, res) })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    close = () => new Promise<void>(resolve => { server.close(() => resolve()) })
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    let last: Response | undefined
    for (let index = 0; index < 11; index += 1) {
      last = await fetch(`${base}/api/v1/pairings/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'nope', deviceName: 'probe' }),
      })
    }
    expect(last?.status).toBe(429)
    const retryAfter = last?.headers.get('retry-after')
    expect(retryAfter).not.toBeNull()
    // 秒数、向上取整、落在窗口内（10 分钟内）。
    const seconds = Number(retryAfter)
    expect(Number.isInteger(seconds)).toBe(true)
    expect(seconds).toBeGreaterThan(0)
    expect(seconds).toBeLessThanOrEqual(600)
    // body 里的 `details.retryAfterMs` 保留（毫秒精度仍是权威，头只是方便）。
    await expect(last?.json()).resolves.toMatchObject({ error: { code: 'RATE_LIMITED' } })
  })
})
