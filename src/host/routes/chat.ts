// 会话路由块 —— 3.0.x 起 REST 只保留暂缓删除的发消息端点（大消息，客户端主路径仍依赖）。
// 其余 workspaces/presets/sessions 增删改/审批/提问/命令/模型/jobs/schedules/speech 已随
// REST 退役删除，全部改走 /ws/mobile 帧；见 docs/project/API.md「协议面状态与弃用表」。
import { handoffLocaleOf } from '../dsh-0.2-bridge.ts'
import { readJson, sendJson, readPromptParts, decodePathSegment, audit, readIdempotent, saveIdempotent, type ApiRouteCtx } from './shared.ts'

// sessionsApi：只剩 POST /api/v1/chat/sessions/{sessionId}/messages（暂缓删除）。
export async function sessionsApi(ctx: ApiRouteCtx): Promise<boolean> {
  const { method, pathname, principal, req, res, requestId, options: ro } = ctx

  const messagesRoute = pathname.match(/^\/api\/v1\/chat\/sessions\/([^/]+)\/messages$/)

  if (messagesRoute !== null) {
    const sessionId = decodePathSegment(messagesRoute[1] as string)
    if (method === 'POST') {
      ro.auth.requireScope(principal, 'chat.write')
      // 上限刻意放大到 12 MiB：图片以 base64 内联在 payload 里，而 base64 会把字节
      // 膨胀约 33%。12 MiB ≈ 8 MiB 原图，与客户端侧的限制对齐 —— 两端不一致的话，
      // 用户会看到「明明还没到限制却被拒」。
      const body = await readJson(req, 12_000_000) as Record<string, unknown>
      const cached = readIdempotent(ctx, principal, body.clientRequestId)
      if (cached !== undefined) {
        sendJson(res, cached.status, cached.body)
        return true
      }
      const parts = readPromptParts(body)
      const mode = body.mode === 'steer' ? 'steer' : 'queue'
      const acceptLanguage = req.headers['accept-language']
      const result = await ro.chat.prompt(
        principal,
        sessionId,
        parts,
        mode,
        typeof body.clientTimeZone === 'string' ? body.clientTimeZone : undefined,
        // 图片交接的说明要说**发消息这个人**看得懂的语言，所以语言跟着客户端走：
        // 浏览器与 App 都会在 Accept-Language 里排好优先级。取不到就是中文（既有口径）。
        handoffLocaleOf(Array.isArray(acceptLanguage) ? acceptLanguage[0] : acceptLanguage),
      )
      const response = { message: result }
      saveIdempotent(ctx, principal, body.clientRequestId, 202, response)
      audit(ctx, principal, 'chat.message.submit', undefined, undefined, requestId, { sessionId, mode })
      sendJson(res, 202, response)
      return true
    }
  }
  return false
}
