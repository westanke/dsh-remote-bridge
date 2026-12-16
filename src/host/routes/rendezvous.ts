// 会合服务管理面：登录 Gitee、开关上报、立即发布、读取二维码载荷。
// 只在注入了 `rendezvous` 时可用；未注入返回 404（与 /manage/cloudflare 同一条约定）。
import { ApiError } from '../errors.ts'
import { readCandidateScopeField, readJson, sendJson, type RouteCtx } from './shared.ts'

const MAX_BODY = 8 * 1024

export async function manageRendezvous(ctx: RouteCtx): Promise<boolean> {
  const { method, pathname, req, res, options, requestId } = ctx
  const service = options.rendezvous
  if (service === undefined) return false
  if (!pathname.startsWith('/manage/rendezvous/')) return false

  if (pathname === '/manage/rendezvous/status') {
    if (method !== 'GET' && method !== 'HEAD') return false
    sendJson(res, 200, { ...service.status(), oauthRedirect: service.status().oauthRedirect || oauthRedirectUri(ctx) })
    return true
  }

  if (pathname === '/manage/rendezvous/oauth-app') {
    if (method !== 'POST') return false
    const body = asRecord(await readJson(req, MAX_BODY))
    const clientId = optionalText(body.clientId, 'client_id')
    const clientSecret = optionalText(body.clientSecret, 'client_secret')
    const redirectUri = optionalText(body.redirectUri, 'redirect_uri')
    if (clientId === null || clientSecret === null || redirectUri === null) {
      throw new ApiError(400, 'BODY_INVALID', 'client_id、client_secret、redirect_uri 都要填。')
    }
    try {
      const status = service.configureOAuthApp({ clientId, clientSecret, redirectUri })
      options.database.audit('admin', 'loopback-admin', 'rendezvous.oauth-app', undefined, undefined, { clientId }, requestId)
      sendJson(res, 200, status)
    } catch (error) {
      throw new ApiError(400, 'OAUTH_APP_INVALID', safe(error))
    }
    return true
  }

  if (pathname === '/manage/rendezvous/login') {
    if (method !== 'POST') return false
    const body = asRecord(await readJson(req, MAX_BODY))
    const username = optionalText(body.username, '账号')
    const password = optionalText(body.password, '密码')
    if (username === null || password === null) throw new ApiError(400, 'BODY_INVALID', '账号和密码都要填。')
    try {
      const status = await service.login(username, password)
      options.database.audit('admin', 'loopback-admin', 'rendezvous.login', undefined, undefined, { login: status.login }, requestId)
      sendJson(res, 200, status)
    } catch (error) {
      throw new ApiError(401, 'RENDEZVOUS_LOGIN_FAILED', safe(error))
    }
    return true
  }

  if (pathname === '/manage/rendezvous/token') {
    if (method !== 'POST') return false
    const body = asRecord(await readJson(req, MAX_BODY))
    const token = optionalText(body.token, '令牌')
    if (token === null) throw new ApiError(400, 'BODY_INVALID', '令牌不能为空。')
    try {
      const rawPlatform = typeof body.platform === 'string' ? body.platform : 'gitee'
      if (rawPlatform !== 'gitee' && rawPlatform !== 'github' && rawPlatform !== 'atomgit') {
        throw new ApiError(400, 'BODY_INVALID', '平台只能是 gitee / github / atomgit。')
      }
      const status = await service.loginWithToken(token, rawPlatform)
      options.database.audit('admin', 'loopback-admin', 'rendezvous.login', undefined, undefined, { login: status.login, mode: 'token', platform: rawPlatform }, requestId)
      sendJson(res, 200, status)
    } catch (error) {
      throw new ApiError(401, 'RENDEZVOUS_LOGIN_FAILED', safe(error))
    }
    return true
  }

  if (pathname === '/manage/rendezvous/oauth/start') {
    if (method !== 'GET') return false
    const repoName = (ctx.url.searchParams.get('repo') ?? '').trim()
    const privateRepo = ctx.url.searchParams.get('private') === '1'
    try {
      const { url } = service.beginOAuth(oauthRedirectUri(ctx), {
        ...(repoName === '' ? {} : { repoName }),
        privateRepo,
      })
      res.statusCode = 302
      res.setHeader('location', url)
      res.setHeader('cache-control', 'no-store')
      res.end()
    } catch (error) {
      throw new ApiError(503, 'RENDEZVOUS_LOGIN_FAILED', safe(error))
    }
    return true
  }

  if (pathname === '/manage/rendezvous/oauth/callback') {
    if (method !== 'GET') return false
    const code = (ctx.url.searchParams.get('code') ?? '').trim()
    const state = (ctx.url.searchParams.get('state') ?? '').trim()
    try {
      const status = await service.completeOAuth(code, state)
      options.database.audit('admin', 'loopback-admin', 'rendezvous.login', undefined, undefined, { login: status.login, mode: 'oauth' }, requestId)
      sendHtml(res, 200, 'Gitee 登录成功', `已登录为 ${escapeHtml(status.login)}，可以关闭这个窗口，回到 DSH 设置页继续。`)
    } catch (error) {
      sendHtml(res, 400, 'Gitee 登录失败', escapeHtml(safe(error)))
    }
    return true
  }

  if (pathname === '/manage/rendezvous/logout') {
    if (method !== 'POST') return false
    sendJson(res, 200, service.logout())
    return true
  }

  if (pathname === '/manage/rendezvous/enable') {
    if (method !== 'POST') return false
    const body = asRecord(await readJson(req, MAX_BODY))
    if (typeof body.enabled !== 'boolean') throw new ApiError(400, 'BODY_INVALID', 'enabled 必须是布尔值。')
    const scope = body.scope === undefined ? undefined : readCandidateScopeField(body.scope)
    try {
      sendJson(res, 200, await service.setEnabled(body.enabled, scope))
    } catch (error) {
      throw new ApiError(503, 'RENDEZVOUS_PUBLISH_FAILED', safe(error))
    }
    return true
  }

  if (pathname === '/manage/rendezvous/code') {
    if (method !== 'POST') return false
    sendJson(res, 200, service.regenerateCode())
    return true
  }

  if (pathname === '/manage/rendezvous/publish') {
    if (method !== 'POST') return false
    const body = asRecord(await readJson(req, MAX_BODY))
    const pairing = readPairing(body)
    try {
      const seq = await service.publish(pairing === null ? {} : { pairing })
      sendJson(res, 200, { ...service.status(), seq })
    } catch (error) {
      throw new ApiError(503, 'RENDEZVOUS_PUBLISH_FAILED', safe(error))
    }
    return true
  }

  return false
}

function readPairing(body: Record<string, unknown>): { code: string; expiresAt: string } | null {
  if (body.pairingCode === undefined) return null
  const code = String(body.pairingCode).trim().toLowerCase()
  if (!/^[0-9a-f]{10}$/.test(code)) throw new ApiError(400, 'BODY_INVALID', '配对码格式不对。')
  const expiresAt = optionalText(body.expiresAt, '过期时间')
  if (expiresAt === null) throw new ApiError(400, 'BODY_INVALID', '配对码必须带过期时间。')
  const at = Date.parse(expiresAt)
  if (Number.isNaN(at) || at <= Date.now()) throw new ApiError(400, 'BODY_INVALID', '配对码过期时间不在未来。')
  return { code, expiresAt }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'BODY_INVALID', '请求体必须是对象。')
  }
  return value as Record<string, unknown>
}

function optionalText(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || value.trim() === '') throw new ApiError(400, 'BODY_INVALID', `${label}不合法。`)
  return value.trim()
}

function safe(error: unknown): string {
  return error instanceof Error && error.message !== '' ? error.message : '会合服务操作失败'
}

/**
 * OAuth 回调地址：Gitee 只认登记过的 redirect_uri，所以固定成回环地址 + 当前端口，
 * 不接受请求里的任意 Host（前面已过 adminRefusal 的 Host 回环判据，这里再收一次口）。
 */
/**
 * Gitee 回调固定落在**桥自己的端口**上，不能跟着当前页面端口走：
 * 面板可能经 DSH 的 web 端口（每次重启都变）访问，而 Gitee 应用里登记的
 * 回调地址是固定的。桥端口默认 3090，重启 DSH 不变。
 */
function oauthRedirectUri(ctx: RouteCtx): string {
  const port = ctx.options.remote.status().port
  return `http://127.0.0.1:${port > 0 ? port : 3090}/manage/rendezvous/oauth/callback`
}

function escapeHtml(value: string): string {
  // 不用带引号的正则字面量：docs:check 的 maskNonCode 不认正则，会把引号当字符串起点。
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function sendHtml(res: RouteCtx['res'], status: number, title: string, body: string): void {
  res.statusCode = status
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:system-ui;padding:40px;max-width:520px;margin:auto"><h2>${title}</h2><p>${body}</p></body>`)
}
