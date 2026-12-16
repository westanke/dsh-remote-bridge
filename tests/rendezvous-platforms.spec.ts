import { describe, expect, it } from 'vitest'
import { AtomGitClient } from '../src/host/rendezvous/atomgit.ts'
import { GiteeError, type GiteeTokens } from '../src/host/rendezvous/gitee.ts'
import { GitHubClient } from '../src/host/rendezvous/github.ts'
import { buildConfigCode, parseConfigCode, parseRendezvousPlatform } from '../src/host/rendezvous/crypto.ts'
import { createBridgeIdentity } from '../src/host/rendezvous/crypto.ts'

const NOW = 1_800_000_000_000

/** 极简 fetch 替身：按 method+url 返回状态与 JSON。 */
function fakeFetch(routes: Array<{ match: (url: string, method: string) => boolean; status: number; json: unknown }>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const route = routes.find(r => r.match(url, method))
    if (route === undefined) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })
    return new Response(JSON.stringify(route.json), { status: route.status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

const TOKENS: GiteeTokens = { accessToken: 'pat', refreshToken: '', expiresAt: 0, login: 'westanke' }
const REPO = { owner: 'westanke', name: 'dsh-rendezvous', branch: 'main' }

describe('平台解析与配置码兼容', () => {
  it('parseRendezvousPlatform 回落 gitee', () => {
    expect(parseRendezvousPlatform('github')).toBe('github')
    expect(parseRendezvousPlatform('atomgit')).toBe('atomgit')
    expect(parseRendezvousPlatform('gitee')).toBe('gitee')
    expect(parseRendezvousPlatform(undefined)).toBe('gitee')
    expect(parseRendezvousPlatform('gitlab')).toBe('gitee')
  })

  it('配置码 platform 往返；旧码无 p 字段按 gitee 解析', () => {
    const pub = createBridgeIdentity().publicKey
    const base = { repo: 'westanke/dsh-rendezvous', branch: 'master', path: 'devices/abc.json', key: 'A'.repeat(22), login: 'westanke', pub, exp: NOW + 60_000 }
    for (const p of ['gitee', 'github', 'atomgit'] as const) {
      const code = buildConfigCode({ ...base, p }, NOW)
      expect(parseConfigCode(code, NOW).p).toBe(p)
    }
    const legacy = buildConfigCode(base, NOW)
    expect(legacy).not.toContain('"p"')
    expect(parseConfigCode(legacy, NOW).p).toBe('gitee')
  })
})

describe('GitHubClient（PAT 模式）', () => {
  it('tokenLogin 用 Bearer 取登录名', async () => {
    let auth = ''
    const client = new GitHubClient({
      fetchImpl: fakeFetch([{ match: (url, m) => url.endsWith('/user') && m === 'GET', status: 200, json: { login: 'westanke' } }]) as typeof fetch,
    })
    // 用注入 fetch 记录 authorization 头
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      auth = String(init?.headers !== undefined ? (init.headers as Record<string, string>).authorization : '')
      return new Response(JSON.stringify({ login: 'westanke' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const withHeader = new GitHubClient({ fetchImpl })
    expect(await withHeader.tokenLogin('  ghp_x  ')).toMatchObject({ accessToken: 'ghp_x', login: 'westanke', expiresAt: 0 })
    expect(auth).toBe('Bearer ghp_x')
    void client
  })

  it('writeFile 新建走 PUT 无 sha、更新带 sha', async () => {
    const calls: Array<{ method: string; body: string }> = []
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (method === 'GET') return new Response(JSON.stringify({ sha: 'old-sha' }), { status: 200, headers: { 'content-type': 'application/json' } })
      calls.push({ method, body: String(init?.body ?? '') })
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const client = new GitHubClient({ fetchImpl })
    await client.writeFile(TOKENS, REPO, 'devices/a.json', 'hello', 'msg')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.method).toBe('PUT')
    const body = JSON.parse(calls[0]!.body) as Record<string, string>
    expect(body.sha).toBe('old-sha')
    expect(body.content).toBe(Buffer.from('hello', 'utf8').toString('base64'))
  })

  it('ensureRepo 404 时建私有仓，default_branch 缺省 main', async () => {
    const fetchImpl = fakeFetch([
      { match: (url, m) => m === 'GET' && /\/repos\/westanke\/dsh-rendezvous$/.test(url), status: 404, json: {} },
      { match: (url, m) => m === 'POST' && url.endsWith('/user/repos'), status: 201, json: {} },
    ])
    const client = new GitHubClient({ fetchImpl })
    expect(await client.ensureRepo(TOKENS, 'dsh-rendezvous', true)).toEqual({ owner: 'westanke', name: 'dsh-rendezvous', branch: 'main' })
  })

  it('rawUrl 指向 github.com blob', () => {
    expect(new GitHubClient().rawUrl(REPO, 'state.json')).toContain('github.com/westanke/dsh-rendezvous/blob/main/')
  })
})

describe('AtomGitClient（PAT 模式）', () => {
  it('tokenLogin 用 Bearer 取登录名', async () => {
    let auth = ''
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      auth = String(init?.headers !== undefined ? (init.headers as Record<string, string>).authorization : '')
      return new Response(JSON.stringify({ login: 'westanke163' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const client = new AtomGitClient({ fetchImpl })
    expect(await client.tokenLogin('token-x')).toMatchObject({ accessToken: 'token-x', login: 'westanke163' })
    expect(auth).toBe('Bearer token-x')
  })

  it('writeFile 新建 POST、更新 PUT 带 sha', async () => {
    const calls: Array<{ method: string; body: string }> = []
    let hasFile = false
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (method === 'GET') {
        return hasFile
          ? new Response(JSON.stringify({ sha: 'sha-1' }), { status: 200, headers: { 'content-type': 'application/json' } })
          : new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })
      }
      calls.push({ method, body: String(init?.body ?? '') })
      hasFile = true
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const client = new AtomGitClient({ fetchImpl })
    await client.writeFile(TOKENS, REPO, 'state.json', 'a', 'm')
    await client.writeFile(TOKENS, REPO, 'state.json', 'b', 'm')
    expect(calls.map(c => c.method)).toEqual(['POST', 'PUT'])
    expect(JSON.parse(calls[1]!.body).sha).toBe('sha-1')
  })

  it('401 抛 AUTH_FAILED，令牌不进错误文案', async () => {
    const fetchImpl = fakeFetch([{ match: () => true, status: 401, json: { message: 'bad token secret' } }])
    const client = new AtomGitClient({ fetchImpl })
    await expect(client.tokenLogin('super-secret-token')).rejects.toMatchObject({ code: 'AUTH_FAILED' })
    try {
      await client.tokenLogin('super-secret-token')
    } catch (error) {
      expect(error instanceof GiteeError ? error.message : '').not.toContain('super-secret-token')
    }
  })
})
