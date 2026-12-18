import { describe, expect, it } from 'vitest'
import { buildConfigCode, buildQr, createBridgeIdentity, createRoomKey, deviceFile, hostManifestFile, open, parseConfigCode, parseQr, parseRoomKey, roomHash, seal, signSnapshot, stableDeviceId, verifySnapshot } from '../src/host/rendezvous/crypto.ts'
import { buildPayload, openFile, parsePayload, sealFile, type RendezvousFile } from '../src/host/rendezvous/payload.ts'
import { GiteeClient, GiteeError } from '../src/host/rendezvous/gitee.ts'
import { RendezvousService, RendezvousUnavailableError } from '../src/host/rendezvous/service.ts'
import type { WorkspaceDatabase } from '../src/host/database.ts'

describe('会合点信封加密', () => {
  describe('stableDeviceId（上报名称按机器名 + 端口固定）', () => {
    const UUID_V5 = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

    it('同机器同端口恒定，换端口或换机器才换名', () => {
      const id = stableDeviceId('wangke-PC', 3090)
      expect(stableDeviceId('wangke-PC', 3090)).toBe(id)
      expect(stableDeviceId('WANGKE-PC ', 3090)).toBe(id) // 大小写与空白归一化
      expect(stableDeviceId('wangke-PC', 3091)).not.toBe(id)
      expect(stableDeviceId('other-PC', 3090)).not.toBe(id)
    })

    it('形状与旧 randomUUID 外观一致，且直接决定清单文件名', () => {
      const id = stableDeviceId('wangke-PC', 3090)
      expect(id).toMatch(UUID_V5)
      // 同机同端口 → 同一份 devices/hosts 文件，重复上报只覆盖不新增。
      expect(deviceFile(id)).toBe(deviceFile(stableDeviceId('wangke-PC', 3090)))
      expect(hostManifestFile(id)).toBe(hostManifestFile(stableDeviceId('wangke-PC', 3090)))
      expect(deviceFile(stableDeviceId('wangke-PC', 3090))).not.toBe(deviceFile(stableDeviceId('wangke-PC', 3091)))
    })
  })

  it('房间密钥与房间哈希稳定', () => {
    const key = createRoomKey()
    expect(key).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(parseRoomKey(key)).toHaveLength(16)
    expect(roomHash(key)).toMatch(/^[0-9a-f]{16}$/)
    expect(roomHash(key)).toBe(roomHash(key))
    expect(roomHash(createRoomKey())).not.toBe(roomHash(key))
  })

  it('密文可解、改一个字节或换密钥就解不开', () => {
    const key = createRoomKey()
    const sealed = seal(key, '{"hello":"world"}', 'aad')
    expect(open(key, sealed, 'aad')).toBe('{"hello":"world"}')
    expect(() => open(key, sealed, 'other')).toThrow()
    expect(() => open(createRoomKey(), sealed, 'aad')).toThrow()
    const bytes = Buffer.from(sealed.ct, 'base64url')
    bytes.writeUInt8((bytes[0] ?? 0) ^ 0xff, 0)
    expect(() => open(key, { ...sealed, ct: bytes.toString('base64url') }, 'aad')).toThrow()
  })

  it('配置码带过期时间，过期就拒绝', () => {
    const key = createRoomKey()
    const identity = createBridgeIdentity()
    const now = 1_800_000_000_000
    const code = buildConfigCode({ repo: 'westanke/dsh-rendezvous', branch: 'master', path: 'rendezvous.json', key, login: 'westanke', pub: identity.publicKey, exp: now + 60_000 }, now)
    expect(code.startsWith('DSH1:')).toBe(true)
    expect(parseConfigCode(code, now)).toMatchObject({ login: 'westanke', path: 'rendezvous.json', key, pub: identity.publicKey })
    expect(() => parseConfigCode(code, now + 60_001)).toThrow('已过期')
    expect(() => parseConfigCode(code.replace('DSH1:', 'DSH2:'), now)).toThrow()
    expect(() => buildConfigCode({ repo: 'westanke/dsh-rendezvous', branch: 'master', path: 'rendezvous.json', key, login: 'westanke', pub: identity.publicKey, exp: now }, now)).toThrow()
  })

  it('地址快照签名：只有桥私钥能签，换内容/换桥都验不过', () => {
    const identity = createBridgeIdentity()
    const other = createBridgeIdentity()
    const key = createRoomKey()
    const file = sealFile(key, 3, buildPayload({
      deviceId: 'dev-1',
      deviceName: '电脑',
      addresses: ['https://a.trycloudflare.com'],
      bridge: '2.22.0',
      updatedAt: '2026-12-06T00:10:00.000Z',
    }))
    const sig = signSnapshot(identity.privateKey, 3, file.blob)
    expect(verifySnapshot(identity.publicKey, 3, file.blob, sig)).toBe(true)
    expect(verifySnapshot(other.publicKey, 3, file.blob, sig)).toBe(false)
    expect(verifySnapshot(identity.publicKey, 4, file.blob, sig)).toBe(false)
    expect(verifySnapshot(identity.publicKey, 3, { ...file.blob, ct: file.blob.ct }, sig.replace(/^./, (c) => c === 'A' ? 'B' : 'A'))).toBe(false)
  })

  it('二维码载荷能往返且拒绝坏数据', () => {
    const key = createRoomKey()
    const text = buildQr({ repo: 'westanke/dsh-rendezvous', branch: 'master', path: 'rooms/abc.json', key })
    expect(parseQr(text)).toMatchObject({ repo: 'westanke/dsh-rendezvous', key })
    expect(() => parseQr('{"v":1,"repo":"bad","branch":"master","path":"x","key":"' + key + '"}')).toThrow()
  })
})

describe('会合点载荷', () => {
  const payload = buildPayload({
    deviceId: 'dev-1',
    deviceName: '书房电脑',
    addresses: ['https://a.trycloudflare.com'],
    bridge: '2.22.0',
    updatedAt: '2026-12-06T00:10:00.000Z',
  })

  it('加密文件带序号，改序号解不开', () => {
    const key = createRoomKey()
    const file = sealFile(key, 7, payload)
    expect(openFile(key, file).deviceName).toBe('书房电脑')
    expect(() => openFile(key, { ...file, seq: 8 })).toThrow()
  })

  it('iroh 隧道信息随载荷往返：有则带上，无则缺省', () => {
    const key = createRoomKey()
    const withIroh = buildPayload({
      deviceId: 'dev-1',
      deviceName: '书房电脑',
      addresses: ['https://a.trycloudflare.com'],
      bridge: '2.22.0',
      updatedAt: '2026-12-10T00:10:00.000Z',
      iroh: { ticket: 'endpointabc', relayMode: 'ap' },
    })
    expect(openFile(key, sealFile(key, 3, withIroh)).iroh).toEqual({ ticket: 'endpointabc', relayMode: 'ap' })
    expect(JSON.parse(JSON.stringify(payload)).iroh).toBeUndefined()
  })

  it('endpoints 把 iroh 与 cloudflare 排进同一有序表：iroh 在 Cloudflare 之前', () => {
    const withBoth = buildPayload({
      deviceId: 'dev-1',
      deviceName: '书房电脑',
      addresses: [
        'https://a.trycloudflare.com',
        'http://[2409:8a74::2]:3090',
        'http://100.64.1.2:3090',
        'http://[fd00::1]:3090',
        'http://192.168.1.5:3090',
        'http://1.2.3.4:3090',
      ],
      bridge: '2.22.0',
      updatedAt: '2026-12-14T00:10:00.000Z',
      iroh: { ticket: 'endpointabc', relayMode: 'ap' },
    })
    expect(withBoth.addresses).toEqual([
      'http://192.168.1.5:3090',
      'http://[fd00::1]:3090',
      'http://100.64.1.2:3090',
      'http://1.2.3.4:3090',
      'http://[2409:8a74::2]:3090',
      'https://a.trycloudflare.com',
    ])
    expect(withBoth.endpoints?.map((endpoint) => endpoint.kind)).toEqual([
      'lan',
      'ipv6-internal',
      'virtual-net',
      'other',
      'ipv6-external',
      'iroh',
      'cloudflare',
    ])
    expect(withBoth.endpoints?.[5]).toEqual({
      kind: 'iroh',
      ticket: 'endpointabc',
      relayMode: 'ap',
    })
    const parsed = parsePayload(JSON.stringify(withBoth))
    expect(parsed.endpoints).toEqual(withBoth.endpoints)
  })

  it('DevBridge 单独成档排最后，iroh 插在它之前', () => {
    const withDb = buildPayload({
      deviceId: 'dev-1',
      deviceName: '书房电脑',
      addresses: [
        'https://y2taqzi4-4156.devbridge-s2.hwtunnel.com',
        'http://1.2.3.4:3090',
        'https://a.trycloudflare.com',
      ],
      bridge: '4.2.0',
      updatedAt: '2026-12-18T00:10:00.000Z',
      iroh: { ticket: 'endpointabc', relayMode: 'ap' },
    })
    expect(withDb.endpoints?.map((endpoint) => endpoint.kind)).toEqual([
      'other',
      'iroh',
      'cloudflare',
      'devbridge',
    ])
    // 两条隧道都开：Cloudflare 在 DevBridge 之前，iroh 仍插在第一条隧道前。
    expect(parsePayload(JSON.stringify(withDb)).endpoints).toEqual(withDb.endpoints)
  })

  it('老载荷（没有 endpoints）仍能解析，坏 endpoints 被拒', () => {
    const legacy = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>
    delete legacy.endpoints
    expect(parsePayload(JSON.stringify(legacy)).addresses).toEqual(['https://a.trycloudflare.com'])
    expect(() => parsePayload(JSON.stringify({ ...payload, endpoints: 'x' }))).toThrow()
    expect(() => parsePayload(JSON.stringify({ ...payload, endpoints: [{ kind: 'iroh', ticket: '' }] }))).toThrow()
    expect(() => parsePayload(JSON.stringify({ ...payload, endpoints: [{ kind: 'nope', url: 'http://a' }] }))).toThrow()
  })

  it('非法地址、空地址、坏配对码都被拒', () => {
    expect(() => parsePayload(JSON.stringify({ ...payload, addresses: [] }))).toThrow()
    expect(() => parsePayload(JSON.stringify({ ...payload, addresses: ['ftp://x'] }))).toThrow()
    expect(() => parsePayload(JSON.stringify({ ...payload, pairing: { code: 'XYZ', expiresAt: '2026-12-06T00:20:00.000Z' } }))).toThrow()
    const ok = parsePayload(JSON.stringify({ ...payload, pairing: { code: '0123456789', expiresAt: '2026-12-06T00:20:00.000Z' } }))
    expect(ok.pairing?.code).toBe('0123456789')
  })
})

interface StubResponse {
  status: number
  body: unknown
}

function stubFetch(responses: StubResponse[]): typeof fetch {
  return (async () => {
    const next = responses.shift()
    if (next === undefined) throw new Error('unexpected request')
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

describe('Gitee 客户端', () => {
  it('密码模式换令牌并读出用户名', async () => {
    const client = new GiteeClient({
      clientId: 'id',
      clientSecret: 'secret',
      fetchImpl: stubFetch([
        { status: 200, body: { access_token: 'at', refresh_token: 'rt', expires_in: 86400 } },
        { status: 200, body: { login: 'westanke' } },
      ]),
      now: () => 1_000_000,
    })
    const tokens = await client.passwordLogin('me@example.com', 'pw')
    expect(tokens).toMatchObject({ accessToken: 'at', refreshToken: 'rt', login: 'westanke', expiresAt: 1_000_000 + 86_400_000 })
  })

  it('401 归一成 AUTH_FAILED，且不回显原始 body', async () => {
    const client = new GiteeClient({
      clientId: 'id',
      clientSecret: 'secret',
      fetchImpl: stubFetch([{ status: 401, body: { error: 'secret detail' } }]),
    })
    await expect(client.passwordLogin('me@example.com', 'pw')).rejects.toMatchObject({ code: 'AUTH_FAILED' })
    try {
      await client.passwordLogin('me@example.com', 'pw')
    } catch (error) {
      expect(String(error)).not.toContain('secret detail')
    }
  })

  it('仓库不存在时创建，存在时直接返回默认分支', async () => {
    const create = new GiteeClient({
      fetchImpl: stubFetch([
        { status: 404, body: {} },
        { status: 201, body: { default_branch: 'master' } },
        { status: 200, body: {} },
      ]),
    })
    const tokens = { accessToken: 'at', refreshToken: 'rt', expiresAt: 0, login: 'westanke' }
    expect(await create.ensureRepo(tokens, 'dsh-rendezvous')).toEqual({ owner: 'westanke', name: 'dsh-rendezvous', branch: 'master' })

    const existing = new GiteeClient({
      fetchImpl: stubFetch([{ status: 200, body: { default_branch: 'main', private: false } }]),
    })
    expect(await existing.ensureRepo(tokens, 'dsh-rendezvous')).toEqual({ owner: 'westanke', name: 'dsh-rendezvous', branch: 'main' })

    const toPublic = new GiteeClient({
      fetchImpl: stubFetch([
        { status: 200, body: { default_branch: 'main', private: true } },
        { status: 200, body: {} },
      ]),
    })
    expect(await toPublic.ensureRepo(tokens, 'dsh-rendezvous')).toEqual({ owner: 'westanke', name: 'dsh-rendezvous', branch: 'main' })
  })

  it('写文件：新文件 POST 建、已有文件带 sha PUT 更新', async () => {
    const tokens = { accessToken: 'at', refreshToken: '', expiresAt: 0, login: 'westanke' }
    const repo = { owner: 'westanke', name: 'r', branch: 'master' }
    const calls: { method: string; url: string }[] = []
    const notFound = async (url: string, init?: RequestInit): Promise<Response> => {
      calls.push({ method: init?.method ?? 'GET', url })
      return new Response('null', { status: 404 })
    }
    const ok = (body: unknown) => async (url: string, init?: RequestInit): Promise<Response> => {
      calls.push({ method: init?.method ?? 'GET', url })
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    }

    const createClient = new GiteeClient({
      fetchImpl: (async (url: string, init?: RequestInit) =>
        (init?.method ?? 'GET') === 'GET' ? notFound(url, init) : ok({})(url, init)) as typeof fetch,
    })
    await expect(createClient.writeFile(tokens, repo, 'rooms/a.json', '{}', 'm')).resolves.toEqual({ sha: '' })
    expect(calls.at(-1)?.method).toBe('POST')

    const updateClient = new GiteeClient({
      fetchImpl: (async (url: string, init?: RequestInit) =>
        (init?.method ?? 'GET') === 'GET' ? ok({ sha: 'old-sha' })(url, init) : ok({})(url, init)) as typeof fetch,
    })
    await expect(updateClient.writeFile(tokens, repo, 'rooms/a.json', '{}', 'm')).resolves.toEqual({ sha: 'old-sha' })
    expect(calls.at(-1)?.method).toBe('PUT')
  })

  it('没有 OAuth 应用时明确报配置缺失', async () => {
    const client = new GiteeClient()
    await expect(client.passwordLogin('a', 'b')).rejects.toBeInstanceOf(GiteeError)
    await expect(client.passwordLogin('a', 'b')).rejects.toMatchObject({ code: 'OAUTH_NOT_CONFIGURED' })
  })

  it('浏览器授权：authorizeUrl 带 state，exchangeCode 走 authorization_code', async () => {
    const calls: { url: string; body: string }[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? '') })
      if (String(url).includes('/user')) {
        return new Response(JSON.stringify({ login: 'westanke' }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const client = new GiteeClient({ clientId: 'id', clientSecret: 'secret', fetchImpl })
    const url = client.authorizeUrl('http://127.0.0.1:3090/manage/rendezvous/oauth/callback', 'state-1')
    expect(url).toContain('response_type=code')
    expect(url).toContain('state=state-1')
    expect(url).toContain('scope=projects+user_info')
    const tokens = await client.exchangeCode('code-1', 'http://127.0.0.1:3090/manage/rendezvous/oauth/callback')
    expect(tokens).toMatchObject({ accessToken: 'at', login: 'westanke' })
    expect(calls[0]?.body).toContain('grant_type=authorization_code')
    expect(calls[0]?.body).toContain('code=code-1')
  })
})

function memoryDatabase(): WorkspaceDatabase {
  const store = new Map<string, string>()
  return {
    getSetting: (key: string) => store.get(key),
    setSetting: (key: string, value: string) => { store.set(key, value) },
  } as unknown as WorkspaceDatabase
}

function fakeClient(): GiteeClient {
  return {
    hasOauthApp: () => true,
    passwordLogin: async () => ({ accessToken: 'at', refreshToken: 'rt', expiresAt: Date.now() + 86_400_000, login: 'westanke' }),
    tokenLogin: async (token: string) => ({ accessToken: token, refreshToken: '', expiresAt: 0, login: 'westanke' }),
    authorizeUrl: (redirectUri: string, state: string) => `https://gitee.com/oauth/authorize?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`,
    exchangeCode: async (code: string) => ({ accessToken: `oauth-${code}`, refreshToken: 'rt', expiresAt: 0, login: 'westanke' }),
    ensureRepo: async () => ({ owner: 'westanke', name: 'dsh-rendezvous', branch: 'master' }),
    refresh: async () => { throw new Error('should not refresh') },
    writeFile: async () => ({ sha: '' }),
    rawUrl: (repo: { owner: string; name: string; branch: string }, path: string) => `https://gitee.com/${repo.owner}/${repo.name}/raw/${repo.branch}/${path}`,
  } as unknown as GiteeClient
}

describe('会合服务', () => {
  it('浏览器授权：state 一次性，回调后完成登录', async () => {
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '书房电脑',
      resolveAddresses: () => ['http://192.168.1.2:3090'],
      client: fakeClient(),
    })
    const started = service.beginOAuth('http://127.0.0.1:3090/manage/rendezvous/oauth/callback', { privateRepo: false })
    expect(started.url).toContain(started.state)
    const status = await service.completeOAuth('code-9', started.state)
    expect(status.login).toBe('westanke')
    await expect(service.completeOAuth('code-9', started.state)).rejects.toMatchObject({ code: 'OAUTH_STATE_INVALID' })
  })

  it('没有 OAuth 应用时 beginOAuth 直接拒绝', () => {
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '书房电脑',
      resolveAddresses: () => ['http://192.168.1.2:3090'],
    })
    expect(() => service.beginOAuth('http://127.0.0.1:3090/manage/rendezvous/oauth/callback')).toThrow(RendezvousUnavailableError)
  })

  it('发布固定取 all 范围：即使桥设了 lan/tun，会合点也四类地址都给', async () => {
    const scopes: string[] = []
    const client = fakeClient()
    const files: Array<{ path: string; content: string }> = []
    ;(client as unknown as { writeFile: unknown }).writeFile = async (_t: unknown, _r: unknown, path: string, content: string) => {
      files.push({ path, content })
      return { sha: '' }
    }
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: (scope) => {
        scopes.push(scope)
        return ['https://a.trycloudflare.com', 'http://192.168.1.5:3090', 'http://100.64.1.2:3090', 'http://[2409:8a74::2]:3090']
      },
      client,
    })
    const logged = await service.login('me@example.com', 'pw')
    await service.setEnabled(true, 'lan')
    await service.publish()
    expect(scopes.at(-1)).toBe('all')
    const sealed = files.map((f) => JSON.parse(f.content) as { seq: number; blob: { v: 1; alg: 'A256GCM'; iv: string; ct: string } })
      .find((file) => file.blob !== undefined)
    if (sealed === undefined) throw new Error('sealed file missing')
    const opened = openFile(logged.roomKey as string, { v: 1, seq: sealed.seq, blob: sealed.blob })
    expect(opened.addresses).toHaveLength(4)
  })

  it('iroh 跑起来时隧道信息一起上报：密文载荷与 state.json 都有', async () => {
    const files: Array<{ path: string; content: string }> = []
    const client = fakeClient()
    ;(client as unknown as { writeFile: unknown }).writeFile = async (_t: unknown, _r: unknown, path: string, content: string) => {
      files.push({ path, content })
      return { sha: '' }
    }
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '书房电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com', 'http://192.168.1.5:3090'],
      readIroh: () => ({ ticket: 'endpointiroh', relayMode: 'ap' }),
      client,
    })
    const logged = await service.login('me@example.com', 'pw', { privateRepo: true })
    await service.publish()
    const sealed = files
      .map((f) => JSON.parse(f.content) as { seq?: number; blob?: { v: 1; alg: 'A256GCM'; iv: string; ct: string } })
      .find((file) => file.blob !== undefined)
    if (sealed?.blob === undefined || sealed.seq === undefined) throw new Error('sealed file missing')
    const opened = openFile(logged.roomKey as string, { v: 1, seq: sealed.seq, blob: sealed.blob })
    expect(opened.iroh).toEqual({ ticket: 'endpointiroh', relayMode: 'ap' })
    const state = JSON.parse(files.find((f) => f.path === 'state.json')?.content ?? '{}') as {
      iroh?: { ticket: string; relayMode: string }
    }
    expect(state.iroh).toEqual({ ticket: 'endpointiroh', relayMode: 'ap' })
  })

  it('两个隧道都开时：地址按会合口径排序，iroh 与 cloudflare 都上报且顺序固定', async () => {
    const files: Array<{ path: string; content: string }> = []
    const client = fakeClient()
    ;(client as unknown as { writeFile: unknown }).writeFile = async (_t: unknown, _r: unknown, path: string, content: string) => {
      files.push({ path, content })
      return { sha: '' }
    }
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '书房电脑',
      resolveAddresses: () => [
        'https://a.trycloudflare.com',
        'http://[2409:8a74::2]:3090',
        'http://192.168.1.5:3090',
        'http://100.64.1.2:3090',
        'http://[fd00::1]:3090',
      ],
      readIroh: () => ({ ticket: 'endpointiroh', relayMode: 'ap' }),
      client,
    })
    const logged = await service.login('me@example.com', 'pw', { privateRepo: true })
    await service.publish()
    const sealed = files
      .map((f) => JSON.parse(f.content) as { seq?: number; blob?: { v: 1; alg: 'A256GCM'; iv: string; ct: string } })
      .find((file) => file.blob !== undefined)
    if (sealed?.blob === undefined || sealed.seq === undefined) throw new Error('sealed file missing')
    const opened = openFile(logged.roomKey as string, { v: 1, seq: sealed.seq, blob: sealed.blob })
    expect(opened.addresses.at(-1)).toBe('https://a.trycloudflare.com')
    expect(opened.endpoints?.map((endpoint) => endpoint.kind)).toEqual([
      'lan',
      'ipv6-internal',
      'virtual-net',
      'ipv6-external',
      'iroh',
      'cloudflare',
    ])
    const state = JSON.parse(files.find((f) => f.path === 'state.json')?.content ?? '{}') as {
      endpoints?: Array<{ kind: string }>
      addresses?: string[]
      iroh?: unknown
    }
    expect(state.endpoints?.map((endpoint) => endpoint.kind)).toEqual([
      'lan',
      'ipv6-internal',
      'virtual-net',
      'ipv6-external',
      'iroh',
      'cloudflare',
    ])
    expect(state.addresses?.at(-1)).toBe('https://a.trycloudflare.com')
    expect(state.iroh).toEqual({ ticket: 'endpointiroh', relayMode: 'ap' })
  })

  it('iroh 没开（readIroh 返回 null）时载荷里没有 iroh 字段', async () => {
    const files: Array<{ path: string; content: string }> = []
    const client = fakeClient()
    ;(client as unknown as { writeFile: unknown }).writeFile = async (_t: unknown, _r: unknown, path: string, content: string) => {
      files.push({ path, content })
      return { sha: '' }
    }
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '书房电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com'],
      readIroh: () => null,
      client,
    })
    const logged = await service.login('me@example.com', 'pw', { privateRepo: true })
    await service.publish()
    const sealed = files
      .map((f) => JSON.parse(f.content) as { seq?: number; blob?: { v: 1; alg: 'A256GCM'; iv: string; ct: string } })
      .find((file) => file.blob !== undefined)
    if (sealed?.blob === undefined || sealed.seq === undefined) throw new Error('sealed file missing')
    const opened = openFile(logged.roomKey as string, { v: 1, seq: sealed.seq, blob: sealed.blob })
    expect(opened.iroh).toBeUndefined()
    expect(JSON.parse(files.find((f) => f.path === 'state.json')?.content ?? '{}')).not.toHaveProperty('iroh')
  })

  it('私有仓库额外写明文 state.json：同账号客户端不用密钥就能拿地址', async () => {
    const files: Array<{ path: string; content: string }> = []
    const client = fakeClient()
    ;(client as unknown as { writeFile: unknown }).writeFile = async (_t: unknown, _r: unknown, path: string, content: string) => {
      files.push({ path, content })
      return { sha: '' }
    }
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '书房电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com', 'http://192.168.1.5:3090'],
      client,
    })
    await service.login('me@example.com', 'pw', { privateRepo: true })
    await service.publish()
    expect(files.map((f) => f.path)).toContain('state.json')
    // 多服务端：每台桥另写一份 hosts/<hash>.json，state.json 只是「最近一台」。
    const manifestPath = hostManifestFile('dev-1')
    expect(manifestPath).toMatch(/^hosts\/[0-9a-f]{12}\.json$/)
    expect(files.map((f) => f.path)).toContain(manifestPath)
    expect(files.find((f) => f.path === manifestPath)?.content).toBe(
      files.find((f) => f.path === 'state.json')?.content,
    )
    const state = JSON.parse(files.find((f) => f.path === 'state.json')?.content ?? '{}') as {
      addresses: string[]
      deviceName: string
    }
    expect(state.addresses).toEqual(['http://192.168.1.5:3090', 'https://a.trycloudflare.com'])
    expect(state.deviceName).toBe('书房电脑')
    expect(typeof (state as unknown as { autoPairKey?: string }).autoPairKey).toBe('string')
    expect(service.verifyAutoPairKey((state as unknown as { autoPairKey: string }).autoPairKey)).toBe(true)
    expect(service.verifyAutoPairKey('wrong-key')).toBe(false)
  })

  it('仓库始终私有：不传 privateRepo 也会写 state.json', async () => {
    const paths: string[] = []
    const client = fakeClient()
    ;(client as unknown as { writeFile: unknown }).writeFile = async (_t: unknown, _r: unknown, path: string) => {
      paths.push(path)
      return { sha: '' }
    }
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com'],
      client,
    })
    await service.login('me@example.com', 'pw')
    await service.publish()
    expect(paths).toContain('state.json')
    expect(paths).toContain(hostManifestFile('dev-1'))
    expect(service.status().privateRepo).toBe(true)
    expect(service.status().repo?.name).toBe('dsh-rendezvous')
  })

  it('发布期间地址变化不丢：当前轮结束后补发一次', async () => {
    const addresses = ['http://192.168.1.2:3090']
    let gate: Promise<void> | null = null
    const contents: string[] = []
    const client = fakeClient() as unknown as Record<string, unknown>
    client.writeFile = async (_t: unknown, _r: unknown, _p: unknown, content: string) => {
      contents.push(content)
      if (gate !== null) await gate
      return { sha: '' }
    }
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => addresses,
      client: client as unknown as GiteeClient,
    })
    await service.login('me@example.com', 'pw')
    const roomKey = service.status().roomKey
    if (roomKey === null) throw new Error('room key missing')
    let release!: () => void
    gate = new Promise<void>(resolve => { release = resolve })
    contents.length = 0
    addresses.push('https://new.trycloudflare.com')
    const first = service.publish()
    void service.publish()
    release()
    gate = null
    await first
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(contents.filter((text) => text.includes('"blob"')).length).toBe(2)
    const addressesOf = (content: string): string => {
      const file = JSON.parse(content) as RendezvousFile
      return openFile(roomKey, file).addresses.join(',')
    }
    const sealed = contents.filter((text) => text.includes('"blob"'))
    expect(addressesOf(sealed[1]!)).toContain('https://new.trycloudflare.com')
  })

  it('OAuth 应用三件套可保存，授权链接用登记的 redirect_uri', () => {
    const database = memoryDatabase()
    const service = new RendezvousService({
      database,
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com'],
      client: fakeClient(),
    })
    const saved = service.configureOAuthApp({
      clientId: 'cid',
      clientSecret: 'secret',
      redirectUri: 'http://bridge.example:3090/manage/rendezvous/oauth/callback',
    })
    expect(saved.oauthClientId).toBe('cid')
    expect(saved.oauthRedirect).toBe('http://bridge.example:3090/manage/rendezvous/oauth/callback')
    expect(saved.oauthLogin).toBe(true)
    const started = service.beginOAuth('http://127.0.0.1:9999/wrong')
    expect(started.url).toContain(encodeURIComponent('http://bridge.example:3090/manage/rendezvous/oauth/callback'))
    expect(() => service.configureOAuthApp({ clientId: 'x', clientSecret: 'y', redirectUri: 'not-a-url' })).toThrow(RendezvousUnavailableError)
  })

  it('登录即默认拉起隧道（起不来只记 lastError，不阻塞登录）', async () => {
    const calls: string[] = []
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com'],
      ensureRemoteAccess: async () => { calls.push('remote') },
      ensureTunnel: async () => { calls.push('tunnel') },
      ensureIroh: async () => { calls.push('iroh') },
      client: fakeClient(),
    })
    const status = await service.login('me@example.com', 'pw')
    expect(calls).toEqual(['remote', 'tunnel', 'iroh'])
    expect(status.enabled).toBe(true)
  })

  it('登录跨隧道 await 期间并发发布不会抹掉 login（issue IL3IJ0）', async () => {
    // issue IL3IJ0：completeLogin 跨越耗时隧道 await 时，若 login 拖到最后才
    // 整对象落盘，几十秒窗口内的并发发布会用过期快照把它抹回空。
    const database = memoryDatabase()
    let enterTunnel!: () => void
    const tunnelGate = new Promise<void>(resolve => { enterTunnel = resolve })
    let tunnelEntered!: () => void
    const tunnelSeen = new Promise<void>(resolve => { tunnelEntered = resolve })
    const service = new RendezvousService({
      database,
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com'],
      ensureTunnel: async () => {
        tunnelEntered()
        await tunnelGate
      },
      client: fakeClient(),
    })

    const logging = service.login('me@example.com', 'pw')
    await tunnelSeen // 登录卡在隧道 await
    // 身份字段必须在耗时 await 之前就已落盘——这是不被并发发布抹掉的前提。
    expect(JSON.parse(database.getSetting('rendezvous.config') ?? '{}').login).toBe('westanke')
    enterTunnel()
    await logging
  })

  it('并发发布只用过期快照写自己负责的字段，不抹掉别人的 login（issue IL3IJ0）', async () => {
    const database = memoryDatabase()
    let releaseWrite!: () => void
    const writeGate = new Promise<void>(resolve => { releaseWrite = resolve })
    let writeStarted!: () => void
    const writeSeen = new Promise<void>(resolve => { writeStarted = resolve })
    let blockWrites = false // 登录后才开始阻塞，避免把 login() 末尾自身的 publish 卡住
    const client = fakeClient() as unknown as Record<string, unknown>
    client.writeFile = async () => {
      if (blockWrites) {
        writeStarted()
        await writeGate
      }
      return { sha: '' }
    }
    const service = new RendezvousService({
      database,
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com'],
      client: client as unknown as GiteeClient,
    })
    await service.login('me@example.com', 'pw')

    blockWrites = true
    // 发布持有旧快照并卡在 writeFile 网络 await
    const publishing = service.publish()
    await writeSeen
    // 此刻另一个写者更新了 login（模拟并发登录/令牌刷新）
    const latest = JSON.parse(database.getSetting('rendezvous.config') ?? '{}') as Record<string, unknown>
    latest.login = 'other-login'
    database.setSetting('rendezvous.config', JSON.stringify(latest))

    releaseWrite()
    await publishing
    // 旧实现会用过期快照整对象覆盖，把 login 抹回 'westanke'；字段级合并不动它。
    expect(JSON.parse(database.getSetting('rendezvous.config') ?? '{}').login).toBe('other-login')
  })

  it('未登录时发布给明确的 NOT_LOGGED_IN，而不是空地址', async () => {
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com'],
      client: fakeClient(),
    })
    await expect(service.publish()).rejects.toBeInstanceOf(RendezvousUnavailableError)
    await expect(service.publish()).rejects.toMatchObject({ code: 'NOT_LOGGED_IN' })
  })

  it('登录后发布密文文件并可读回，序号单调递增', async () => {
    const written: string[] = []
    const client = fakeClient()
    ;(client as unknown as { writeFile: unknown }).writeFile = async (_t: unknown, _r: unknown, _p: string, content: string) => {
      written.push(content)
      return { sha: '' }
    }
    const database = memoryDatabase()
    const service = new RendezvousService({
      database,
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com', 'http://192.168.1.5:3090'],
      client,
    })
    const loggedIn = await service.login('me@example.com', 'pw')
    expect(loggedIn.login).toBe('westanke')
    expect(loggedIn.roomKey).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(loggedIn.code).toMatch(/^DSH1:/)
    expect(loggedIn.codeExpiresAt).toBeGreaterThan(Date.now())
    expect(parseConfigCode(loggedIn.code as string, Date.now())).toMatchObject({ login: 'westanke' })
    expect(parseConfigCode(loggedIn.code as string, Date.now()).path).toMatch(/^devices\/[0-9a-f]{12}\.json$/)

    // 登录即自动发布一次（seq 1），这里再发一次应为 seq 2。
    const seq = await service.publish()
    expect(seq).toBe(2)
    const key = service.status().roomKey as string
    const file = written.map((text) => JSON.parse(text) as { seq: number; blob?: unknown })
      .filter((entry) => entry.blob !== undefined).at(-1)
    if (file === undefined) throw new Error('sealed file missing')
    expect(openFile(key, file as never).addresses).toEqual(['http://192.168.1.5:3090', 'https://a.trycloudflare.com'])
    expect(await service.publish()).toBe(3)
    expect(service.status().lastError).toBeNull()
    expect(database.getSetting('rendezvous.tokens')).toContain('at')
    expect(database.getSetting('rendezvous.tokens')).not.toContain('pw')
  })

  it('私人令牌登录不需要 OAuth 应用', async () => {
    const database = memoryDatabase()
    const service = new RendezvousService({
      database,
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com'],
      client: fakeClient(),
    })
    const status = await service.loginWithToken('pat-value', 'gitee')
    expect(status.login).toBe('westanke')
    expect(database.getSetting('rendezvous.tokens')).toContain('pat-value')
  })

  it('没有可达地址时拒绝发布', async () => {
    const database = memoryDatabase()
    const service = new RendezvousService({
      database,
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => [],
      client: fakeClient(),
    })
    await service.login('me@example.com', 'pw')
    await expect(service.publish()).rejects.toMatchObject({ code: 'NO_ADDRESS' })
    expect(service.status().lastError).toContain('没有可达地址')
  })

  it('并发发布带进来的 pairing 不丢：补发载荷里有配对码', async () => {
    const addresses = ['https://a.trycloudflare.com']
    let gate: Promise<void> | null = null
    const sealedWrites: string[] = []
    const client = fakeClient() as unknown as Record<string, unknown>
    client.writeFile = async (_t: unknown, _r: unknown, _path: string, content: string) => {
      // 只看密文主文件（含 blob）；辅助的 state.json 是明文。
      if (content.includes('"blob"')) sealedWrites.push(content)
      // 卡在密文主文件的写入上，确保第二轮 publish 进来时第一轮仍在 inFlight。
      if (gate !== null && content.includes('"blob"')) await gate
      return { sha: '' }
    }
    const service = new RendezvousService({
      database: memoryDatabase(),
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => addresses,
      client: client as unknown as GiteeClient,
    })
    await service.login('me@example.com', 'pw')
    const key = service.status().roomKey as string

    // 第一轮发布卡在 writeFile 的 await 上；此时并发带 pairing 的发布进来。
    let release!: () => void
    gate = new Promise<void>(resolve => { release = resolve })
    sealedWrites.length = 0
    const pairing = { code: '0123456789', expiresAt: '2026-12-17T12:00:00.000Z' }
    const first = service.publish()
    const withPairing = service.publish({ pairing })
    release()
    gate = null
    await Promise.all([first, withPairing])
    await new Promise(resolve => setTimeout(resolve, 50))

    // 补发那一轮的密文载荷必须带上配对码（旧实现只补发无参 publish，pairing 丢失）。
    const pairings = sealedWrites
      .map((text) => openFile(key, JSON.parse(text) as never).pairing)
      .filter((p) => p !== undefined)
    expect(pairings.length).toBeGreaterThan(0)
    expect(pairings.at(-1)?.code).toBe('0123456789')
  })

  it('主文件写成功后辅助文件失败：seq 不回退，下次发布递增让新地址到达', async () => {
    const sealedWrites: string[] = []
    let failAux = false
    const client = fakeClient() as unknown as Record<string, unknown>
    client.writeFile = async (_t: unknown, _r: unknown, path: string, content: string) => {
      if (content.includes('"blob"')) sealedWrites.push(content)
      // 主文件（rendezvous.json）永远成功；私有仓库的辅助明文文件在窗口内失败。
      if (failAux && !content.includes('"blob"')) throw new Error('429 rate limited')
      return { sha: '' }
    }
    const database = memoryDatabase()
    const service = new RendezvousService({
      database,
      deviceId: 'dev-1',
      deviceName: '电脑',
      resolveAddresses: () => ['https://a.trycloudflare.com'],
      client: client as unknown as GiteeClient,
    })
    await service.login('me@example.com', 'pw') // 自动发布 seq 1
    const key = service.status().roomKey as string

    // 第二轮：主文件写成功（seq 2 已落库），辅助 state.json 失败 → publish 抛错。
    failAux = true
    await expect(service.publish()).rejects.toThrow('429 rate limited')
    // 关键：尽管抛错，库里 seq 已经推进到 2。
    const seqAfterFail = JSON.parse(database.getSetting('rendezvous.config') ?? '{}') as { seq?: number }
    expect(seqAfterFail.seq).toBe(2)

    // 第三轮：辅助恢复，seq 必须是 3（不是重试 2）—— App 见过 seq 2 的主文件，
    // 若重发 seq 2 会被当重放丢弃，期间的配对码/地址变化永远到不了。
    failAux = false
    sealedWrites.length = 0
    expect(await service.publish()).toBe(3)
    const last = JSON.parse(sealedWrites.at(-1) as string) as { seq: number }
    expect(last.seq).toBe(3)
    expect(openFile(key, last as never).addresses).toEqual(['https://a.trycloudflare.com'])
  })
})
