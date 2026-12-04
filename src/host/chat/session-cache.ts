/**
 * 会话列表 / 模型清单的短 TTL 缓存。
 *
 * ## 为什么要有
 *
 * `sessions` 帧是**每次打开抽屉、每次宿主预热**都要整份下发的：1292 个会话、
 * 每条 14 个字段，经 cloudflared 隧道时整包 300 KB 上下（调查报告
 * `调查报告-桥侧效能与整改-20261201.md` 的实测）。同一台手机连着连点几次抽屉、
 * 或一轮对话里反复取模型清单，桥就会一遍遍打同一对内核 RPC 并把同样的字节重新
 * 序列化一遍。
 *
 * `models` 帧同理：`requireSession`（两次内核往返，已有 2s 可见性缓存）+ 一次
 * `sessions.models`，在「切模型」的交互里会被连续调用三四次。
 *
 * ## 为什么是 TTL 而不是事件驱动的精确失效
 *
 * 桥不是会话状态的唯一写者：桌面端、别的设备、内核自己的回合收尾都可能改
 * 「标题 / 运行态 / 归档」。要精确失效就得订阅所有来源，收益不抵复杂度；
 * 3 秒 / 10 秒的窗口足够吸收「连续点同一个按钮」这类重复，又短到
 * 用户察觉不到陈旧。本进程自己的写操作（建会话、改名、归档、置顶、切模型）
 * 仍然走显式失效，所以「我刚建的会话立刻出现」这种强保证不变。
 *
 * ## 键为什么带 rootIds
 *
 * 可见会话集合由授权根决定；设备被追加/收回根之后，同一 principal id 的视图会变。
 * 键里带上排序后的 rootIds，根一变立刻落到新桶，不需要额外失效。
 */

import type { Principal } from '../../shared/contracts.ts'
import { allowAllPathsFor } from '../all-paths.ts'
import type { ChatSessionView, SessionModelsView } from '../chat-contracts.ts'

/** 会话列表缓存窗口。比一次抽屉开合的间隔长，比「用户发现没刷新」短。 */
const SESSIONS_TTL_MS = 3_000

/** 模型清单缓存窗口。切模型后要能立刻看到新值，所以比会话列表更保守。 */
const MODELS_TTL_MS = 10_000

/** 缓存桶上限：多租户/多根测试里防止无限增长。 */
const MAX_PRINCIPALS = 64

interface Entry<T> {
  at: number
  value: T
}

const sessions = new Map<string, Map<boolean, Entry<ChatSessionView[]>>>()
const models = new Map<string, Entry<SessionModelsView>>()

function principalKey(principal: Principal): string {
  // 「授权全部路径」必须进键：授权位一关，同一台设备的可见根集合立刻变了，
  // 键里不带这一位就会在 TTL 窗口内继续返回「全部根」那份结果。
  const all = principal.rootIds === 'all' || allowAllPathsFor(principal)
  const roots = all ? '*' : [...principal.rootIds].sort().join(',')
  return `${principal.kind}:${principal.id}:${roots}`
}

function trim(): void {
  while (sessions.size > MAX_PRINCIPALS) {
    const oldest = sessions.keys().next().value
    if (oldest === undefined) break
    sessions.delete(oldest)
  }
  while (models.size > MAX_PRINCIPALS) {
    const oldest = models.keys().next().value
    if (oldest === undefined) break
    models.delete(oldest)
  }
}

/** 读会话列表缓存；未命中时执行 `load` 并落桶。 */
export async function cachedSessions(
  principal: Principal,
  archived: boolean,
  load: () => Promise<ChatSessionView[]>,
): Promise<ChatSessionView[]> {
  const key = principalKey(principal)
  const bucket = sessions.get(key)
  const hit = bucket?.get(archived)
  if (hit !== undefined && Date.now() - hit.at < SESSIONS_TTL_MS) return hit.value
  const value = await load()
  const next = bucket ?? new Map<boolean, Entry<ChatSessionView[]>>()
  next.set(archived, { at: Date.now(), value })
  sessions.set(key, next)
  trim()
  return value
}

/** 读模型清单缓存；未命中时执行 `load` 并落桶。 */
export async function cachedModels(
  principal: Principal,
  sessionId: string,
  load: () => Promise<SessionModelsView>,
): Promise<SessionModelsView> {
  const key = `${principalKey(principal)}\u0000${sessionId}`
  const hit = models.get(key)
  if (hit !== undefined && Date.now() - hit.at < MODELS_TTL_MS) return hit.value
  const value = await load()
  models.set(key, { at: Date.now(), value })
  trim()
  return value
}

/** 会话集合变了：丢掉这个 principal 的全部会话列表桶（两个归档态一起丢）。 */
export function invalidateSessions(principal: Principal): void {
  sessions.delete(principalKey(principal))
}

/** 模型选择变了：丢掉这个会话的模型清单。 */
export function invalidateModels(principal: Principal, sessionId: string): void {
  models.delete(`${principalKey(principal)}\u0000${sessionId}`)
}

/** 测试与设备被吊销时全量清空。 */
export function clearCaches(): void {
  sessions.clear()
  models.clear()
}
