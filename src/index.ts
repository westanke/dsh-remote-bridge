import path from 'node:path'
import { hostname } from 'node:os'
import { stat } from 'node:fs/promises'
import { AuthService } from './host/auth.ts'
import { IrohTunnelManager } from './host/iroh.ts'
import { DevBridgeTunnelManager } from './host/devbridge.ts'
import { CloudflaredTunnelManager, ensureCloudflared } from './host/cloudflared.ts'
import { DEFAULT_CONFIG_SCOPES } from './host/routes/shared.ts'
import { DshChatAdapter } from './host/chat-adapter.ts'
import { attachDshGoPanel, type DshGoHost } from './host/dsh-go-panel.ts'
import { attachClientBriefContext, type ClientBriefHost } from './host/client-brief.ts'
import { WorkspaceDatabase } from './host/database.ts'
import { createDsh02ApiProxy, readHandoffImageFile, resolveHandoffImageFile, type Dsh02HostServices } from './host/dsh-0.2-bridge.ts'
import { WorkspaceEventBus } from './host/event-bus.ts'
import { FileService } from './host/file-service.ts'
import { probeHostServices, type HostServiceReport } from './host/host-service-probe.ts'
import {
  registerTunnelTool,
  type TunnelToolRegistry,
} from './host/im-command.ts'
import { runStartupRetention } from './host/retention.ts'
import { compareKernelVersion, dshRuntimeVersion, LAST_KERNEL_0_2_BRIDGE_VERSION, MIN_KERNEL_VERSION } from './host/runtime-version.ts'
import {
  registerRemoteCommand,
  registerRemoteTool,
  REMOTE_COMMAND_NAME,
  REMOTE_TOOL_NAME,
  type RemoteCommandRegistry,
  type RemoteToolRegistry,
} from './host/remote-command.ts'
import { JobAdapter } from './host/job-adapter.ts'
import type { WorkspaceChangesService } from './host/ws-workspace-changes.ts'
import { createDeviceToolBroker, type DeviceToolBroker } from './host/device-tools.ts'
import { createPhoneTools, type PhoneToolsHandle } from './host/phone-tools.ts'
import { PhoneRequestSources } from './host/phone-request-sources.ts'
import { savePhonePhoto, type PhonePhotoStoreOptions } from './host/phone-photo-store.ts'
import { createImageRouteHandler, IMAGE_ROUTE, readHandoffSubdir } from './host/image-handoff.ts'
import { timeoutSignal, SESSION_DIR_LOOKUP_TIMEOUT_MS } from './host/bridge/rpc.ts'
import { wireRelative } from './host/path-policy.ts'
import { candidateUrlsFor, defaultDisplayName, type CandidateScope } from './host/config-text.ts'
import { defaultRemoteHost, normalizeListenerPort, resolveListenerHost } from './host/listener-config.ts'
import { rendezvousAddresses } from './host/rendezvous/addresses.ts'
import { stableDeviceId } from './host/rendezvous/crypto.ts'
import { RendezvousService } from './host/rendezvous/service.ts'
import { ApiRouter } from './host/router.ts'
import { attachEmbeddedRoutes, RemoteApiServer } from './host/server.ts'
import {
  createKernelEndpointCatalog,
  kernelCapabilityFlags,
  readTypertRegistry,
  type KernelEndpointCatalog,
} from './host/bridge/kernel-endpoints.ts'
import { DshSettingsAdapter } from './host/settings-adapter.ts'
import { createHostRemoteServices } from './host/ws-host-services.ts'
import { DsBotProbe } from './host/ws-ds-bot.ts'
import { AgentTeamsProbe, agentTeamsRemoteAvailable } from './host/ws-team.ts'
import { DsBotSessionIndex } from './host/ds-bot-sessions.ts'
import { PLUGIN_VERSION } from './shared/version.ts'
import { workspaceMainDirectory } from './host/bridge/kernel-views.ts'

/**
 * 插件身份。
 *
 * 2.0.4 起由 `dsh-workspace` 改名为 `dsh-remote-bridge`：插件实际承担的是
 * 「把 DSH 内核的私有 remote 协议翻译成版本化 REST，供手机端远程访问这台机器」，
 * 外加一个设置中心（根目录 / 远程访问 / 设备 / 回收站 / 审计）。原先的
 * 「workspace」只是其中一页，名字比内容宽。
 *
 * 3.x 起**不再保留改名前的旧名**：REST 前缀 `/dsh-remote-bridge-api`（`src/host/server.ts`）
 * 与状态目录 `dshHomePath('dsh-remote-bridge')`（`cordis.patch.yml`）都按新名重做。
 * 这是有意的不兼容变更，旧名 `/dsh-workspace-api` 与旧状态目录 `dsh-workspace` 不再识别；
 * 配对客户端需同步升级。详见 CHANGELOG-DEV 的 3.x 条目。
 *
 * 独立页路径 `/dsh-workspace` 与浏览器存储键 `dsh-workspace-device-token` 已随 2.2.0
 * 删除独立页退役，不再是契约。
 *
 * 管理头 `x-dsh-remote-bridge-admin` 由本仓 client（`src/client/api.ts`）写入、
 * 桥 host（`src/host/auth.ts`）读取，已随本次改名从 `x-dsh-workspace-admin` 改来，
 * 两端同批，不存在失配。
 */
export const name = 'dsh-remote-bridge'

/**
 * Host services this plugin needs, for DSH 0.2.x.
 *
 * DSH ≤ 0.1.1 published the client-shaped `apiProxy` facade from
 * `@deepseek-ai/dsh-host-apiproxy`. DSH 0.1.2-alpha.3 replaced that package with
 * `@deepseek-ai/dsh-api-gateway` (service `typertGateway`), which publishes no
 * `apiProxy` — the controllers instead register directly as host services.
 * Injecting those keeps the plugin loadable on 0.2.x, and
 * `./host/dsh-0.2-bridge.ts` rebuilds the old facade on top of them so the
 * chat/settings adapters keep their original contract.
 */
export const inject = [
  'sessionController',
  'workspaceController',
  'workspaceRegistry',
  'settingsController',
  'credentialsController',
  'agentPresets',
  'llm',
  'webServer',
  'agents',
  'commands',
  // ⚠️ inject 只能放「两个支持版本上都存在的服务」（硬依赖，缺一个整个插件不激活）。
  // 可选服务（permissionPresets / jobController / fileUploads / attachments）不在这里，
  // 由 optionalService 经 ctx.reflect.get(name, false) 运行时读取 —— 见
  // dsh-0.2-bridge.ts 的 optionalService 注释与 docs:check 的 inject 对齐门禁。
]

export interface Config {
  dataDir?: string
  port?: number
  remoteHost?: string
  maxUploadBytes?: number
  /**
   * WS 单帧最大字节数（默认 1 MiB）。
   *
   * 超限时 `/ws/mobile` 先发一帧 `FRAME_TOO_LARGE` 结构化 error（含 `details.limitBytes`），
   * 再以 `1009` 关闭并在 close reason 里带同一个码；`/api/v1/events` 没有 error 帧形状，
   * 只带 close reason。`hello` 帧的 `maxFrameBytes` 也来自这里。
   *
   * 同时约束 `/api/v1/events` 与 `/ws/mobile` 两条 upgrade（两个 `WebSocketServer`）。
   * 调大它手机端才能发大图原图、语音 base64 帧才不受 ~785 KB 的隐性卡口 ——
   * 历史 dsh-companion（已停止更新）#12 的 P2：客户端当年已按 700 KiB 压缩兜底，这里给想发更大原图的
   * 部署开口子。默认值刻意不变，现有部署行为零变化。
   */
  maxPayloadBytes?: number
  /**
   * 额外允许手机端写入的设置命名空间（默认空）。
   *
   * 精确 ns（`ui-chat`）或通配前缀（`llm-*`）。与内置策略叠加：`ui-*` 与以
   * `locale` 结尾的命名空间本来就可写；其余默认只读，因为改模型/权限等于把
   * 遥控器交出去（理由见 docs/project/SECURITY.md）。
   */
  settingsWriteNamespaces?: readonly string[]
  /**
   * 允许供应商 `baseURL` 指向的私网 / 回环 host 白名单（默认空 = 一律拒绝）。
   *
   * 默认拒绝的理由：手机端改 `baseURL` 就等于把模型请求（含 `Authorization:
   * Bearer <真实 key>`）引到任意地址，这是 SEC-H11 的窃取路径。默认拒绝把
   * 「谁能连内网」变成部署方的显式决定。
   *
   * 要连本地 LLM（ollama / LM Studio 之类）时填这里，推荐带端口：
   * `["127.0.0.1:11434", "localhost:1234"]`。带端口的条目只放行该端口，裸
   * host 条目放行该主机的任意端口（面更大）。规则见 `src/host/provider-url-policy.ts`。
   */
  allowPrivateProviderHosts?: readonly string[]
  /**
   * DS Bot 团队结构写端点（create/duplicate/delete-bot、set-main）是否豁免设备的
   * 「授权全部路径」门槛（默认 false，保持既有部署行为）。
   *
   * 只放宽这几条团队管理端点的准入，不改文件读写权限、不改可见性过滤（隐藏目标照样
   * 被 `authorizeDsBotWrite` 判 404）。适合只在这台机器上、由可信设备做团队管理的部署。
   * 打开等于「任何有 `chat.write` 的设备都能建/复制/删 Bot 和设主」——部署方要自己
   * 确认这台桥只被可信设备访问（安全权衡见 docs/project/SECURITY.md）。
   */
  dsBotAutoGrantAllRoots?: boolean
}

interface HostContext extends Dsh02HostServices, DshGoHost {
  webServer: Parameters<typeof attachEmbeddedRoutes>[0]
  agents: NonNullable<ConstructorParameters<typeof DshChatAdapter>[2]>['agents']
  commands: NonNullable<ConstructorParameters<typeof DshChatAdapter>[2]>['commands']
  logger: { info(message: string): void; warn(error: Error): void }
  effect(register: () => (() => void | Promise<void>), label?: string): void
}

export async function apply(ctx: HostContext, config: Config = {}): Promise<void> {
  const dataDir = path.resolve(config.dataDir ?? path.join(process.cwd(), '.dsh-remote-bridge'))
  const port = normalizeListenerPort(config.port ?? 3090, true)
  const remoteHost = resolveListenerHost(config.remoteHost ?? defaultRemoteHost())
  const maxUploadBytes = config.maxUploadBytes ?? 20 * 1024 * 1024
  if (!Number.isSafeInteger(maxUploadBytes) || maxUploadBytes < 1) throw new Error('dsh-remote-bridge: maxUploadBytes must be positive')
  const maxPayloadBytes = config.maxPayloadBytes ?? 1024 * 1024
  if (!Number.isSafeInteger(maxPayloadBytes) || maxPayloadBytes < 1) throw new Error('dsh-remote-bridge: maxPayloadBytes must be positive')

  // 内核版本引导（issue #36 / LOCAL-08）：`engines.dsh` 是 `>=0.3.0-rc.1`，
  // 低于下界的内核会被内核自己 disabled —— 用户只看到「插件没生效」，看不到原因。
  // 这里只在**日志**里说清「为什么」与「该退到哪个版本」，不改变任何功能判定：
  // 功能能不能用由能力位与可选服务决定，版本不是第二套开关。
  //
  // 读不到版本（嵌入式启动 / 入口路径不是可解析位置）时**不猜**，只跳过这条提示。
  const kernelVersion = dshRuntimeVersion()
  if (kernelVersion !== null && compareKernelVersion(kernelVersion, MIN_KERNEL_VERSION) < 0) {
    ctx.logger.warn(new Error(
      `dsh-remote-bridge: kernel ${kernelVersion} is below the minimum ${MIN_KERNEL_VERSION}; `
      + `upgrade DSH, or stay on bridge ${LAST_KERNEL_0_2_BRIDGE_VERSION} for kernel 0.2.x`,
    ))
  }

  const database = new WorkspaceDatabase(dataDir)
  // 清掉历史遗留的「标记式」撤销设备。
  //
  // 撤销现在是直接删行，但在这之前每次撤销只打 `revoked_at` 标记，于是库越用越臃肿
  // —— 本机实测堆到 32 条，全是历史测试探针和早已弃用的旧手机，界面上就是一长串灰字。
  // 用户要求「已撤销的不显示，也自动从数据库中删除」，这里是后一半的落地。
  //
  // 幂等，放在启动时最省事：不必关心历史数据长什么样。
  try {
    const purged = database.purgeRevokedDevices()
    if (purged > 0) ctx.logger.info(`dsh-remote-bridge: purged ${purged} revoked device(s)`)
  } catch (error) {
    // 清理失败不该拦住插件启动 —— 它只是清理历史数据，不影响新功能。
    ctx.logger.warn(new Error(`dsh-remote-bridge: could not purge revoked devices: ${String(error)}`))
  }

  // 数据保留：把 `audit` / `idempotency` 两张**只增不删**的表收到阈值以内。
  //
  // 为什么放在启动时：它要处理的是「上次运行攒下来的量」，那批数据可能远超一次
  // 请求能承受的规模，混进请求路径只会让某一次请求莫名变慢。策略与理由见
  // `retention.ts` 的文件头（含「为什么不裁幂等记录的响应体」那条否决）。
  //
  // 端口缺席时它只记一条 warn 就返回 —— 清理任务缺席不该让插件起不来。
  runStartupRetention(database, ctx.logger)

  // 把 DSH 自己的工作区登记成一条授权根（不可删除，但可正常访问）。
  //
  // 为什么在启动时自动登记、而不是让用户手填：用户要的就是「默认指向当前 DSH 的
  // 工作目录」，而工作区路径**每个用户、每台机器都不一样**（DSH 用的是系统文档目录
  // 派生的 `<Documents>/deepseek-harness/default-workspace`）。手填等于让用户去猜一个
  // 他本来就不该知道的路径。`ensureBuiltinRoot` 幂等，所以每次启动无脑调一次即可。
  //
  // 拿不到工作区、或那个目录已经不存在，就什么都不做 —— 留一条指向虚空的授权根只会
  // 让手机浏览一路报错，比不显示更糟。
  // 这块快照留给 `/remote` 的「空根时再补一次」（issue #8）：apply 之后 ctx 上就读不到
  // workspaceRegistry 了，届时要重启登记只能靠这里抄下来的路径。
  const workspaceRoots = workspaceRootCandidates(ctx)
  await registerBuiltinWorkspaceRoot(ctx, database, workspaceRoots)
  const events = new WorkspaceEventBus()
  // Cloudflare 隧道管理器：进程状态全部收敛在这一个实例里，router 只当 HTTP 门面。
  // 二进制不随插件发布，需按需下载（见 cloudflared.ts），位置在 `dataDir/cloudflared-bin`。
  //
  // 它**必须先于 AuthService 创建**：管理面鉴权的判据 0 是「隧道在跑就整体关门」，
  // 而那条判据读的是这个实例的实时状态。所有请求都发生在 `remote.start()` 之后，
  // 那时实例一定已就绪；auth 里存的是闭包而不是快照，所以隧道后来启停也能跟上。
  //
  // `enabled` 是用户的开启偏好（落数据库），与进程是否在跑是两件事：会合服务只上报
  // 用户勾选过的通道，面板勾选框也读它；进程意外退出不会把用户的选择抹掉。
  const tunnels = new CloudflaredTunnelManager({
    read: () => database.getSetting('cloudflare.enabled') === 'true',
    write: (enabled) => { database.setSetting('cloudflare.enabled', enabled ? 'true' : 'false') },
  })
  // iroh（实验性第二条公网入口）：二进制路径可由 IROH_SERVE_BIN 覆盖，默认 dataDir/iroh-bin。
  // 设置落盘在 `dataDir/iroh-tunnel.json`；构造时就读出来，所以面板首帧就是真值。
  const iroh = new IrohTunnelManager(dataDir)
  // DevBridge（第三条公网入口）：CLI 子进程，设置落 `dataDir/devbridge-tunnel.json`。
  // host 指向隧道专用端口，管理面拓扑上不可达；凭据只认 CLI 本地登录态，不进桥。
  const devbridge = new DevBridgeTunnelManager(dataDir)
  // 判据 0 的输入是"任一隧道在跑"：三个 provider 并列，任何一个开着管理面都关门。
  const auth = new AuthService(database, {
    tunnelActive: () => tunnels.tunnelActive || iroh.tunnelActive || devbridge.tunnelActive,
  })
  const files = new FileService(database, event => events.emit(event))
  // Rebuild the pre-0.2 `apiProxy` facade over the 0.2.x host services so both
  // adapters keep the contract they were written against.
  //
  // 图片交接的首选落点是**会话工作目录**的 `.dsh-images/`（由 handoffRoots
  // 解析出会话 cwd），符合「产物放工作目录、别塞进 DSH 私有目录」；
  // 解析不出工作目录（冷会话 / cwd 不在任何授权根下）时，才退回
  // `<dataDir>/image-handoff` 这个 DSH 目录兜底 —— 无论如何不能让发消息失败。
  //
  // 三处都传**函数**而不是快照（2.2.5 起）：
  // - `handoffRoots`：设置页刚加完授权根，那张图就该落进新根；
  // - `handoffSubdir`：识图路径改完立即生效（设置面板写数据库，这里现读）；
  // - `imageHandoffDir`：兜底目录是常量，直接给值。
  const imageHandoffDir = path.join(dataDir, 'image-handoff')
  const handoffRootsOf = () => database.listRoots().map(root => ({ id: root.id, realPath: root.realPath }))
  let router!: ApiRouter
  // jobController 是**可选服务**（不在 inject 里 —— inject 是硬依赖，而它只在
  // 0.2.1 的 web profile 上存在；0.2.0-rc.2 上缺失时把插件整个挂掉是 CI 实锤过的回归）。
  // 用 reflect.get(name, false) 读：不需要 inject 声明，缺失时返回 undefined。
  // 缺失时干脆不挂 jobs —— 客户端会收到 404，而不是一个永远空的清单。
  const reflect = (ctx as { reflect?: { get?: (name: string, strict?: boolean) => unknown } }).reflect
  const jobControllerAvailable =
    reflect?.get !== undefined && reflect.get('jobController', false) !== undefined
  if (!jobControllerAvailable) {
    ctx.logger.warn(new Error('dsh-remote-bridge: jobController not provided by this kernel, background-job endpoints disabled'))
  }
  // 定时任务 / 官方语音走内核 typertGateway Remote（DSH 0.2.1-rc.2+ 才有）。
  // 同样是可选服务：reflect.get 取不到就不启用，WS 帧回结构化 unavailable 引导 REST。
  // 提到 RemoteApiServer 之前构造，是因为能力位要在构造时就能如实声明（见下）。
  const hostRemote = createHostRemoteServices(reflect)
  // DS Bot 只读面（issue IL2S3S）：DS Bot 可能晚于桥 apply 才注册 `dsBot` Remote，
  // 周期重探 hello 决定能力位发不发（同 kernelCatalog 的教训，不把空读钉成事实）。
  const dsBotSessions = new DsBotSessionIndex(() => hostRemote.services)
  const dsBotProbe = new DsBotProbe(
    () => hostRemote.services,
    15_000,
    available => dsBotSessions.applyAvailability(available),
  )
  const stopDsBotProbe = dsBotProbe.start()
  // 团队动作会话开关（team-mode-v1）：agentTeams Remote 可能晚于桥 apply 注册。
  // 唯一方法 setEnabled 是写操作，不能拿来探活；判据是 cordis 服务 agentTeams 在场
  // + （内核有 remotes 注册表时）该端点在 Remote 目录里 —— 注意它在 typert.remotes
  // 而不是 typert.local，拿 local catalog 判会永远探不到。每 15s 现读、不缓存。
  const agentTeamsProbe = new AgentTeamsProbe(() => agentTeamsRemoteAvailable(reflect))
  const stopAgentTeamsProbe = agentTeamsProbe.start()
  // 内核端点目录（issue #26 阶段 2）：登记表读得到什么就抄什么，**只读**。
  //
  // **必须惰性读**（issue #26 检修，真机实测）：本机 DSH 0.2.2-rc.4 上，桥的 apply
  // 早于各 `dsh-api-*` 插件注册 `@Remote` 端点，apply 期 `readTypertRegistry(...).local.list()`
  // 返回**空**。若在这里读一次并缓存，能力位永远不发（`kernel-endpoint-catalog-v1` /
  // `kernel-call-v1` 缺失）、`kernel/endpoint-unknown` 永远命中 —— 于是阶段 5 的整条
  // 通用调用面在真机上不可见，而单测里用假目录全绿，测不出来。
  //
  // 因此：读到空目录就**不缓存**，下次再读（第一次请求 / 第一条 WS 连接时登记表已就绪）。
  let kernelCatalogCache: KernelEndpointCatalog | undefined
  const resolveKernelCatalog = (): KernelEndpointCatalog => {
    if (kernelCatalogCache === undefined || kernelCatalogCache.endpoints.length === 0) {
      kernelCatalogCache = createKernelEndpointCatalog(readTypertRegistry(reflect))
    }
    return kernelCatalogCache
  }

  // 换源后的门面（issue #26 阶段 3a）：会话/工作区读侧走内核端点，所以网关必须在
  // 构造门面**之前**就绪。`services` 为 undefined 时不传 —— 门面退回进程内传输
  // （同一套端点语义，最后一跳直连宿主方法），会话读取不会因为可选服务缺席而整片 500。
  // 目录用 getter 惰性取（理由同上），门面每次调用时才落在这份目录上。
  const kernelGateway = hostRemote.services === undefined
    ? undefined
    : {
        caller: hostRemote.services,
        get catalog(): KernelEndpointCatalog {
          return resolveKernelCatalog()
        },
      }
  const apiProxy = createDsh02ApiProxy(ctx, {
    handoffRoots: handoffRootsOf,
    imageHandoffDir,
    handoffSubdir: () => readHandoffSubdir(database),
    ...(kernelGateway === undefined ? {} : { kernel: kernelGateway }),
  })
  // 交接图片的「只要位置」解析：REST 的两条字节读路由拿它 `createReadStream().pipe(res)`，
  // 一张 32 MiB 的交接图不再每请求占一份缓冲。守门条件与 `readHandoffImageFile` 是
  // 同一份（`resolveHandoffImageFile` 只解析、不读字节）。位置不外发 —— 它只挂在适配器
  // 内部，`api.sessions` 那个通用调用面上没有它。
  const chat = new DshChatAdapter(apiProxy, database, { agents: ctx.agents, commands: ctx.commands }, (sessionId, name) =>
    resolveHandoffImageFile(ctx, handoffRootsOf(), imageHandoffDir, readHandoffSubdir(database), sessionId, name),
    async () => {
      await dsBotSessions.ensureFresh()
      return dsBotSessions.snapshot()
    })
  const settings = new DshSettingsAdapter(apiProxy, {
    writeNamespaces: config.settingsWriteNamespaces ?? [],
    allowPrivateProviderHosts: config.allowPrivateProviderHosts ?? [],
  })
  // 宿主服务注入面探针：在 apply 期间（cordis 注入属性仍可读）采集一份快照。
  //
  // 为什么必须在这里采、不能留到 HTTP 回调里：注入属性是有生命周期的惰性访问器，
  // apply 一结束再读会抛 `cannot get property "x" without inject`。2.0.1 正是
  // 把 attachments 的读取留到回调里，导致整个插件激活失败（见 host-service-probe.ts 头注释）。
  //
  // 采集失败不该拦住插件启动 —— 它只是观测。启动期把探针打成日志，
  // 这样即使没人去请求那个端点，「注入了几个服务」也会出现在 DSH 日志里。
  let hostServiceReport: HostServiceReport | undefined
  try {
    hostServiceReport = probeHostServices(ctx, PLUGIN_VERSION)
    const { injectedAvailable, injectedTotal, injectedMissing } = hostServiceReport.summary
    const detail = injectedMissing.length === 0 ? '' : `，缺失：${injectedMissing.join(', ')}`
    ctx.logger.info(`dsh-remote-bridge: host services ${injectedAvailable}/${injectedTotal} 可注入${detail}`)
    if (hostServiceReport.summary.observedAvailable.length > 0) {
      ctx.logger.info(`dsh-remote-bridge: 观测到可用但未 inject 的服务：${hostServiceReport.summary.observedAvailable.join(', ')}`)
    }
  } catch (error) {
    ctx.logger.warn(new Error(`dsh-remote-bridge: host service probe failed: ${String(error)}`))
  }
  // 后台任务 adapter：REST 与 WS 共用同一份（两条协议面的授权/错误语义因此一致）。
  // 此前只在 ApiRouter 里内联构造；现在提前到 attachMobileHostServices 之前。
  const jobs = jobControllerAvailable && reflect?.get
    ? new JobAdapter({ jobController: reflect.get('jobController', false) as never })
    : undefined
  // 工作区变更服务（issue IKZX7G）：内核可选服务 workspaceChanges，
  // 不进 inject（随内核 dsh-remote-bridge-changes 插件提供，缺失时帧回
  // workspace-changes-unavailable）。结构面只需 summary/diff 两个方法。
  const workspaceChanges = reflect?.get?.('workspaceChanges', false) as WorkspaceChangesService | undefined
  // 会话已读/未读（issue IL2FG6）：内核 0.3.0-rc.1 起提供 `sessionStatus` 可选服务。
  // 不进 inject（在 0.2.x 上它根本不存在，硬依赖会让整个插件不激活）；缺席时
  // `session-read-v1` 被剔除，subscribe 回 `session-read-end {reason:'unavailable'}`。
  // 能力位**不在这里采快照**：apply 期注册表可能还没就绪，见 `setCapabilityResolver` 那段。
  // 设备工具 broker（issue IKZX7G）：设备侧连接器注册与工具调用的中转。
  //
  // 设备权限落库在 `device_tool_permissions` 表（7 模块布尔），经 DevicesTable 适配成
  // broker 需要的 registry 接口。**手机的授权是持续授权**：手机端 register 时带
  // permissionChanges 补丁，桥侧校验后落库，撤权即刻生效（changed() 取消在途调用）。
  const deviceToolRegistry = {
    list: () => database.listDevices().map(device => ({
      id: device.id,
      permissions: database.getToolPermissions(device.id),
    })),
    setPermissions: (deviceId: string, patch: Record<string, boolean>) => {
      database.setToolPermissions(deviceId, patch, { requestId: 'device-tool-permissions' })
      // 权限变了：在途调用按网关语义取消，并给手机推一帧权限同步。
      deviceTools?.changed(deviceId)
    },
  }
  let deviceTools: DeviceToolBroker | undefined
  // phone_* 工具面：需要内核 tools registry（可选服务）。缺席时**不注册工具、
  // 也不声明 device-tools-v1** —— 声称一个没人能调的工具面比没有更糟。
  const phoneToolRegistry = reflect?.get?.('tools', false) as
    | Parameters<typeof createPhoneTools>[0]['registry']
    | undefined
  const phoneAttachments = reflect?.get?.('attachments', false) as
    | Parameters<typeof createPhoneTools>[0]['attachments']
    | undefined
  const capabilities = {
    jobs: jobControllerAvailable,
    // `chat-schedules-v1` 随 typertGateway Remote 同生死（DSH 0.2.2 起 create/edit
    // 都在远程面上，宿主 ctx.schedule 端口不再需要）。
    schedule: hostRemote.services !== undefined,
    // `speech-transcription-v1` 只在网关整体缺失时剔除 —— 内核没装语音包时
    // `GET …/catalog` 仍回 200 `{available:false,reason}`，客户端要能区分
    // 「支持但本机没配」与「不支持」。理由写在 `capabilities.ts`。
    speech: hostRemote.services !== undefined,
    // 内核端点目录 / 通用调用面**不在这里**：目录要到登记表装好才读得到，
    // 放进构造期快照会让这两位永远缺失（真机实测，见 resolveKernelCatalog）。
    // 它们走 `capabilityResolver`，每次 `connection.ready` 现算。
    // 设备工具面（issue IKZX7G）：随内核 tools registry 缺席而剔除。
    phoneTools: phoneToolRegistry !== undefined,
    // 工作区变更面：随内核 workspaceChanges 可选服务缺席而剔除。
    workspaceChanges: workspaceChanges !== undefined,
  }
  if (phoneToolRegistry !== undefined) {
    deviceTools = createDeviceToolBroker({ registry: deviceToolRegistry })
  }
  // phone_* 工具注册：工具面是**模型可见**的东西，注册失败必须能被看见，
  // 所以这里跟 /tunnel 工具同样走 ctx.effect（失败只降级，不让 apply 抛错）。
  let phoneTools: PhoneToolsHandle | undefined
  // 消息来源登记簿（issue IL00L0）：手机发消息 → 记会话 → 设备；
  // `phone_*` 工具据此隐式选设备，模型不必显式给 deviceId。
  const phoneSources = new PhoneRequestSources()
  if (phoneToolRegistry !== undefined && deviceTools !== undefined) {
    // `photos.select` 的兜底存图：内核附件服务缺席时用（attachments 是可选服务）。
    const photoStore: PhonePhotoStoreOptions = {
      resolveSessionDir: async (sessionId: string) => {
        try {
          const list = await ctx.sessionController.list({}, timeoutSignal(SESSION_DIR_LOOKUP_TIMEOUT_MS))
          const item = (list.items as readonly { sessionId?: unknown; cwd?: unknown }[] | undefined)
            ?.find(entry => entry.sessionId === sessionId)
          const cwd = typeof item?.cwd === 'string' ? item.cwd : undefined
          if (cwd === undefined) return undefined
          for (const root of database.listRoots()) {
            const relative = wireRelative(root.realPath, cwd)
            if (relative !== undefined) return path.join(root.realPath, relative)
          }
          return undefined
        } catch {
          return undefined
        }
      },
      fallbackDir: imageHandoffDir,
      subdir: readHandoffSubdir(database),
    }
    try {
      ctx.effect(
        () => {
          const handle = createPhoneTools({
            registry: phoneToolRegistry,
            broker: deviceTools as DeviceToolBroker,
            ...(phoneAttachments === undefined ? {} : { attachments: phoneAttachments }),
            savePhonePhoto: (sessionId, data, mediaType, name) =>
              savePhonePhoto(photoStore, sessionId, data, mediaType, name),
            permissionsOf: (deviceId: string) => database.getToolPermissions(deviceId),
            originOf: (sessionId: string) => phoneSources.originOf(sessionId),
          })
          return () => handle.dispose()
        },
        'dsh-remote-bridge phone_* tools',
      )
    } catch (error) {
      ctx.logger.warn(new Error(`dsh-remote-bridge: phone_* tool registration failed (ignored): ${String(error)}`))
    }
  }
  const remote = new RemoteApiServer({
    port,
    remoteHost,
    database,
    auth,
    chat,
    events,
    handle: (req, res) => router.handle(req, res),
    // 能力位必须与**这台进程真的能提供什么**一致：`jobController` 缺席时
    // 三个 jobs 端点根本没挂（路由 404），此时仍然向客户端宣告 `job-list-v1`
    // 等于让它去打一个必然失败的端点 —— 而这正是能力位要消灭的那种
    // 「静默少一个功能」。过滤规则与理由见 `capabilities.ts` 的
    // `CAPABILITY_REQUIREMENTS`。
    capabilities,
    dsBotSessions,
    ...(config.dsBotAutoGrantAllRoots === undefined ? {} : { dsBotAutoGrantAllRoots: config.dsBotAutoGrantAllRoots }),
    // 单帧上限从配置一路传下来：`ws` 的 `maxPayload` 只在构造期能设。
    // 超限由 server.ts 接管：`/ws/mobile` 先补 `FRAME_TOO_LARGE` error 帧再 close(1009)，
    // 两条通道的 close reason 都带码与生效上限。校验在上面 apply 入口。
    maxPayloadBytes,
  })
  // /ws/mobile 的全局模型目录 / providers / 文件浏览需要 settings 与 files 适配器，
  // 它们在此刻才构造完成（晚于 RemoteApiServer），通过 setter 注入避免构造顺序环。
  // `maxUploadBytes` 与 REST `PUT /roots/{id}/content` 共用同一份配置：`file-write`
  // 帧不能有第二个上限（同一能力两个上限 = 客户端只能按小的那个猜）。
  remote.attachMobileHostServices({
    settings,
    files,
    ...(hostServiceReport === undefined ? {} : { hostServiceReport: () => hostServiceReport }),
    maxUploadBytes,
    ...(jobs === undefined ? {} : { jobs }),
    ...(workspaceChanges === undefined ? {} : { workspaceChanges }),
    ...(deviceTools === undefined ? {} : { deviceTools }),
    // 插件设置命名空间的写侧（issue IL00L0）：复用桥既有的命名空间写入路径，
    // 所以这里直接把 settings adapter 的那一个方法递下去，不另写一套校验。
    pluginSettings: {
      mutateNamespace: (ns, ops, expectedRevision) =>
        settings.mutateNamespace(ns, ops, expectedRevision),
    },
    phoneSources,
  })
  remote.attachMobileRemoteServices(hostRemote.services, resolveKernelCatalog)
  // 插件更新进度（issue IL00L0）：内核 `plugin-manager/update-state` 事件只带
  // requestId，归属由 ws 层按 requestId 判定 —— 谁发起的更新谁收进度。
  // 订阅失败只降级（没有进度帧而已），不能让 apply 抛错把整个插件拆掉。
  try {
    const disposeUpdateState = ctx.on('plugin-manager/update-state', (...args: unknown[]) => {
      const progress = args[0] as { requestId?: unknown; step?: unknown } | undefined
      if (typeof progress?.requestId !== 'string' || typeof progress?.step !== 'string') return
      remote.forwardPluginUpdateState(progress.requestId, progress.step)
    })
    ctx.effect(() => disposeUpdateState, 'dsh-remote-bridge plugin update state relay')
  } catch (error) {
    ctx.logger.warn(
      new Error(`dsh-remote-bridge: plugin update state relay failed (ignored): ${String(error)}`),
    )
  }
  // 会合服务：把当前可达地址加密后上报到公开 Gitee 文件，App 扫码后凭仓库坐标 + 房间密钥
  // 自动跟随地址（隧道重启也不用手动重配）。账号令牌只在本机 SQLite，密码不落盘。
  // 会合设备 id 按「机器名 + 桥监听端口」确定性派生（issue IL3GQE）：同一台机器同一个
  // 端口永远落在同一个 hosts/<hash>.json，重装/清 setting 后不再多出一份清单。
  // 换端口即视作另一个桥实例，保留同账号多桥各占一份的隔离语义。
  // 不再从 setting 读旧随机值——那正是同机多份的根因；写回仅供观测。
  const rendezvousDeviceKey = 'rendezvous.deviceId'
  const rendezvousDeviceId = stableDeviceId(hostname(), port)
  if (database.getSetting(rendezvousDeviceKey) !== rendezvousDeviceId) database.setSetting(rendezvousDeviceKey, rendezvousDeviceId)
  const cloudflaredBinDir = path.join(dataDir, 'cloudflared-bin')
  // 会合模式默认拉起隧道：只报局域网/IPv6 时，手机在外网未必连得上。
  // 复用 /manage/cloudflare 同一条下载 + startQuick 路径，失败只记在服务状态里。
  // 会合模式默认开远程访问：只绑回环时局域网/IPv6 地址手机连不上，
  // 而 IPv6 直连通常比绕隧道快。enable 是异步 rebind，这里轮询到生效或超时。
  const ensureRendezvousRemoteAccess = async (): Promise<void> => {
    if (remote.status().remoteEnabled) return
    remote.enable(
      database.listRoots().map(root => root.id),
    )
    for (let i = 0; i < 50; i += 1) {
      if (remote.status().remoteEnabled) return
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    throw new Error('开启远程访问超时：请稍后在手机设置里手动开启')
  }
  const ensureRendezvousTunnel = async (): Promise<void> => {
    // 用户没勾「启用 Cloudflare 隧道」时**不替他把隧道开起来**：会合服务只负责上报
    // 已开启的通道，不能因为登录 / 上报动作顺手把公网口子打开。
    if (!tunnels.publicState.enabled) return
    if (tunnels.publicState.running) return
    const exe = await ensureCloudflared(cloudflaredBinDir, activity => { tunnels.reportActivity(activity) })
    const status = remote.status()
    await tunnels.startQuick(exe, status.tunnelPort ?? 0)
  }
  // 两个隧道都开时，会合必须把 iroh 也上报：iroh 的 ticket 异步就绪，光靠启动期的
  // onStatus 补发不够 —— 用户可能在隧道停掉/启动失败后重新打开会合，或会合先于
  // iroh 拉起。这里只确保「用户已勾选启用」的 iroh 真的跑起来，没勾选绝不偷偷开。
  const ensureRendezvousIroh = async (): Promise<void> => {
    if (!iroh.publicState.enabled || iroh.publicState.running) return
    const port = remote.status().tunnelPort ?? 0
    if (port <= 0) throw new Error('隧道专用端口尚未监听')
    await iroh.start(port)
  }
  /** 桥重启后恢复「用户勾选开启」的通道；失败只记日志，不动落盘偏好。 */
  const restoreEnabledTunnels = async (): Promise<void> => {
    const port = remote.status().tunnelPort ?? 0
    // 会合服务开着时由 `ensureReachable()` 负责拉起 Cloudflare（它同拍执行、也读同一个
    // enabled 偏好），这里跳过避免两个 startQuick 撞「already running」刷假警告。
    const cloudflareHandledByRendezvous = rendezvous.status().enabled
    if (!cloudflareHandledByRendezvous && tunnels.publicState.enabled && !tunnels.publicState.running) {
      try {
        if (port <= 0) throw new Error('隧道专用端口尚未监听')
        const exe = await ensureCloudflared(cloudflaredBinDir, activity => { tunnels.reportActivity(activity) })
        await tunnels.startQuick(exe, port)
      } catch (error) {
        ctx.logger.warn(new Error(`dsh-remote-bridge: 恢复 Cloudflare 隧道失败（偏好保持开启）：${String(error)}`))
      }
    }
    if (!cloudflareHandledByRendezvous && iroh.publicState.enabled && !iroh.publicState.running) {
      try {
        if (port <= 0) throw new Error('隧道专用端口尚未监听')
        await iroh.start(port)
      } catch (error) {
        ctx.logger.warn(new Error(`dsh-remote-bridge: 恢复 iroh 隧道失败（偏好保持开启）：${String(error)}`))
      }
    }
    // DevBridge 不受会合的 ensureReachable 管辖，独立恢复已勾选的通道。
    if (devbridge.publicState.enabled && !devbridge.publicState.running) {
      try {
        if (port <= 0) throw new Error('隧道专用端口尚未监听')
        await devbridge.start(port)
      } catch (error) {
        ctx.logger.warn(new Error(`dsh-remote-bridge: 恢复 DevBridge 隧道失败（偏好保持开启）：${String(error)}`))
      }
    }
  }
  const rendezvous = new RendezvousService({
    database,
    deviceId: rendezvousDeviceId,
    deviceName: defaultDisplayName(),
    ensureTunnel: ensureRendezvousTunnel,
    ensureIroh: ensureRendezvousIroh,
    ensureRemoteAccess: ensureRendezvousRemoteAccess,
    // iroh 也是「一条能到桥的路」：开好并拿到 ticket 就随地址一起上报，
    // 客户端一次拉取就能同时拿到地址与隧道。没开/没 ticket 时返回 null。
    readIroh: () => {
      const state = iroh.publicState
      // 只上报用户勾选开启的通道；`running` 已隐含 `enabled`（服务端 start 要求先启用），
      // 这里仍显式判一次，避免以后有人放宽 start 的前置条件时悄悄改变上报口径。
      if (!state.enabled || !state.running || state.ticket === null) return null
      return {
        ticket: state.ticket,
        relayMode: state.relayMode,
        ...(state.relayUrl === undefined || state.relayUrl === '' ? {} : { relayUrl: state.relayUrl }),
      }
    },
    // 远程访问没开时主 listener 只绑回环：局域网/IPv6 地址发出去也连不上，
    // 只报隧道地址（隧道转发的是独立数据端口，不受主 listener 绑定影响）。
    // 「按开启情况提交」：只有用户勾选开启的通道才进载荷（见 addresses.ts 的规则）。
    resolveAddresses: (scope) => {
      const status = remote.status()
      const cf = tunnels.publicState
      const db = devbridge.publicState
      return rendezvousAddresses({
        remote: { remoteEnabled: status.remoteEnabled, port: status.port, host: status.host },
        cloudflare: { enabled: cf.enabled, url: cf.url },
        devbridge: { enabled: db.enabled, url: db.url },
        scope,
      })
    },
  })
  rendezvous.start()
  // 隧道地址一出现就补一次发布；失败只记在服务状态里，不碰隧道本身。
  const disposeRendezvousTunnel = tunnels.onStatus(() => {
    if (!rendezvous.status().enabled) return
    void rendezvous.publish().catch(() => {})
  })
  // iroh 的 ticket 是异步就绪的（serve 起来要几秒才打印），拿到后再补一次发布，
  // 否则会合点里会一直缺隧道那一条。
  const disposeRendezvousIroh = iroh.onStatus(() => {
    if (!rendezvous.status().enabled) return
    void rendezvous.publish().catch(() => {})
  })
  // DevBridge 的 URL 是 host 起来后才打印的，拿到后同样补一次发布。
  const disposeRendezvousDevbridge = devbridge.onStatus(() => {
    if (!rendezvous.status().enabled) return
    void rendezvous.publish().catch(() => {})
  })

  // 每次 `connection.ready` 现算的能力位：构造期快照会把「apply 时还没注册的服务」
  // 永久钉成缺失（真机实测，见上面 `resolveKernelCatalog` 的注释）。
  //
  // 会话已读（issue IL2FG6）为什么也放这里：它是**可选服务**，而且只有服务还不够 ——
  // 帧要通过 `typertGateway` 的远程句柄落到内核，句柄缺席（`hostRemote.services`
  // undefined）时位发了也每帧必 `unavailable`。两个条件都满足才算这面可用。
  // `sessionStatus` 是可选服务，所以 `reflect.get` 必须带默认值（不抛）。
  remote.setCapabilityResolver(() => ({
    ...kernelCapabilityFlags(resolveKernelCatalog()),
    sessionRead: reflect?.get?.('sessionStatus', false) !== undefined && hostRemote.services !== undefined,
    dsBot: hostRemote.services !== undefined && dsBotProbe.available,
    // 写帧要经 typertGateway 的 owner 句柄，且内核必须真的注册了 agentTeams Remote。
    agentTeams: hostRemote.services !== undefined && agentTeamsProbe.available,
  }))
  router = new ApiRouter({
    database,
    auth,
    files,
    chat,
    settings,
    remote,
    tunnels,
    iroh,
    devbridge,
    rendezvous,
    cloudflaredBinDir,
    // 空根时现场补一次工作区根（issue #8）：启动那次可能还没工作区可登记。
    ensureWorkspaceRoot: () => registerBuiltinWorkspaceRoot(ctx, database, workspaceRoots),
    // 设备工具权限改动后：取消该设备在途的调用并给手机推一帧权限同步（issue IL00L0）。
    onDeviceToolPermissionsChanged: (deviceId) => { deviceTools?.changed(deviceId) },
    maxUploadBytes,
    imageFallbackDir: imageHandoffDir,
    ...(hostRemote.services === undefined ? {} : { hostRemote: hostRemote.services }),
    ...(jobs === undefined ? {} : { jobs }),
  })

  try {
    await remote.start()
  } catch (error) {
    database.close()
    throw error
  }
  // 重启后会合配置仍开着：补一次「拉隧道 + 重发地址」，否则隧道不启动、
  // 发出去的还是不可达地址。失败只记在服务状态里，不影响桥启动。
  void rendezvous.ensureReachable().catch(() => {})
  // 用户勾选「开启」的通道，桥重启后默认跟着起来（2026-12-10 用户口径：
  // 「选择那个开启就默认要启动那个」）。放在 remote.start() 之后：隧道专用端口
  // 此时已在监听，startQuick/iroh.start 才有转发目标。
  //
  // 不 await：首次可能要下载 cloudflared / iroh-serve（几十秒），apply 不能被它拖住；
  // 失败只写日志、**不改偏好** —— 勾选框记录的是用户的选择，不是这一次启动的成败。
  void restoreEnabledTunnels().catch(() => {})
  // 只读图片路由：WebUI 的 `<img>` 用不了带鉴权的 REST（浏览器不给 `<img>` 加请求头），
  // 所以它在 `/plugin/dsh-remote-bridge/raw` 上按「回环 + 同源 + 裸文件名 + 字节自证」服务。
  // 取图实现直接复用交接读盘那一份，目录由宿主按会话推出 —— 客户端连目录都递不进来。
  const imageRoute = createImageRouteHandler({
    read: (sessionId, name) =>
      readHandoffImageFile(ctx, handoffRootsOf(), imageHandoffDir, readHandoffSubdir(database), sessionId, name),
  })
  const disposeEmbedded = attachEmbeddedRoutes(ctx.webServer, router, remote, [
    { kind: 'prefix', path: IMAGE_ROUTE, handler: imageRoute },
  ])
  // `/tunnel` 自 2026-12-10 起并进 `/remote tunnel`（用户定：`/` 命令不增加，用功能后缀）。
  // 单条命令的注册在下面 `/remote` 那段完成；`open_tunnel_config` 工具保留独立入口，
  // 因为 IM 插件的斜杠命令表是封闭的，IM 里只有工具能触发。
  const tunnelDeps = {
    openTunnel: (scope: CandidateScope) => router.openTunnelForCommand(scope),
    logger: {
      info: (message: string) => ctx.logger.info(message),
      warn: (error: Error) => ctx.logger.warn(error),
    },
  }
  // 同一件事的第二个入口：**工具**。IM 插件的斜杠命令表是封闭的（只有内置 31 条 +
  // `/compact` `/clear` `/permission` 三条委派宿主，没有通用派发），所以 IM 里发 `/tunnel`
  // 到不了命令处理函数；用户用自然语言说「帮我开隧道」时，智能体调这个工具即可。
  // `tools` 不在 inject 里（硬依赖会让插件在其他构建上整个起不来），缺了就不注册。
  let toolsService: unknown
  try {
    toolsService = reflect?.get?.('tools', false)
  } catch {
    toolsService = undefined
  }
  if (toolsService !== undefined) {
    try {
      ctx.effect(
        () => registerTunnelTool(toolsService as unknown as TunnelToolRegistry, tunnelDeps),
        'dsh-remote-bridge open_tunnel_config tool',
      )
    } catch (error) {
      ctx.logger.warn(new Error(`dsh-remote-bridge: open_tunnel_config registration failed (ignored): ${String(error)}`))
    }
  }
  // `/remote`（issue #4）：不开 WebUI 也能开远程访问、取配对码。
  // 写操作放在**命令/工具**里而不是 dsh-Go 面板里，理由见 remote-command.ts 头注释：
  // 命令跑在用户自己的会话里（能发话的人本来就能在这台机器上执行命令），而 dsh-Go 的
  // invoke 面没有身份判据。注册失败与 `/tunnel` 同样只降级、不让 apply 抛错。
  try {
    ctx.effect(
      () => registerRemoteCommand(ctx.commands as unknown as RemoteCommandRegistry, {
        openRemote: scope => router.openRemoteForCommand(scope),
        closeRemote: () => router.closeRemoteForCommand(),
        openTunnel: tunnelDeps.openTunnel,
        irohStatus: () => iroh.publicState,
        logger: {
          info: (message) => ctx.logger.info(message),
          warn: (error) => ctx.logger.warn(error),
        },
      }),
      `dsh-remote-bridge /${REMOTE_COMMAND_NAME} command`,
    )
  } catch (error) {
    ctx.logger.warn(new Error(`dsh-remote-bridge: /${REMOTE_COMMAND_NAME} command registration failed (ignored): ${String(error)}`))
  }
  if (toolsService !== undefined) {
    try {
      ctx.effect(
        () => registerRemoteTool(toolsService as unknown as RemoteToolRegistry, {
          openRemote: scope => router.openRemoteForCommand(scope),
          closeRemote: () => router.closeRemoteForCommand(),
          logger: {
            info: (message) => ctx.logger.info(message),
            warn: (error) => ctx.logger.warn(error),
          },
        }),
        `dsh-remote-bridge ${REMOTE_TOOL_NAME} tool`,
      )
    } catch (error) {
      ctx.logger.warn(new Error(`dsh-remote-bridge: ${REMOTE_TOOL_NAME} registration failed (ignored): ${String(error)}`))
    }
  }
  // 客户端环境简报（`X-DSH-Client`）：注册为内核 runtime-context，由 systemPrompt.context 注入。
  // 动态 inject（不进静态 inject，理由见 client-brief.ts 的 attachClientBriefContext 注释）。
  // 注册失败只 warn，不影响主功能；没有 cordis 注入器时静默跳过。
  attachClientBriefContext(ctx as unknown as ClientBriefHost, ctx.logger)
  // dsh-Go 的原生界面（只读「接入」面板 + 状态条）。三层静默失败：宿主没有注入器、
  // 没装 dsh-go 桥接、桥接拒绝注册 —— 都不该影响本插件的主功能，细节见 dsh-go-panel.ts。
  // 面板读的是已有实例（server.status / tunnels.publicState / database），不新增任何状态。
  try {
    attachDshGoPanel(ctx, {
      status: () => remote.status(),
      tunnel: () => tunnels.publicState,
      roots: () => database.listRoots().length,
      devices: () => database.listDevices(),
      // 面板里唯一的写操作（issue #7）：与 `/remote` 同一个函数、同一份权限与审计，
      // 只是把 `via` 换成 `dsh-go-panel`，好让审计里看得出是面板点的。
      openRemote: scope => router.openRemoteForCommand(scope, 'dsh-go-panel'),
    }, ctx.logger)
  } catch (error) {
    ctx.logger.warn(new Error(`dsh-remote-bridge: dsh-Go panel attach failed (ignored): ${String(error)}`))
  }
  ctx.effect(() => async () => {
    disposeRendezvousTunnel()
    disposeRendezvousIroh()
    disposeRendezvousDevbridge()
    devbridge.stop()
    rendezvous.stop()
    disposeEmbedded()
    await remote.stop()
    await router.dispose()
    await hostRemote.dispose()
    stopDsBotProbe()
    stopAgentTeamsProbe()
    database.close()
  }, 'dsh-remote-bridge lifecycle')
  const status = remote.status()
  ctx.logger.info(`dsh-remote-bridge v${PLUGIN_VERSION}: ${status.host}:${status.port} (${status.remoteEnabled ? 'remote enabled' : 'loopback only'})`)
}

export default apply

/**
 * 一条「可能的工作区根」候选：apply 期间抄下来的路径 + 标签。
 *
 * 为什么要抄：cordis 的注入属性（`ctx.workspaceRegistry`）只在 apply 期间可读，
 * 而 `/remote` / dsh-Go 面板要等到命令执行时才可能再补登记一次（issue #8）。
 */
interface WorkspaceRootCandidate {
  path: string
  title: string
}

/** 抄一份工作区候选（apply 期间调用；注册表抛错只会少一条默认根，不影响启动）。 */
function workspaceRootCandidates(ctx: HostContext): WorkspaceRootCandidate[] {
  try {
    const seen = new Set<string>()
    const candidates: WorkspaceRootCandidate[] = []
    for (const workspace of ctx.workspaceRegistry.list()) {
      const path = workspaceMainDirectory(ctx.workspaceRegistry, workspace)?.trim()
      if (path === undefined || path === '' || seen.has(path)) continue
      seen.add(path)
      candidates.push({ path, title: workspace.title?.trim() || 'DSH 工作区' })
    }
    return candidates
  } catch (error) {
    ctx.logger.warn(new Error(`dsh-remote-bridge: could not read the workspace registry: ${String(error)}`))
    return []
  }
}

/**
 * 登记「DSH 工作区」为内置授权根。
 *
 * 取 `ctx.workspaceRegistry.list()` 的**第一个**工作区（用户明确要「只显示第一个」），
 * 登记成一条 `builtin` 根 —— 或者，按传进来的候选快照逐个登记（issue #8：`/remote`
 * 发现库里一条根都没有时会拿这份快照再试一次）。
 *
 * 四个必须静默失败的情形 —— 插件启动不该因为一个「锦上添花的默认根」而整个起不来：
 *
 * - 没有工作区（用户从没建过）：什么都不做；
 * - 第一个工作区的路径已经不存在（用户把它删了）：什么都不做，否则留下一条指向虚空的
 *   授权根，手机浏览时一路报错，比不显示更糟；
 * - 注册表自己抛了：同上，记一条 warn 就走。
 *
 * 目录存在性用 `stat` 判，且必须是**目录**而不是文件 —— `canonicalRoot` 之后如果指向一个
 * 普通文件，后续列目录会一路报错。
 */
async function registerBuiltinWorkspaceRoot(
  ctx: HostContext,
  database: WorkspaceDatabase,
  candidates?: readonly WorkspaceRootCandidate[],
): Promise<void> {
  try {
    let targets: readonly WorkspaceRootCandidate[]
    if (candidates === undefined) {
      const workspace = ctx.workspaceRegistry.list()[0]
      if (workspace === undefined) return
      const target = workspaceMainDirectory(ctx.workspaceRegistry, workspace)?.trim()
      if (target === undefined || target === '') return
      targets = [{ path: target, title: workspace.title?.trim() || 'DSH 工作区' }]
    } else {
      targets = candidates
    }
    for (const candidate of targets) {
      try {
        const info = await stat(candidate.path)
        if (!info.isDirectory()) continue
        const root = await database.ensureBuiltinRoot(candidate.path, candidate.title)
        if (root !== undefined) {
          ctx.logger.info(`dsh-remote-bridge: registered the DSH workspace as a built-in root: ${root.realPath}`)
        }
      } catch (error) {
        // 单条候选失败（路径被删、权限不足）不该连累其它候选。
        ctx.logger.warn(new Error(`dsh-remote-bridge: skipped a workspace root candidate: ${String(error)}`))
      }
    }
  } catch (error) {
    ctx.logger.warn(new Error(`dsh-remote-bridge: could not register the DSH workspace root: ${String(error)}`))
  }
}
