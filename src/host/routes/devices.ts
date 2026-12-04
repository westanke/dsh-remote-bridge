// 设备自省与管理路由块 —— 从 router.ts 纯搬移（issue #3）。
import { candidateUrlsFor } from '../config-text.ts'
import { ApiError } from '../errors.ts'
import { buildConfigText, ensureTunnelUrl } from './cloudflare.ts'
import { readJson, sendJson, validateScopes, validateStringArray, optionalInteger, decodePathSegment, readCandidateScopeField, audit, type ApiRouteCtx, type RouteCtx } from './shared.ts'
import { MODULES as DEVICE_TOOL_MODULES } from '../device-tool-validation.ts'
import { tailscaleAddresses, tailscaleUrls } from '../tailscale-addresses.ts'
import { WS_PATH } from '../ws-protocol.ts'

// deviceSelf：/api/v1/devices/self（原 router.ts dispatch 块，issue #3 纯搬移）
export async function deviceSelf(ctx: ApiRouteCtx): Promise<boolean> {
  const { method, pathname, principal, req, res, url, requestId, options, bff } = ctx

  if (method === 'GET' && pathname === '/api/v1/devices/self') {
    if (principal.kind === 'admin') {
      sendJson(res, 200, { id: principal.id, name: 'Local administrator', scopes: [...principal.scopes], rootIds: 'all' })
    } else {
      // platform / model 从库里读：`principal` 是认证那一刻的快照，而身份是在
      // 认证路径上**顺带**探测入库的（见 `auth.ts` 的 `recordIdentity`），
      // 这里补一次读才能让客户端第一次请求就看到自己的平台与型号。
      // `getActiveDevice` 不刷新 last_seen_at —— 那是 `authenticate` 的事，
      // 在这里重复刷会把「最后使用时间」的含义变成「最后一次问自己是谁」。
      const stored = options.database.getActiveDevice(principal.id)
      sendJson(res, 200, {
        id: principal.id,
        name: principal.name,
        scopes: [...principal.scopes],
        rootIds: [...principal.rootIds],
        ...(stored?.platform === undefined ? {} : { platform: stored.platform }),
        ...(stored?.model === undefined ? {} : { model: stored.model }),
        ...(stored?.nameSource === undefined ? {} : { nameSource: stored.nameSource }),
        // 这台设备是否被「授权全部路径」（逐设备授权位，见 all-paths.ts）。
        allowAllPaths: stored?.allowAllPaths === true,
      })
    }
    return true
  }
  return false
}


// manageStatus：/manage/status（原 router.ts dispatch 块，issue #3 纯搬移）
export async function manageStatus(ctx: RouteCtx): Promise<boolean> {
  const { method, pathname, req, res, url, requestId, options } = ctx
  if (method === 'GET' && pathname === '/manage/status') {
    const operationId = url.searchParams.get('operationId') ?? undefined
    const status = options.remote.status(operationId)
    sendJson(res, 200, {
      ...status,
      roots: options.database.listRoots(),
      devices: options.database.listDevices(),
      // Tailscale 身份（对齐网关 `/mgw/status` 的 `tailscale` 字段）。
      //
      // 候选地址表早就把 100.64/10 归成「虚拟网」，但那只回答「哪些地址可能能连」；
      // 这里回答的是另一件事：**这台机器在 tailnet 里吗、走哪个接口**。
      //
      // 口径上只报告事实：接口地址存在 ≠ 已登录 tailnet ≠ 手机能连。
      // 真正的可用性由客户端探活决定（与候选表的既有口径一致）。
      tailscale: tailscaleStatus(status),
    })
    return true
  }
  return false
}


// manageDevicesAndAccess：/manage/devices, /manage/devices/prune, /manage/pairings, /manage/config/text, /manage/remote/enable, /manage/remote/disable, /manage/remote/listener, /manage/audit（原 router.ts dispatch 块，issue #3 纯搬移）
export async function manageDevicesAndAccess(ctx: RouteCtx): Promise<boolean> {
  const { method, pathname, req, res, url, requestId, options } = ctx
  if (method === 'GET' && pathname === '/manage/devices') {
    sendJson(res, 200, { items: options.database.listDevices() })
    return true
  }

  // 一键清理「N 天没动过」的设备。放在 `/manage/devices` 的**精确路径**上，
  // 不放进 `/manage/devices/:id` 通配里 —— 后者会把 `prune` 当成设备 id 去解析。
  if (method === 'POST' && pathname === '/manage/devices/prune') {
    const body = await readJson(req, 64_000) as Record<string, unknown>
    const raw = body.olderThanDays
    if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw) || raw < 1 || raw > 3650) {
      throw new ApiError(400, 'INVALID_OLDER_THAN_DAYS', 'olderThanDays must be an integer between 1 and 3650.')
    }
    // 不传 keepDeviceId：管理面是回环管理员，本身不是设备；而任何**正在用**的设备
    // 每次认证都会刷新 last_seen_at，因此在 N>=1 天的口径下天然不会被误删。
    const pruned = options.database.pruneInactiveDevices(raw, { requestId })
    sendJson(res, 200, { pruned })
    return true
  }

  // 设备工具权限（issue IL00L0）：网关的 `/mgw/devices/<id>/permissions` 对应面。
  //
  // 为什么要有这个端点：设备工具的**模块级授权**（日历/提醒/位置/相册/音乐/健康/闹钟）
  // 落库在 `device_tool_permissions` 表，手机端只能**请求**授权（permissionChanges 补丁），
  // 真正「谁被允许读哪些手机数据」的裁决权在桌面端。缺了这个端点，授权只能靠手机自己说，
  // 用户在电脑上没有任何办法收回 —— 这是权限模型里最不能缺的一环。
  //
  // 语义对齐网关：body 只能有 `permissions` 一个键，值是「模块 → 布尔」的补丁；
  // 设备不存在 → 404；改完立刻生效（在途调用按网关语义取消）。
  if (method === 'POST' && /^\/manage\/devices\/[^/]+\/permissions$/.test(pathname)) {
    const deviceId = decodePathSegment(pathname.split('/')[3] as string)
    const body = await readJson(req, 16_384) as Record<string, unknown>
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new ApiError(400, 'BAD_REQUEST', 'permissions object required.')
    }
    const keys = Object.keys(body)
    if (keys.length !== 1 || keys[0] !== 'permissions') {
      throw new ApiError(400, 'BAD_REQUEST', 'permissions object required.')
    }
    const patch = body['permissions']
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new ApiError(400, 'BAD_REQUEST', 'permissions must be an object of module flags.')
    }
    // 模块名必须是我们认识的 7 个 —— 写进去一个不认识的键，等于往库里塞垃圾，
    // 而垃圾键以后会被客户端当成「有个模块没授权」显示出来。
    for (const key of Object.keys(patch as Record<string, unknown>)) {
      if (!(DEVICE_TOOL_MODULES as readonly string[]).includes(key)) {
        throw new ApiError(400, 'BAD_REQUEST', `unknown device tool module: ${key}`)
      }
    }
    if (options.database.getActiveDevice(deviceId) === undefined) {
      throw new ApiError(404, 'NOT_FOUND', 'device not found.')
    }
    const permissions = options.database.setToolPermissions(
      deviceId,
      patch as Record<string, boolean>,
      { requestId },
    )
    // 权限变了：桥侧的设备工具 broker 要取消该设备在途的调用并给手机推一帧权限同步。
    options.onDeviceToolPermissionsChanged?.(deviceId)
    sendJson(res, 200, { permissions })
    return true
  }

  const deviceRoute = pathname.match(/^\/manage\/devices\/([^/]+)$/)

  if (deviceRoute !== null && method === 'PATCH') {
    const body = await readJson(req, 64_000) as Record<string, unknown>
    const deviceId = decodePathSegment(deviceRoute[1] as string)
    if (body.name !== undefined && typeof body.name !== 'string') {
      throw new ApiError(400, 'BODY_INVALID', 'name must be a string.')
    }
    // 同一个 PATCH 承载两件不同的事：改名与改授权。
    //
    // 为什么允许只给 `name`：设备表里那些配对时被塞了占位名（「Android 设备」）
    // 的行，此前**没有任何 API 能修** —— 只能直接改库。用户 2026-10-23 的原话
    // 是「已登记错的设备名没有任何 API 能修」。
    //
    // 两者同时给时的顺序：**先校验全部入参，再改名，最后改权限**。改名是幂等的
    // 装饰性操作，改权限是「谁的权限被扩大了」的敏感操作；万一后者失败，留下一个
    // 已改的名字无害，反过来则是「权限已变但界面报错」。
    // 「授权全部路径」是第三种可改项：`allowAllPaths` 只给这一项也算一次完整请求
    // （运维临时放开一台手机，不该被迫把整套根授权读出来再原样写回去）。
    if (body.allowAllPaths !== undefined && typeof body.allowAllPaths !== 'boolean') {
      throw new ApiError(400, 'BODY_INVALID', 'allowAllPaths must be a boolean.')
    }
    const allowAllPaths = body.allowAllPaths as boolean | undefined
    const onlyAllowAllPaths = body.scopes === undefined && body.rootIds === undefined
    if (onlyAllowAllPaths) {
      if (body.name === undefined && allowAllPaths === undefined) {
        throw new ApiError(400, 'BODY_INVALID', 'Either name, allowAllPaths, or the scopes/rootIds pair is required.')
      }
      if (typeof body.name === 'string') options.database.renameDevice(deviceId, body.name, { requestId })
      if (allowAllPaths !== undefined) {
        // 审计动作单独一条（`device.allow_all_paths`）：扩大可见范围是「谁的权限被
        // 放开了」的主要事件，混进普通 `device.update` 里事后就翻不出来。
        sendJson(res, 200, options.database.setDeviceAllowAllPaths(deviceId, allowAllPaths, { requestId }))
        return true
      }
      sendJson(res, 200, options.database.renameDevice(deviceId, body.name as string, { requestId }))
      return true
    }
    const scopes = validateScopes(body.scopes)
    const rootIds = validateStringArray(body.rootIds, 'rootIds')
    if (typeof body.name === 'string') options.database.renameDevice(deviceId, body.name, { requestId })
    sendJson(res, 200, options.database.updateDevice(deviceId, scopes, rootIds, {
      requestId,
      ...(allowAllPaths === undefined ? {} : { allowAllPaths }),
    }))
    return true
  }

  if (deviceRoute !== null && method === 'DELETE') {
    options.database.revokeDevice(decodePathSegment(deviceRoute[1] as string), { requestId })
    res.writeHead(204)
    res.end()
    return true
  }

  // 单独生成一枚配对码（issue #3）。
  //
  // 除了码，还要回 `urls`：手机上要输的是「地址 + 码」，而面板此前只显示码，
  // 用户得自己回头去「生成配置文本」里找地址 —— 两处口径还可能对不上。
  // 现在范围（scope）与 /tunnel 同一套 `filterCandidatesByScope`，地址表由
  // `candidateUrlsFor()` 一处算出来。
  if (method === 'POST' && pathname === '/manage/pairings') {
    const body = await readJson(req, 64_000) as Record<string, unknown>
    const scope = readCandidateScopeField(body.scope)
    const pairing = options.database.createPairing(
      validateStringArray(body.rootIds, 'rootIds'),
      validateScopes(body.scopes),
      undefined,
      { requestId },
    )
    const status = options.remote.status()
    // 隧道运行期管理面是关着的（判据 0），能走到这里说明隧道没跑 —— 但状态端点
    // 豁免，仍可能读到一个正在收尾的 url；带上它不会错，反而少一次「地址对不上」。
    const tunnelUrl = options.tunnels?.publicState.url ?? null
    sendJson(res, 201, {
      ...pairing,
      scope,
      urls: candidateUrlsFor({ port: status.port, listenerHost: status.host, tunnelUrl, scope }),
    })
    return true
  }


  // 生成一行可粘贴的 `DSH1:` 配置文本 —— 用户不必开终端跑脚本。
  //
  // 存在的理由：本版本把「配置文本导入」当作连接主路径（扫码与配对码都要求电脑在旁，
  // 而真实场景是人已出门、电脑在家）。此前这条路径只有命令行脚本可用，用户的质疑是
  // 「电脑 在哪里生成？」。配对码本来就在 WebUI 的这个页面生成，配置文本理应同处。
  if (method === 'POST' && pathname === '/manage/config/text') {
    const body = await readJson(req, 64_000) as Record<string, unknown>
    // 多路配置码（2.16.0）：body.includeTunnel 为 true 时「没跑就把隧道开起来」并把它的
    // 公网地址排进候选列表第一位，让同一份码在家（走 LAN）与在外（走隧道）都能连。
    //
    // 默认 false：生成文本是一个只读动作，不许它偷偷拉起一个公网入口 —— 开公网是
    // 「一键开隧道」那个按钮的语义，得用户自己点。隧道本来就在跑时这里拿到的是复用地址。
    //
    // issue #3：地址范围是 lan / wan 时**根本不拉起隧道** —— 用户选「只要局域网」，
    // 却因为一个 includeTunnel 把公网入口打开，是比地址不匹配更糟的意外。
    const scope = readCandidateScopeField(body.scope)
    const includeTunnel = body.includeTunnel === true && (scope === 'tun' || scope === 'all')
    const tunnelUrl = includeTunnel ? await ensureTunnelUrl(options, requestId, 'config-text') : null
    sendJson(res, 201, buildConfigText(ctx.options, body, requestId, { tunnelUrl }))
    return true
  }

  if (method === 'POST' && pathname === '/manage/remote/enable') {
    const body = await readJson(req, 64_000) as Record<string, unknown>
    const operation = options.remote.enable(
      validateStringArray(body.rootIds, 'rootIds'),
      validateScopes(body.scopes),
      readCandidateScopeField(body.scope),
    )
    res.setHeader('Connection', 'close')
    sendJson(res, 202, operation)
    return true
  }

  if (method === 'POST' && pathname === '/manage/remote/disable') {
    const operation = options.remote.disable()
    res.setHeader('Connection', 'close')
    sendJson(res, 202, operation)
    return true
  }

  if (method === 'PUT' && pathname === '/manage/remote/listener') {
    const body = await readJson(req, 16_384) as Record<string, unknown>
    const operation = options.remote.configure(
      typeof body.host === 'string' ? body.host : '',
      body.port as number,
    )
    res.setHeader('Connection', 'close')
    sendJson(res, 202, operation)
    return true
  }

  if (method === 'GET' && pathname === '/manage/audit') {
    sendJson(res, 200, { items: options.database.listAudit(optionalInteger(url.searchParams.get('limit')) ?? 200) })
    return true
  }
  return false
}

/**
 * Tailscale 状态（`/manage/status` 的 `tailscale` 字段）。
 *
 * 只看**本机**的网络命名空间，不推断手机的地址。远程访问没开时不监听对外地址，
 * 这时给 URL 列表没有意义 —— 客户端会拿着一串连不上的地址去探活。
 */
function tailscaleStatus(status: { remoteEnabled: boolean; host: string; port: number }): {
  addresses: string[]
  interfaces: string[]
  urls: string[]
} {
  const detected = tailscaleAddresses()
  return {
    addresses: detected.addresses,
    interfaces: detected.interfaces,
    urls: tailscaleUrls({
      listening: status.remoteEnabled,
      host: status.host,
      port: status.port,
      wsPath: WS_PATH,
      addresses: detected.addresses,
    }),
  }
}
