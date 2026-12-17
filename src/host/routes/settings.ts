// settings/host-services/namespaces 路由块 —— 从 router.ts 纯搬移（issue #3）。
// URL、方法、状态码、错误码、响应体逐字未动；鉴权调用贴着原 handler。
// 3.0.x 起 providers/plugins/models 与 namespaces PATCH 已随 REST 退役删除，
// 通用内核调用改走 dshrb-v1 的 kernel-call 帧；namespaces GET 暂缓删除。
import { ApiError } from '../errors.ts'
import { sendJson, readMetricsSnapshot, type ApiRouteCtx } from './shared.ts'

// hostServiceProbe：/api/v1/debug/host-services（原 router.ts dispatch 块，issue #3 纯搬移）
export async function hostServiceProbe(ctx: ApiRouteCtx): Promise<boolean> {
  const { method, pathname, principal, req, res, url, requestId, options, bff } = ctx
  // 为什么要单独一个端点而不是塞进 healthz：healthz 是 App 每次连接都轮询的
  // （见历史 companion 的 BridgeCapabilities；该仓已停止更新），往里塞一份注入面报告会让它变大、
  // 且把「服务活着吗」和「服务全吗」两个问题混成一个答案。
  //
  // **鉴权（2.5.2 修复）**：它必须与其它 `/api/v1` 端点同级 —— 先 `principal()`，
  // 再要 `settings.read`。此前它被放在 `principal()` 之前（与刻意免鉴权的
  // `healthz` / `pairings/exchange` 同处一段），于是**无需任何凭据**即可读到
  // 宿主注入面与内核原始错误文本；而 openapi.yaml 的全局 `security: [bearerAuth]`
  // 从未给它 `security: []` 豁免，API.md / INTERFACES.md 也一致写着「需要 token」。
  // 那是**契约违约**而不是注释笔误。回归断言见 `tests/security-h1.spec.ts`。
  //
  // 为什么是 `settings.read` 而不是新造 scope：它本来就是「能看宿主配置」的档位
  // （`DEVICE_SCOPES` 已有），注入面正是宿主配置的一部分；不新增 scope 就不会
  // 让已发布的客户端因为「不认识这个 scope」而拿不到它该有的能力。
  if (method === 'GET' && pathname === '/api/v1/debug/host-services') {
    options.auth.requireScope(principal, 'settings.read')
    const report = options.hostServiceReport
    if (report === undefined) {
      throw new ApiError(404, 'NOT_FOUND', 'host service probe is not available in this build.')
    }
    // 运行期指标（perf-reader 的 `metrics.ts`）挂在这份诊断报告上，而不是另开路由：
    // 另开一条新路由 = 再造一个需要单独守住鉴权面（H1 的教训就在这里），
    // 而这份报告本来就要 `settings.read`，语义上也正是「宿主内部诊断」。
    //
    // 读取抛错时省略该字段而不是让整个端点 500 —— 诊断端点自己不能成为新的故障点。
    const metrics = await readMetricsSnapshot()
    sendJson(res, 200, metrics === undefined ? report : { ...report, metrics })
    return true
  }
  return false
}


// providersAndNamespaces：只剩 GET /api/v1/settings/namespaces（暂缓删除）。
export async function providersAndNamespaces(ctx: ApiRouteCtx): Promise<boolean> {
  const { method, pathname, principal, res, options } = ctx

  // 通用设置命名空间面（2.6.0）：手机端不必为每个插件写专用端点，就能读到、
  // 改到本机 DSH 按插件划分的设置（ui-chat 的 transcriptView、ui-theme 的 fontSize…）。
  // 能不能写由 adapter 的策略裁决（高危 ns 默认只读，见 docs/project/SECURITY.md）。
  if (method === 'GET' && pathname === '/api/v1/settings/namespaces') {
    options.auth.requireScope(principal, 'settings.read')
    sendJson(res, 200, await options.settings.describeNamespaces())
    return true
  }
  return false
}
