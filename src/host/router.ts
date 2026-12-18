import { randomUUID } from 'node:crypto'
import { type IncomingMessage, type ServerResponse } from 'node:http'
import { type Principal } from '../shared/contracts.ts'
import { PLUGIN_VERSION } from '../shared/version.ts'
import { type AuthService, isByteStreamRequest, requestAddress } from './auth.ts'
import { createBffRest, type BffRest } from './bff-rest.ts'
import { type DshChatAdapter } from './chat-adapter.ts'
import { type CloudflaredTunnelManager } from './cloudflared.ts'
import { type IrohTunnelManager } from './iroh.ts'
import { type DevBridgeTunnelManager } from './devbridge.ts'
import { DEFAULT_CANDIDATE_SCOPE, type CandidateScope } from './config-text.ts'
import { type WorkspaceDatabase } from './database.ts'
import { ApiError, asApiError } from './errors.ts'
import { type FileService } from './file-service.ts'
import { type HostServiceReport } from './host-service-probe.ts'
import { JobAdapter } from './job-adapter.ts'
import { closeRemoteForCommand, openRemoteForCommand, type RemoteCommandResult } from './remote-command.ts'
import { openTunnelForCommand } from './routes/cloudflare.ts'
import { imageFallbackDir } from './routes/files.ts'
import { API_ROUTE_BLOCKS, MANAGE_ROUTE_BLOCKS } from './routes/registry.ts'
import { DEFAULT_CONFIG_SCOPES, readJson, readBytes, sendJson, header, decodePathSegment, makeRouteContext, type ApiRouteCtx } from './routes/shared.ts'
import { type RendezvousService } from './rendezvous/service.ts'
import { type DshSettingsAdapter } from './settings-adapter.ts'
import { type HostRemoteHandle } from './ws-host-services.ts'

export interface RemoteOperationView {
  id: string
  state: 'pending' | 'succeeded' | 'failed'
  targetHost: string
  targetPort: number
  code?: string
  message?: string
  pairingCode?: string
  pairingExpiresAt?: number
  /**
   * 这枚配对码对应的候选地址（issue #3）：面板要在码下面直接显示「地址 + 码」，
   * 而不是让用户再去「生成配置文本」里找一遍 —— 两处口径可能对不上。
   */
  pairingUrls?: string[]
}

export interface RemoteControl {
  status(operationId?: string): {
    host: string
    port: number
    configuredHost: string
    configuredPort: number
    remoteEnabled: boolean
    /**
     * 隧道专用监听端口（issue #26 阶段 0.2）。cloudflared 指向的是它，不是 `port`。
     * 未启动时为 0。
     */
    tunnelPort?: number
    operation?: RemoteOperationView
  }
  enable(rootIds: string[], candidateScope?: CandidateScope): RemoteOperationView
  disable(): RemoteOperationView
  configure(host: string, port: number): RemoteOperationView
}

export interface RouterOptions {
  database: WorkspaceDatabase
  auth: AuthService
  files: FileService
  chat: DshChatAdapter
  settings: DshSettingsAdapter
  remote: RemoteControl
  /**
   * Cloudflare 隧道管理器。可选：不注入则该端点不可用（返回 404），测试不必每条都补。
   */
  tunnels?: CloudflaredTunnelManager
  /**
   * iroh 隧道管理器（实验性，第二个 provider）。可选：不注入则 `/manage/iroh/*` 全部 404。
   */
  iroh?: IrohTunnelManager
  /**
   * DevBridge 隧道管理器（第三个 provider）。可选：不注入则 `/manage/devbridge/*` 全部 404。
   */
  devbridge?: DevBridgeTunnelManager
  /**
   * 会合服务（把当前地址加密上报到 Gitee 公开文件）。可选：不注入则
   * `/manage/rendezvous/*` 全部 404，测试不必逐条补。
   */
  rendezvous?: RendezvousService
  /**
   * cloudflared 可执行文件落盘目录（默认可由实现方推导；这里显式传入保证与插件安装目录一致）。
   */
  cloudflaredBinDir?: string
  maxUploadBytes: number
  /**
   * 现场补登记 DSH 工作区根（issue #8）。
   *
   * `/remote` 与 dsh-Go 面板在「库里一条根都没有」时调它再读一次：插件启动时那次登记
   * 可能因为当时还没有工作区而什么都没做，进程不重启就永远补不上，用户就被卡在
   * 「还没有授权根目录」上。可选 —— 不注入就退化成原来的行为（空根照发码）。
   */
  ensureWorkspaceRoot?(): Promise<void>
  /**
   * 解析不出会话工作目录时的图片兜底目录（设置面板里只读展示）。
   *
   * 可选：默认按 `database.dataDir` 推出来，测试因此不必每条都补一个字段。
   * 生产路径由 `index.ts` 传入与交接实际使用**同一个**目录，避免「界面显示 A、落盘在 B」。
   */
  imageFallbackDir?: string
  /**
   * 设备工具权限被改后通知桥侧的设备工具 broker（issue IL00L0）。
   *
   * 可选：不注入则权限改动只落库，不取消在途调用、不给手机推权限同步帧。
   * 生产路径由 `index.ts` 注入 —— 它持有 broker 的引用。
   */
  onDeviceToolPermissionsChanged?: (deviceId: string) => void
  /**
   * 宿主服务注入面探针报告（见 `host-service-probe.ts`）。
   *
   * 可选：不注入则该端点返回 404，测试因此不必每条都补一个字段。
   * 生产路径由 `index.ts` 在 apply 期间采集后传入 —— 必须是**快照**，
   * 因为 cordis 的注入属性只在 apply 执行期间可读（见探针文件头注释）。
   */
  hostServiceReport?: HostServiceReport
  /**
   * 后台任务（`/chat/sessions/{sessionId}/jobs`）。
   *
   * 可选：不注入则这些端点返回 404，测试不必每条都补一个字段。
   */
  jobs?: JobAdapter
  /**
   * 内核 typert Gateway 句柄：REST 的语音与定时任务读面（`bff-*.ts`）。
   *
   * 可选，且**缺席不是错误**：老内核上它本来就不存在，此时语音回
   * `200 {available:false}`、定时任务读面回 503 —— 与 `/ws/mobile` 帧的
   * `speech/unavailable`、`schedule/unavailable` 是**同一个**判据。
   */
  hostRemote?: HostRemoteHandle
}

/**
 * 隧道运行期间**仍然可达**的管理端点（豁免判据 0）。
 *
 * 为什么存在这个集合：判据 0（隧道开着 → 管理面整体关门）会让「隧道状态」这个信号
 * 本体也 403，于是面板没法告诉用户「隧道开着所以管理面停用」—— 只剩一个没法解读的
 * 失败。这两个端点进来的目的就是解掉这个矛盾。
 *
 * 为什么是安全的：它们**只读、无副作用**（不写库、不发令牌、不改监听），返回的
 * `running`/`channel`/`error`/阶段进度都不构成攻击面。**唯一敏感的是 `url`** ——
 * Quick Tunnel 地址本身是一次对外入口。
 *
 * 豁免**只针对判据 0**。判据 1/2/3（转发头+Cloudflare 边缘头 / Host / Origin）对它们
 * 照旧全部生效，所以真实隧道来源的请求连这两个端点也是 403、拿不到隧道地址。
 * 「远程能读到 running 但读不到 url」这个方案被**否决**了：那需要在判据 1 上再开一个口子，
 * 而那正是本次修复要消灭的东西。`tunnelStateFor` 里还留了一层不变量检查作双保险。
 */
// 隧道运行时仍允许本机面板调用的管理路径。豁免的只是判据 0（隧道在跑），
// 判据 1/2/3（转发头 / Host / Origin）对它们全部照旧——所以真实 cloudflared 流量
// 带着 cf-* 边缘头照样 403。
//
// cloudflare/iroh 的 status / activity：只读信号（面板得知道「隧道开着」）。
// stop：安全模型自身的可用性闭环——隧道一开其余管理面全关，若连「停隧道」也关，
// 本机面板就没有任何体面的收场手段（只能杀进程）；而且 stop 的唯一效果正是「重新
// 锁上管理面」，让外部能调它也没有收益（DoS 自己的隧道，隧道本来就可以被本机任何人
// 停掉）。
// 会合服务：**整张卡**在任一隧道开启时都可操作（用户 2026-12-14 要求）——隧道运行
// 正是「地址变成公网地址」的时候，卡片上的保存 OAuth 应用、密码登录、令牌登录、退出、
// 开关、立即发布、重新生成码都必须能从本机面板执行。这里豁免的仍只是判据 0；
// 判据 1/2/3 对全部路径照旧，真实隧道/反代流量仍 403。config/text 绝不进这个集合
// （它吐设备令牌），会合卡也不暴露设备令牌（令牌登录写的是会合服务凭证）。
export const TUNNEL_MODE_EXEMPT_PATHS = new Set([
  '/manage/cloudflare/status',
  '/manage/cloudflare/activity',
  '/manage/cloudflare/stop',
  // create 必须和 iroh/start、devbridge/start 同口径豁免判据 0：三条隧道由用户指定，
  // 别的隧道在跑不应挡住新开一条（issue IL46RQ）。只放开判据 0；判据 1/2/3 照旧，
  // 真实隧道来源带 cf-* 头打 create 照样 403。config/text 依旧绝不豁免。
  '/manage/cloudflare/create',
  // iroh（第二个 provider）：与 cloudflared 并列的两条公网入口，用户可同时勾两个。
  // status 让面板知道在跑、stop 是唯一收场出口；start/settings 必须一起豁免，否则
  // cloudflared 一开（会合登录默认拉起），本机面板就再也无法启动或配置 iroh —— 而
  // 会合服务走内部注入函数 ensureIroh 反而能绕过判据 0 把两个隧道一起拉起，出现
  // 「会合能并存、面板启不来」的不一致。豁免的仍只是判据 0；判据 1/2/3 照旧，
  // 真实隧道来源必带 cf-* 头，打这些端点照样 403；config/text 依旧绝不豁免。
  '/manage/iroh/status',
  '/manage/iroh/stop',
  '/manage/iroh/start',
  '/manage/iroh/settings',
  // DevBridge（第三个 provider）：host 指向隧道专用端口，管理面拓扑上不可达；
  // status/stop/start/settings 的豁免理由与 iroh 完全相同，config/text 依旧绝不豁免。
  '/manage/devbridge/status',
  '/manage/devbridge/stop',
  '/manage/devbridge/start',
  '/manage/devbridge/settings',
  // 会合服务：隧道运行正是「地址变成公网地址」的时候，状态/开关/上报必须还能从本机
  // 面板驱动，否则用户永远报不上去。登录本身不豁免（要读凭据/写令牌）；退出必须豁免：
  // 现在登录默认拉起隧道，不豁免的话「退出 Gitee」永远被判据 0 挡在门外。
  '/manage/rendezvous/status',
  '/manage/rendezvous/oauth-app',
  '/manage/rendezvous/login',
  '/manage/rendezvous/token',
  '/manage/rendezvous/enable',
  '/manage/rendezvous/code',
  '/manage/rendezvous/publish',
  '/manage/rendezvous/logout',
  // 浏览器 OAuth：start 只是 302 到 Gitee（不含凭据），callback 必须拿到 start 发出的
  // 一次性 state 才有意义；两者都仍过判据 1/2/3，真实隧道流量带 cf-* 头照样被拒。
  // 不豁免的话，隧道一开就登录不了——而那正是用户最需要会合服务的时候。
  '/manage/rendezvous/oauth/start',
  '/manage/rendezvous/oauth/callback',
])



export class ApiRouter {
  /**
   * REST 对等面（分块上传 / 定时任务 / 语音）的分发体。
   *
   * 构造在这里而不是 `index.ts`：它只依赖 `RouterOptions` 已有的东西
   * （`database.dataDir`、`chat`、`hostRemote`、`schedule`），多一个外部装配点
   * 只会多一条会漂的接线。
   */
  private readonly bff: BffRest

  constructor(private readonly options: RouterOptions) {
    this.bff = createBffRest({
      dataDir: options.database.dataDir,
      chat: {
        uploadAttachment: (principal, sessionId, data, name) =>
          options.chat.uploadAttachment(principal, sessionId, data, name),
        // 流式那条路：**可选**。宿主不支持流式时 `DshChatAdapter` 会报
        // FILE_UPLOAD_STREAM_UNSUPPORTED，分块上传层据此回落 base64。
        //
        // 这里必须查「方法在不在」而不是直接传箭头函数：调用方（测试替身、
        // 别的装配点）可能给的是一个没有流式方法的 chat，硬调会抛 TypeError
        // —— 那不是「不支持流式」的信号，回落就不会发生，上传直接失败。
        ...(typeof options.chat.uploadAttachmentStream === 'function'
          ? {
              uploadAttachmentStream: (
                principal: Principal,
                sessionId: string,
                data: AsyncIterable<Uint8Array>,
                name?: string,
              ) => options.chat.uploadAttachmentStream(principal, sessionId, data, name),
            }
          : {}),
        isSessionAuthorized: (principal, sessionId) => options.chat.isSessionAuthorized(principal, sessionId),
      },
      hostRemote: options.hostRemote,
      io: { readJson, readBytes, sendJson },
    })
  }

  /** 停机清理（分块 spool）。由 `index.ts` 的生命周期钩子调用。 */
  async dispose(): Promise<void> {
    await this.bff.dispose()
  }

  async handle(req: IncomingMessage, res: ServerResponse, stripPrefix = ''): Promise<void> {
    const requestId = header(req, 'x-request-id') || randomUUID()
    setCors(req, res)
    res.setHeader('X-Request-Id', requestId)
    if (req.method === 'OPTIONS') {
      // 带非回环 Origin 的预检直接拒绝 —— 见 `preflightRefused` 的注释。
      // 修复前这里对**任何**路径、任何 Origin 都 204，连不存在的路由也「预检通过」。
      if (preflightRefused(req)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({
          error: {
            code: 'CORS_ORIGIN_FORBIDDEN',
            message: 'Cross-origin preflight is accepted only from a loopback origin.',
            requestId,
          },
        }))
        return
      }
      res.writeHead(204)
      res.end()
      return
    }
    try {
      const rawUrl = req.url ?? '/'
      const url = new URL(rawUrl, 'http://workspace.local')
      if (stripPrefix !== '' && url.pathname.startsWith(stripPrefix)) url.pathname = url.pathname.slice(stripPrefix.length) || '/'
      await this.dispatch(req, res, url, requestId)
    } catch (error) {
      if (res.headersSent) {
        res.destroy(error instanceof Error ? error : undefined)
        return
      }
      const apiError = asApiError(error)
      // 429 带 `Retry-After`（秒，向上取整）。客户端否则只能猜退避时长。
      // 上限不动：`retryAfterMs` 来自固定窗口的 `resetAt - now`，天然 ≤ 窗口长度。
      if (apiError.status === 429) {
        const retryAfterMs = apiError.details?.retryAfterMs
        if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
          res.setHeader('Retry-After', String(Math.ceil(retryAfterMs / 1000)))
        }
      }
      sendJson(res, apiError.status, {
        error: {
          code: apiError.code,
          message: apiError.message,
          requestId,
          ...(apiError.details === undefined ? {} : { details: apiError.details }),
        },
      })
    }
  }

  private async dispatch(req: IncomingMessage, res: ServerResponse, url: URL, requestId: string): Promise<void> {
    const method = req.method ?? 'GET'
    const pathname = url.pathname.replace(/\/$/, '') || '/'

    if (method === 'GET' && pathname === '/api/v1/healthz') {
      sendJson(res, 200, { ok: true, version: 'v1', pluginVersion: PLUGIN_VERSION })
      return
    }

    // 会合服务同账号自动配对：手机从私有 Gitee 仓库读到 autoPairKey 后直接换设备令牌，
    // 不需要一次性配对码。密钥随私有仓库走 Gitee 权限，公开仓库从不发布。
    // 与 pairings/exchange 共用同一个免令牌限流桶（都是「无凭据可消耗配额」的路径）。
    if (method === 'POST' && pathname === '/api/v1/devices/auto-pair') {
      this.options.auth.pairingLimiter(req).consume(requestAddress(req))
      const body = await readJson(req, 16_384) as { key?: unknown; deviceName?: unknown }
      if (typeof body.key !== 'string' || body.key === '' || typeof body.deviceName !== 'string') {
        throw new ApiError(400, 'BODY_INVALID', 'key and deviceName are required strings.')
      }
      if (this.options.rendezvous?.verifyAutoPairKey(body.key) !== true) {
        throw new ApiError(401, 'PAIRING_INVALID', 'The auto-pair key is invalid.')
      }
      const result = this.options.database.pairTrustedDevice(body.deviceName, {
        requestId,
      })
      sendJson(res, 201, result)
      return
    }

    if (method === 'POST' && pathname === '/api/v1/pairings/exchange') {
      // 配对兑换的配额按**对端分类**分开：公网（隧道侧）的暴力尝试不该把
      // 本机自己的配对锁死 —— 兑换端点是免令牌的，它是唯一一条「无凭据也能
      // 消耗配额」的路径，共桶时它的连坐效应最直接。
      this.options.auth.pairingLimiter(req).consume(requestAddress(req))
      const body = await readJson(req, 16_384) as { code?: unknown; deviceName?: unknown }
      if (typeof body.code !== 'string' || typeof body.deviceName !== 'string') {
        throw new ApiError(400, 'BODY_INVALID', 'code and deviceName are required strings.')
      }
      const result = this.options.database.exchangePairing(body.code, body.deviceName, { requestId })
      sendJson(res, 201, result)
      return
    }

    // 精确匹配「/manage」本体或「/manage/...」子路径。
    //
    // 修复前是 `pathname.startsWith('/manage')`，于是 `/management`、`/managex`
    // 也会被吃进管理面（然后 404）。方向上更严、不是漏洞，但语义是笔误级的：
    // 「哪些路径算管理面」应当是精确的，否则以后有人用「管理面前缀」做别的判断
    // （例如审计归类、限流分桶）时会连带错。
    if (pathname === '/manage' || pathname.startsWith('/manage/')) {
      // 隧道状态类端点与会合服务卡片的路径是例外：隧道一开，判据 0 会让整个管理面
      // 关门，而「隧道开着」正是面板必须读到的信号，会合服务卡片也必须还能驱动本机
      // 上报/登录 —— 否则它只能显示一个含糊的未知错误，连「去把隧道停了」这句人话
      // 都给不出。这条例外只豁免判据 0，判据 1/2/3（转发头 / Host / Origin）照旧
      // 全部生效，真实隧道/反代流量仍被拒。
      // 见 `TUNNEL_MODE_EXEMPT_PATHS` 与 `auth.ts` 的 `adminRefusal`。
      this.options.auth.requireAdmin(req, {
        ...(TUNNEL_MODE_EXEMPT_PATHS.has(pathname) ? { allowTunnelMode: true } : {}),
      })
      await this.dispatchManagement(req, res, url, requestId)
      return
    }

    // 字节流只读路由（文件/附件/交接图片的字节）走**独立的读桶** 600/60s：
    // 一屏 40 张图是 80 次读，落在主桶 120/60s 里等于「滚动一屏就把配额吃光」，
    // 之后连 `chat/sessions/{id}/messages` 也 429。判据只看 `GET` + 精确路径，
    // 没命中一律走主桶（fail-closed，见 `auth.ts` 的 `isByteStreamRequest`）。
    const principal = this.options.auth.principal(req, {
      allowAdmin: true,
      ...(isByteStreamRequest(method, pathname) ? { bucket: 'read' as const } : {}),
    })

    // 宿主服务注入面探针。回答一个此前只能靠猜的问题：**这个内核版本上，
    // 插件 inject 声明的服务到底有几个真的注进来了。**
    //
    const ctx = makeRouteContext({ options: this.options, bff: this.bff, req, res, url, method, pathname, requestId })
    const api: ApiRouteCtx = { ...ctx, principal }
    for (const block of API_ROUTE_BLOCKS) {
      if (await block.handler(api)) return
    }
    throw new ApiError(404, 'ROUTE_NOT_FOUND', 'The requested API route does not exist.')
  }

  private async dispatchManagement(req: IncomingMessage, res: ServerResponse, url: URL, requestId: string): Promise<void> {
    const method = req.method ?? 'GET'
    const pathname = url.pathname.replace(/\/$/, '')
    const ctx = makeRouteContext({ options: this.options, bff: this.bff, req, res, url, method, pathname, requestId })
    for (const block of MANAGE_ROUTE_BLOCKS) {
      if (await block.handler(ctx)) return
    }
    throw new ApiError(404, 'ROUTE_NOT_FOUND', 'The requested management route does not exist.')
  }

  async openTunnelForCommand(
    scope: CandidateScope = DEFAULT_CANDIDATE_SCOPE,
  ): Promise<{ urls: string[]; pairingCode: string; expiresAt: number }> {
    return openTunnelForCommand(this.options, scope)
  }

  /**
   * `/remote` 命令与 `open_remote_access` 工具的宿主侧入口（issue #4）：
   * 开启远程访问（必要时）并签发配对码 —— 不开 WebUI 也能拿到第一步。
   */
  async openRemoteForCommand(
    scope: CandidateScope = 'all',
    via?: string,
  ): Promise<RemoteCommandResult> {
    return openRemoteForCommand(this.options, scope, via)
  }

  /** `/remote off`：关闭远程访问（回到回环）。 */
  async closeRemoteForCommand(): Promise<RemoteCommandResult> {
    return closeRemoteForCommand(this.options)
  }
}

export { matchJobRoute, decodePathSegment } from './routes/shared.ts'
// 3.0.x 起 matchJobRoute 恒 null（jobs REST 已删，改走帧）；签名与类型保留供旧调用方编译。
export type { JobRouteMatch } from './routes/shared.ts'

/**
 * 这个 `Origin` 是否指向回环（`127.0.0.1` / `localhost` / `[::1]`）。
 *
 * 与 `auth.ts` 的 `isLoopbackOrigin` **同一个判据**，只是这里需要「是否回环」这个
 * 布尔值本身（那边是「放不放行」）。两处若各写一套，就会出现「CORS 放行、
 * 鉴权拒绝」或反之的漂移 —— 2.5.1 的 CORS 缺陷正是这种漂移的一种。
 */
function isLoopbackOriginValue(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname.toLowerCase()
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1'
  } catch {
    // 解不出来的 Origin（`null`、畸形值）一律不算回环 —— 与 `auth.ts` 同口径。
    return false
  }
}

/**
 * 写 CORS 响应头。**只对回环 Origin 回显**（2.5.2 修复）。
 *
 * ## 修复前
 *
 * 只要请求带 `Origin` 就原样回显 `Access-Control-Allow-Origin: <它>`，
 * 且 `Allow-Headers` 里含 `X-Dsh-Remote-Bridge-Admin`。那等于在**协议层**对任意网站宣告：
 * 「你可以跨站调这个服务，连管理头都可以带」。
 *
 * 当时没有立刻变成提权，是因为 `adminRefusal` 的判据 3 会看 `Origin` 并 403 ——
 * **判据替 CORS 兜住了**。但纵深只剩一层：以后任何一次「为兼容放宽判据 3」的改动
 * （比如允许 `Origin: null`）都会立刻变成 CSRF 敞口。
 *
 * ## 修复后
 *
 * - 回环 Origin → 回显它（桌面 WebUI 在 `127.0.0.1:3080` 起，同源或跨端口都照常）；
 * - 非回环 Origin → **不发** ACAO（浏览器自然拒绝跨站读取，不需要服务端 403 也算安全）；
 * - 无 Origin → 不发（本机 `curl` 不需要 CORS）；
 * - `Allow-Headers` **去掉** `X-Dsh-Remote-Bridge-Admin`：桌面面板是同源的，
 *   它带这个头根本不需要预检许可，把它写进协议只会误导后人。
 *
 * `Cache-Control: no-store` 仍在这里设默认值；少数可缓存的三条端点
 * （`/roots/:id/content`、`/attachments/:id`、`/image-handoff`）在各自的处理分支里覆盖。
 */
function setCors(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin
  if (origin !== undefined && isLoopbackOriginValue(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    // `Vary: Origin` 必须带 —— 否则中间缓存会把「给回环的 ACAO」复用给别的 Origin。
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, If-Match, If-None-Match, X-Request-Id')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Expose-Headers', 'ETag, Content-Range, X-Request-Id')
  res.setHeader('Cache-Control', 'no-store')
}

/**
 * 预检（`OPTIONS`）是否该被回答。
 *
 * 浏览器预检一定带 `Origin`。带**非回环** Origin 的预检直接 403 ——
 * 与「不发 ACAO」相比这条更明确：让攻击者立刻知道跨站不被接受，
 * 而不是让它在一个「看起来成功但读不到内容」的响应里猜。
 *
 * 没有 `Origin` 的 `OPTIONS` 不是浏览器预检（`curl` 常这么探活），照旧 204 ——
 * 与 `adminRefusal` 放行「缺 Origin」是同一个口径（缺 Origin 不构成声明）。
 */
function preflightRefused(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin === '') return false
  return !isLoopbackOriginValue(origin)
}
