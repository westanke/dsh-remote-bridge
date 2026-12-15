/**
 * DS Bot 的可见性快照与写操作归属校验（issue IL2S3S）。
 *
 * 桥经 owner 身份调 DS Bot Remote，内核不做设备过滤；所以读、写两端都必须先在
 * 桥里构造「这台设备能看见哪些 bot/room/agent/session」，写端点还要按目标实体
 * 逐个判权。未授权与不存在统一回 not-found，避免按 ID 枚举。
 */
import type { Principal } from '../shared/contracts.ts'
import { ApiError } from './errors.ts'
import { filterDsBotState, isRecord, stringsOf, type DsBotVisibility } from './ds-bot-filter.ts'

const NOT_FOUND = 'ds-bot/not-found'
const NOT_FOUND_MESSAGE = 'DS Bot entity was not found.'
const MAX_SESSION_ID_LENGTH = 2048

/**
 * 按 state 里的实体归属与设备授权构造可见性快照。
 *
 * `sessionIds` 只收**可见 bot/room/agent 自己拥有的会话**。不能把「鉴权通过的
 * 任意候选」都塞进去：隐藏 bot 的孤儿会话 / 卡片键本身也可能鉴权通过，
 * 写屏会因此泄露。卡片与工作项的归属由 `sessionIds` 派生（见 filter）。
 */
export async function buildDsBotVisibility(
  principal: Principal,
  raw: Record<string, unknown>,
  isSessionAuthorized: (principal: Principal, sessionId: string) => Promise<boolean>,
  authorizeWorkspace?: (principal: Principal, workspaceId: string) => Promise<boolean>,
): Promise<DsBotVisibility> {
  const bots = Array.isArray(raw.bots) ? raw.bots.filter(isRecord) : []
  const rooms = Array.isArray(raw.rooms) ? raw.rooms.filter(isRecord) : []
  const agents = Array.isArray(raw.agents) ? raw.agents.filter(isRecord) : []
  const candidates = new Set<string>()
  const add = (value: unknown): void => { if (typeof value === 'string' && value.trim() !== '') candidates.add(value.trim()) }
  for (const bot of bots) {
    add(bot.sessionId)
    for (const id of stringsOf(bot.parts)) add(id)
    for (const id of stringsOf(bot.cleanParts)) add(id)
  }
  for (const room of rooms) {
    add(room.sessionId)
    for (const key of ['parts', 'ownParts', 'cleanParts']) for (const id of stringsOf(room[key])) add(id)
    if (isRecord(room.memberSessions)) for (const id of Object.values(room.memberSessions)) add(id)
  }
  for (const agent of agents) add(agent.sessionId)
  if (candidates.size > 4096) throw new ApiError(502, 'ds-bot/invalid-response', 'DS Bot returned too many sessions.')
  // DS Bot 的 Bot/群聊会话建在 DS Bot 工作区里，内核 `sessions.list` 不把它们当作普通
  // 会话列出（所以按会话查授权根查不到）。授权边界是**工作区**：设备能看见 DS Bot 工作区，
  // 就能看见该工作区里属于 DS Bot 的 Bot / 群聊 / 成员会话。
  const workspaceId = nonEmpty(raw.workspaceId)
  const workspaceAllowed = workspaceId !== undefined && authorizeWorkspace !== undefined
    ? await authorizeWorkspace(principal, workspaceId)
    : false
  const cache = new Map<string, boolean>()
  for (const id of candidates) {
    if (id.length > MAX_SESSION_ID_LENGTH) { cache.set(id, false); continue }
    cache.set(id, (await isSessionAuthorized(principal, id)) || workspaceAllowed)
  }
  const allowed = (id: string): boolean => cache.get(id.trim()) === true
  const allAllowed = (ids: string[]): boolean => ids.every(allowed)
  const visibility: DsBotVisibility = { botIds: new Set(), roomIds: new Set(), sessionIds: new Set() }
  for (const bot of bots) {
    const id = nonEmpty(bot.id)
    const sessionId = nonEmpty(bot.sessionId)
    if (id === undefined || sessionId === undefined || !allowed(sessionId)) continue
    const sessions = [sessionId, ...stringsOf(bot.parts), ...stringsOf(bot.cleanParts)]
    if (!allAllowed(sessions)) continue
    visibility.botIds.add(id)
    for (const session of sessions) visibility.sessionIds.add(session)
  }
  for (const room of rooms) {
    const id = nonEmpty(room.id)
    const sessionId = nonEmpty(room.sessionId)
    if (id === undefined || sessionId === undefined || !allowed(sessionId)) continue
    const memberSessions = isRecord(room.memberSessions) ? Object.values(room.memberSessions) : []
    if (!memberSessions.every(value => typeof value === 'string')) continue
    const sessions = [
      sessionId,
      ...stringsOf(room.parts),
      ...stringsOf(room.ownParts),
      ...stringsOf(room.cleanParts),
      ...memberSessions.map(value => String(value)),
    ]
    if (!allAllowed(sessions)) continue
    visibility.roomIds.add(id)
    for (const session of sessions) visibility.sessionIds.add(session)
  }
  for (const agent of agents) {
    const sessionId = nonEmpty(agent.sessionId)
    if (sessionId !== undefined && allowed(sessionId)) visibility.sessionIds.add(sessionId)
  }
  return visibility
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function idsIn(value: unknown, key: string): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (typeof item === 'string') out.push(item)
    else if (isRecord(item) && typeof item[key] === 'string') out.push(String(item[key]))
  }
  return out
}

function pausedWorkIds(visible: Record<string, unknown>): Set<string> {
  const ids = new Set<string>()
  if (!isRecord(visible.work)) return ids
  const work = visible.work
  if (Array.isArray(work.paused)) for (const id of idsIn(work.paused, 'id')) ids.add(id)
  for (const key of ['turns', 'agents', 'steered']) {
    if (isRecord(work[key])) for (const id of Object.keys(work[key] as Record<string, unknown>)) ids.add(id)
  }
  return ids
}

function requireBot(visibility: DsBotVisibility, id: unknown): string {
  if (typeof id !== 'string' || id === '' || !visibility.botIds.has(id)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
  return id
}

function requireRoom(visibility: DsBotVisibility, id: unknown): string {
  if (typeof id !== 'string' || id === '' || !visibility.roomIds.has(id)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
  return id
}

function requireSession(visibility: DsBotVisibility, id: unknown): string {
  if (typeof id !== 'string' || id === '' || !visibility.sessionIds.has(id)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
  return id
}

function requireCard(visibleState: Record<string, unknown>, key: 'questions' | 'views', sessionId: string): void {
  const cards = visibleState[key]
  if (isRecord(cards) && !(sessionId in cards)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
}

function requireApproval(visibleState: Record<string, unknown>, id: string): void {
  const approvals = isRecord(visibleState.work) && Array.isArray(visibleState.work.approvals)
    ? visibleState.work.approvals : []
  if (!approvals.some(item => isRecord(item) && item.id === id)) {
    throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
  }
}

function requireBots(visibility: DsBotVisibility, value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new ApiError(400, 'ds-bot/invalid-params', 'members must be an array.')
  const ids: string[] = []
  for (const item of value) {
    ids.push(requireBot(visibility, item))
  }
  return ids
}

/** 写操作执行前的归属校验：目标必须在这台设备的可见性快照内。 */
export function authorizeDsBotWrite(
  endpoint: string,
  payload: Record<string, unknown>,
  rawState: Record<string, unknown>,
  visibility: DsBotVisibility,
): void {
  const visibleState = filterDsBotState(rawState, visibility)
  const str = (key: string): string | undefined => typeof payload[key] === 'string' && payload[key] !== '' ? payload[key] as string : undefined
  switch (endpoint) {
    case 'send': {
      const id = str('sessionId')
      if (id === undefined || (!visibility.botIds.has(id) && !visibility.roomIds.has(id))) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
      return
    }
    case 'approval-answer':
      requireApproval(visibleState, String(payload.id))
      return
    case 'answer-question':
    case 'dismiss-question': {
      const sessionId = requireSession(visibility, payload.sessionId)
      requireCard(visibleState, 'questions', sessionId)
      return
    }
    case 'view-reply':
    case 'dismiss-view': {
      const sessionId = requireSession(visibility, payload.sessionId)
      requireCard(visibleState, 'views', sessionId)
      return
    }
    case 'stop-member-work':
      requireRoom(visibility, payload.roomId)
      requireBot(visibility, payload.botId)
      return
    case 'stop-room-work':
    case 'resume-room-pause':
      requireRoom(visibility, payload.roomId)
      return
    case 'stop-chat':
      requireBot(visibility, payload.botId)
      return
    case 'stop-agent': {
      const agents = Array.isArray(visibleState.agents) ? visibleState.agents.filter(isRecord) : []
      if (!agents.some(agent => agent.id === payload.agentId)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
      return
    }
    case 'stop-subagent':
      requireSession(visibility, payload.sessionId)
      if (payload.parentSessionId !== undefined) requireSession(visibility, payload.parentSessionId)
      return
    case 'resume':
      requireBot(visibility, payload.botId)
      if (payload.roomId !== undefined) requireRoom(visibility, payload.roomId)
      if (payload.sessionId !== undefined) requireSession(visibility, payload.sessionId)
      return
    case 'resume-work':
    case 'abandon-work':
    case 'cancel-work':
      if (!pausedWorkIds(visibleState).has(String(payload.id))) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
      return
    case 'group-new-part':
      requireRoom(visibility, payload.roomId)
      requireBots(visibility, payload.botIds)
      return
    case 'goal-draft':
    case 'goal-control':
    case 'task-note':
    case 'task-cancel':
    case 'room-todo':
      requireRoom(visibility, payload.roomId)
      return
    case 'update-room': {
      requireRoom(visibility, payload.id)
      requireBots(visibility, payload.members)
      requireBots(visibility, payload.add)
      requireBots(visibility, payload.remove)
      if (payload.admin !== undefined) requireBot(visibility, payload.admin)
      return
    }
    case 'delete-room':
      requireRoom(visibility, payload.id)
      return
    case 'create-room':
      requireBots(visibility, payload.members)
      if (payload.admin !== undefined) requireBot(visibility, payload.admin)
      return
    case 'update-bot':
      requireBot(visibility, payload.id)
      return
    case 'create-bot':
      return
    case 'duplicate-bot':
    case 'delete-bot':
    case 'set-main':
      requireBot(visibility, payload.id)
      if (endpoint === 'delete-bot') {
        const main = typeof visibleState.mainBotId === 'string' ? visibleState.mainBotId : undefined
        if (main !== undefined && main === payload.id) throw new ApiError(403, 'ds-bot/refused', 'DS Bot refused the request.')
      }
      return
    case 'set-flags': {
      const id = str('id') ?? ''
      if (!visibility.botIds.has(id) && !visibility.roomIds.has(id)) throw new ApiError(404, NOT_FOUND, NOT_FOUND_MESSAGE)
      return
    }
    default:
      throw new ApiError(400, 'ds-bot/unsupported', 'DS Bot write endpoint is not supported.')
  }
}
