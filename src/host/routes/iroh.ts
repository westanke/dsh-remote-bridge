// iroh 隧道管理路由块（实验性，第二个隧道 provider）。
//
// `/manage/iroh/*` 与 `/manage/cloudflare/*` 并列，理由见 `src/host/iroh.ts` 顶部：
// cloudflared 给的是"浏览器能直接打开的 https 地址"，iroh 给的是"端点 ticket + 客户端
// 本地 dial"。两者的对外形态不同，所以是两组端点而不是同一个 provider 的参数。
//
// 豁免判据 0 的只有 status / settings / stop：
//   - status：面板要知道"隧道开着"，否则连"为什么管理面 403"都看不到；
//   - settings：**不能豁免**（写操作，且能改 relay 走向）—— 见下；
//   - stop：唯一能让用户体面收场的出口（与 cloudflare stop 同理）。
// 实测取舍：settings 是隧道运行时面板上唯一还要用的写入口（改自建 relay 必须先停隧道，
// 而停隧道本身在豁免表里），所以让用户按"先停 → 改设置 → 再开"的次序操作，
// 比给一个可写的豁免口子安全。
import { ApiError } from '../errors.ts'
import { buildConfigText } from './cloudflare.ts'
import type { IrohErrorKey } from '../iroh.ts'
import { parseIrohSettings } from '../iroh.ts'
import type { RouterOptions } from '../router.ts'
import { readJson, sendJson, type RouteCtx } from './shared.ts'

function irohOrThrow(options: RouterOptions) {
  if (options.iroh === undefined) {
    throw new ApiError(404, 'NOT_FOUND', 'iroh tunnel is not enabled in this build.')
  }
  return options.iroh
}

/** 把 parseIrohSettings 的普通 Error 收敛成结构化 400，客户端按 errorKey 本地化。 */
function settingsFromBody(options: RouterOptions, body: Record<string, unknown>) {
  try {
    return irohOrThrow(options).updateSettings(body)
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    // 目前只有两类：relay 参数不合法 / relayMode 值不合法，两者都让用户去设置里改。
    const errorKey: IrohErrorKey = 'irohErrorRelayRequired'
    throw new ApiError(400, 'IROH_SETTINGS_INVALID', message, { errorKey })
  }
}

// manageIroh：/manage/iroh/status, /manage/iroh/settings, /manage/iroh/start, /manage/iroh/stop
export async function manageIroh(ctx: RouteCtx): Promise<boolean> {
  const { method, pathname, req, res, options, requestId } = ctx
  if (options.iroh === undefined) return false

  // 状态：只读，隧道运行时可读（豁免判据 0）。
  if ((method === 'GET' || method === 'HEAD') && pathname === '/manage/iroh/status') {
    sendJson(res, 200, options.iroh.publicState)
    return true
  }

  if (method === 'POST' && pathname === '/manage/iroh/settings') {
    const body = (await readJson(req, 64_000)) as Record<string, unknown>
    const wasRunning = options.iroh.tunnelActive
    const settings = settingsFromBody(options, body)
    // relay 变化会让 updateSettings 停掉 serve。若之前在跑且仍启用，立刻用新设置拉回来，
    // 让「点保存」在任何隧道组合下都是完整生效的动作（用户口径：不能点了没效果）。
    // 失败不吞：manager 的 errorKey 随 state 一起回给面板显示。
    if (wasRunning && settings.enabled && !options.iroh.tunnelActive) {
      const tunnelPort = options.remote.status().tunnelPort ?? 0
      if (tunnelPort > 0) {
        try {
          await options.iroh.start(tunnelPort)
        } catch {
          // publicState.errorKey 已由 manager 设置，交给面板呈现。
        }
      }
    }
    options.database.audit('admin', 'loopback-admin', 'iroh.settings', undefined, undefined, {
      // 只记口径，不记完整地址以外的内容；relayUrl 是用户自己填的公共信息。
      relayMode: settings.relayMode,
      enabled: settings.enabled,
    }, requestId)
    sendJson(res, 200, { settings, state: options.iroh.publicState })
    return true
  }

  if (method === 'POST' && pathname === '/manage/iroh/start') {
    const body = (await readJson(req, 64_000).catch(() => ({}))) as Record<string, unknown>
    // 启动前允许顺手带一次 setting，省掉"先 PATCH 再 POST"的两步（仅限 body.settings 存在时）。
    if (body.settings !== undefined) settingsFromBody(options, body.settings as Record<string, unknown>)
    const tunnelPort = options.remote.status().tunnelPort ?? 0
    if (tunnelPort <= 0) {
      throw new ApiError(503, 'TUNNEL_PORT_UNAVAILABLE', 'The tunnel data port is not listening yet. Retry in a moment.')
    }
    try {
      const started = await options.iroh.start(tunnelPort)
      const wantTicket = body.ticket === true || body.configText === true
      if (!wantTicket) {
        options.database.audit('admin', 'loopback-admin', 'iroh.start', undefined, undefined, { relayMode: started.relayMode }, requestId)
        sendJson(res, 201, started)
        return true
      }
      // 一键出码：ticket 还没到就等一会儿（serve 启动到 endpoint 就绪约 1–2s）。
      const ticket = started.ticket ?? await options.iroh.waitForTicket(15_000)
      if (ticket === null) {
        throw new ApiError(504, 'IROH_TICKET_TIMEOUT', 'Timed out waiting for the iroh ticket.', { errorKey: 'irohErrorTicketTimeout' })
      }
      const state = options.iroh.publicState
      // 配置文本与 cloudflare 的 `create(...configText:true)` 同一条理由：iroh 一跑起来，
      // `/manage/config/text` 就被判据 0 挡住，所以必须在这次请求里一次拿到码。
      const configText = body.configText === true
        ? buildConfigText(options, body, requestId)
        : undefined
      options.database.audit('admin', 'loopback-admin', 'iroh.start', undefined, undefined, { relayMode: state.relayMode }, requestId)
      sendJson(res, 201, configText === undefined ? { ...state, ticket } : { ...state, ticket, configText })
      return true
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      // 下载失败要跟「显式路径不存在」分开报：前者是网络/镜像问题，后者是用户路径问题。
      const key = message.includes('下载失败') ? 'irohErrorDownloadFailed'
        : message.includes('binary') ? 'irohErrorBinaryMissing'
          : message.includes('disabled') ? 'irohErrorDisabled'
            : message.includes('already running') ? 'irohErrorAlreadyRunning'
              : 'irohErrorExited'
      throw new ApiError(key === 'irohErrorAlreadyRunning' ? 409 : 502, 'IROH_START_FAILED', message, { errorKey: key })
    }
  }

  if (method === 'POST' && pathname === '/manage/iroh/stop') {
    const state = options.iroh.stop()
    options.database.audit('admin', 'loopback-admin', 'iroh.stop', undefined, undefined, {}, requestId)
    sendJson(res, 200, state)
    return true
  }

  return false
}
