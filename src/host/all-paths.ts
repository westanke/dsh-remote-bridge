/**
 * 「授权全部路径」——**逐设备**的授权位，以及它派生出来的合成根。
 *
 * ## 这个授权位解决什么
 *
 * 桥的默认模型是**白名单**：用户登记授权根，设备再逐根授权（`device_roots`），
 * 所有文件接口、会话列表、工作区列表都在这份交集里过滤。它挡住了越权，也带来一个
 * 反复出现的摩擦：agent 在根外干活（`D:\Programs\Toonflow-app\data\…` 这种），
 * 手机端就既看不到这个会话，也点不开它产出的图。
 *
 * 打开这个位之后**那台设备**不再按根过滤：所有会话/工作区可见，文件读写按用户给的
 * 绝对路径走。默认关，且只能由**回环管理员**（DSH 设置面板）在「设备」卡里逐台打开
 * —— 这是本仓第一条「一键取消白名单」的授权，所以它必须显式、可追溯（走 `audit`）、
 * 可立刻关回去，而且**只影响被点的那台手机**。
 *
 * ## 为什么是逐设备而不是一个全局开关
 *
 * 一个全局布尔打开就等于**每一台**已配对的手机都能读写整台机器。家里那台早就不用的
 * 旧手机忘了撤权，就等于全家都放开了。所以判据只读 `principal.allowAllPaths`
 * （见 `contracts.ts` 的同名字段），绑在设备行上、随设备撤销一起消失。
 *
 * ## 合成根是什么
 *
 * 下游（`path-policy.ts` 的 `resolveAuthorizedPath`、`files.*`、`/roots/{id}/content`）
 * 全都只认「一个 `StoredRoot` + 相对路径」。所以最省事也最不容易漏的做法，是把
 * **盘符根**（Windows 的 `D:\`、POSIX 的 `/`）伪造成一条 `StoredRoot`：
 *
 * - id 形如 `all-paths:D` / `all-paths:root`，能编进 URL 路径段；
 * - `realPath` 是盘符根，越界与符号链接校验因此照常生效（`..` 逃逸、中间段 symlink 仍被拒）；
 * - **不落 `roots` 表**。落表会污染授权根列表、还会被设备根授权/删除逻辑牵连；
 *   而 `trash.root_id` / `audit.root_id` 都没有外键（见 `db/migrations.ts`），
 *   所以回收站与审计可以直接记合成根 id。
 *
 * ## 最长匹配优先
 *
 * `matchAuthorizedRootResolved()` 取最长匹配，合成根的 `realPath` 一定比已登记的
 * 具体根短，所以已登记的根永远优先 —— 同一个文件既在 `D:\` 下又在
 * `D:\Programs\Toonflow-app` 下时，仍然报后者（客户端拿到的 rootId 更具体）。
 *
 * ## 一条不可破的不变式：解析与授权分离
 *
 * `rootsForResolution()` **永远**包含合成根，且**不看任何授权位** —— 它回答的是
 * 「这条路径落在哪个根里」，那是与设备无关的事实，而且它的结果会被按会话 id 缓存
 * （`chat/access.ts` 的 `sessionRootId`），一旦按设备算，先连上的那台手机就会把答案
 * 钉死给所有人。放不放行是另一件事，只由 `allowAllPathsFor(principal)` 决定。
 *
 * 反过来说：**不要把授权位塞进解析**。曾经（host 级开关时代）解析跟着开关走，
 * 于是「先解析、后开开关」的会话会带着 `undefined` 的 rootId 留在缓存里，开了也看不见。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { Principal } from '../shared/contracts.ts'
import type { StoredRoot } from './database.ts'

/** 合成根 id 前缀。 */
export const ALL_PATHS_ROOT_PREFIX = 'all-paths:'

export interface RootSource {
  listRoots(): StoredRoot[]
}

/**
 * 这个 principal 是否享有「授权全部路径」。
 *
 * 两个来源，语义相同（不再按根过滤）：
 * - `rootIds === 'all'` —— 回环管理员，本来就是全机可达；
 * - `allowAllPaths` —— 回环管理员在「设备」卡里给**这一台**手机打开的授权位。
 *
 * 判据只读principal（认证那一刻的快照），不查库：这条在文件帧、会话列表这些热路径上
 * 每帧都会走一遍。改了授权位要走 `database.setDeviceAllowAllPaths()`，它会递增设备
 * 版本号，让已连着的 WS 重建 principal（见 `server.ts` 的 `refreshPrincipal`）。
 */
export function allowAllPathsFor(principal: Principal): boolean {
  // admin 主体没有 `allowAllPaths` 字段（它没有设备行），靠 `rootIds === 'all'` 命中。
  // 这里的 `kind` 判断不是防御性代码：类型上 DevicePrincipal 才有那个字段。
  if (principal.kind === 'device' && principal.allowAllPaths === true) return true
  return principal.rootIds === 'all'
}

export function isAllPathsRootId(rootId: string): boolean {
  return rootId.startsWith(ALL_PATHS_ROOT_PREFIX)
}

/**
 * 盘符探测结果缓存 30 秒。
 *
 * 为什么要有缓存：`rootsForPrincipal()` 在每个文件帧、每次会话列表里都会被调，
 * 而盘符探测是 26 次 `existsSync`。Windows 上不存在的盘符返回很快，但没必要
 * 每帧都问一遍；30 秒的陈旧窗口对「插上 U 盘」这种场景也够用。
 */
const VOLUME_CACHE_MS = 30_000
let volumeCache: { at: number; roots: StoredRoot[] } | undefined

function probeVolumeRoots(): string[] {
  if (path.sep !== '\\') return [path.parse(process.cwd()).root || '/']
  const found: string[] = []
  for (let code = 65; code <= 90; code += 1) {
    const volume = `${String.fromCharCode(code)}:\\`
    if (existsSync(volume)) found.push(volume)
  }
  // 一个都没探到（极少见：容器里 cwd 在 UNC 路径上）就退回 cwd 所在卷，
  // 保证开关打开后至少还能读到自己所在的盘，而不是变成一个空列表。
  if (found.length === 0) found.push(path.parse(process.cwd()).root)
  return found
}

/** 盘符根 → 合成根 id 的尾段。盘符只留字母（`D:\` → `D`）。 */
function volumeKey(volumeRoot: string): string {
  return path.sep === '\\' ? volumeRoot.slice(0, 1).toUpperCase() : 'root'
}

/** 当前存在的合成根（Windows：每个盘符一条；POSIX：`/` 一条）。 */
export function allPathsRoots(): StoredRoot[] {
  const now = Date.now()
  if (volumeCache !== undefined && now - volumeCache.at < VOLUME_CACHE_MS) return volumeCache.roots
  const roots = probeVolumeRoots().map(volumeRoot => ({
    id: ALL_PATHS_ROOT_PREFIX + volumeKey(volumeRoot),
    label: volumeRoot,
    realPath: volumeRoot,
    createdAt: 0,
  }))
  volumeCache = { at: now, roots }
  return roots
}

/** 合成根 id → 根；不是合成根就返回 undefined。 */
export function syntheticRootFor(rootId: string): StoredRoot | undefined {
  if (!isAllPathsRootId(rootId)) return undefined
  return allPathsRoots().find(root => root.id === rootId)
}

/** 按 id 找根：已登记的优先，找不到再看合成根。 */
export function rootById(source: RootSource, rootId: string): StoredRoot | undefined {
  const registered = source.listRoots().find(root => root.id === rootId)
  return registered ?? syntheticRootFor(rootId)
}

/**
 * 解析绝对路径时可以用的**全部**根（不看 principal，也不看任何授权位）。
 *
 * 只用在「这个会话/这条路径落在哪个根里」这类**与设备无关**的推导上：
 * `sessionRootId()` 会把它算出来的 rootId 缓存起来给所有 principal 复用，
 * 所以它必须与授权位无关 —— 否则「先解析、后授权」的会话会带着空结论留在缓存里。
 * 合成根永远在列表里，它们只是 id 空间的一部分；放不放行由调用方自己判。
 */
export function rootsForResolution(source: RootSource): StoredRoot[] {
  const all = source.listRoots()
  const seen = new Set(all.map(root => root.id))
  return [...all, ...allPathsRoots().filter(root => !seen.has(root.id))]
}

/**
 * principal 能看到的根。
 *
 * 这是**所有根列表的唯一来源**：路由层、WS 层、会话列表、工作区列表都走它。
 * 授权位关着时行为与以前逐字相同（只是换了写法）。
 *
 * 授权位打开时**整份忽略设备根授权**（`device_roots` 与 `rootIds`），返回「所有已登记根 +
 * 合成根」。为什么不只是末尾追加合成根：那样设备会处在一个自相矛盾的位置 ——
 * `D:\Programs\Toonflow-app` 明明经 `all-paths:D` 读得到，却因为它不在自己的
 * `device_roots` 里而看不见这个根、也看不见根里的会话。语义是「不再按根过滤」，
 * 半过滤半放行只会让客户端无从解释自己看到的东西。
 */
export function rootsForPrincipal(source: RootSource, principal: Principal): StoredRoot[] {
  if (allowAllPathsFor(principal)) return rootsForResolution(source)
  const all = source.listRoots()
  return principal.rootIds === 'all' ? all : all.filter(root => principal.rootIds.has(root.id))
}
