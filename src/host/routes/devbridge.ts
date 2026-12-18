// DevBridge 隧道管理路由块（第三个隧道 provider）。
//
// 与 `/manage/iroh/*` 并列的四个端点；差异在对外形态：DevBridge 给的是普通 https URL，
// 手机端走 `config-text.ts` 的候选表即可，不需要 ticket 或本地 dial。
//
// 豁免判据 0 的四条与 iroh 同理由：status 让面板知道在跑，stop 是收场出口，
// start/settings 必须一起豁免，否则别的隧道一开就再也无法配置 DevBridge。
// 判据 1/2/3 全部照旧；config/text 绝不进豁免集。
//
// 安全：DevBridge 网关不向源站注入转发头，唯一可靠的边界是 manager 的 host 指向
// 隧道专用监听（管理面拓扑上不存在）+ 判据 0 的主端口关门。见 `src/host/devbridge.ts` 文件头。
import { ApiError } from '../errors.ts'
import { buildConfigText } from './cloudflare.ts'
import type { DevBridgeErrorKey } from '../devbridge.ts'
import { parseDevBridgeSettings } from '../devbridge.ts'
import type { RouterOptions } from '../router.ts'
import { readJson, sendJson, type RouteCtx } from './shared.ts'

function devbridgeOrThrow(options: RouterOptions) {
  if (options.devbridge === undefined) {
    throw new ApiError(404, 'NOT_FOUND', 'DevBridge tunnel is not enabled in this build.')
  }
  return options.devbridge
}

/** 把 parseDevBridgeSettings 的普通 Error 收敛成结构化 400，客户端按 errorKey 本地化。 */
function settingsFromBody(options: RouterOptions, body: Record<string, unknown>) {
  try {
    return devbridgeOrThrow(options).updateSettings(body)
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    const errorKey: DevBridgeErrorKey = 'devbridgeErrorExited'
    throw new ApiError(400, 'DEVBIDGE_SETTINGS_INVALID', message, { errorKey })
  }
}

export async function manageDevbridge(ctx: RouteCtx): Promise<boolean> {
  const { method, pathname, req, res, options, requestId } = ctx
  if (options.devbridge === undefined) return false

  // 状态：只读，隧道运行时可读（豁免判据 0）。
  if ((method === 'GET' || method === 'HEAD') && pathname === '/manage/devbridge/status') {
    sendJson(res, 200, options.devbridge.publicState)
    return true
  }

  if (method === 'POST' && pathname === '/manage/devbridge/settings') {
    const body = (await readJson(req, 64_000)) as Record<string, unknown>
    const settings = settingsFromBody(options, body)
    options.database.audit('admin', 'loopback-admin', 'devbridge.settings', undefined, undefined, {
      enabled: settings.enabled,
      expirationHours: settings.expirationHours,
    }, requestId)
    // 完整 Key 只进 0600 设置文件，绝不回给浏览器（面板只需要 state 里的脱敏串）。
    const { apiKey: _apiKey, ...safeSettings } = settings
    sendJson(res, 200, { settings: safeSettings, state: options.devbridge.publicState })
    return true
  }

  if (method === 'POST' && pathname === '/manage/devbridge/start') {
    const body = (await readJson(req, 64_000).catch(() => ({}))) as Record<string, unknown>
    if (body.settings !== undefined) settingsFromBody(options, body.settings as Record<string, unknown>)
    const tunnelPort = options.remote.status().tunnelPort ?? 0
    if (tunnelPort <= 0) {
      throw new ApiError(503, 'TUNNEL_PORT_UNAVAILABLE', 'The tunnel data port is not listening yet. Retry in a moment.')
    }
    try {
      const started = await options.devbridge.start(tunnelPort)
      const wantConfig = body.configText === true
      const url = started.url ?? (wantConfig ? await options.devbridge.waitForUrl(15_000) : null)
      if (wantConfig && url === null) {
        throw new ApiError(504, 'DEVBIDGE_URL_TIMEOUT', 'Timed out waiting for the DevBridge URL.', {
          errorKey: 'devbridgeErrorUrlTimeout',
        })
      }
      const state = options.devbridge.publicState
      const configText = wantConfig && url !== null
        ? buildConfigText(options, body, requestId, { tunnelUrl: url, tunnelLabel: 'DevBridge' })
        : undefined
      options.database.audit('admin', 'loopback-admin', 'devbridge.start', undefined, undefined, {
        tunnelId: state.tunnelId,
      }, requestId)
      sendJson(res, 201, configText === undefined ? state : { ...state, configText })
      return true
    } catch (cause) {
      if (cause instanceof ApiError) throw cause
      const state = options.devbridge.publicState
      const key: DevBridgeErrorKey = state.errorKey ?? 'devbridgeErrorExited'
      const message = cause instanceof Error ? cause.message : String(cause)
      const status = key === 'devbridgeErrorAlreadyRunning' ? 409
        : key === 'devbridgeErrorNotLoggedIn' || key === 'devbridgeErrorDisabled' ? 400
          : 502
      throw new ApiError(status, 'DEVBIDGE_START_FAILED', message, { errorKey: key })
    }
  }

  if (method === 'POST' && pathname === '/manage/devbridge/stop') {
    const state = options.devbridge.stop()
    options.database.audit('admin', 'loopback-admin', 'devbridge.stop', undefined, undefined, {}, requestId)
    sendJson(res, 200, state)
    return true
  }

  return false
}
