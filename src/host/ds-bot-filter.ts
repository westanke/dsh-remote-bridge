/**
 * DS Bot 只读桥接的**白名单与裁剪**（issue IL2S3S）。
 *
 * 这一层只做纯函数的事：校验客户端送来的是哪一个只读端点、以及把 DS Bot
 * 返回的整份团队状态按当前设备账号能看到的 Bot / 群聊 / 会话裁掉别人有的东西。
 * 网络调用、feed 生命周期在 `ws-ds-bot.ts`；契约与设计在 `docs/project/API.md`。
 */

/** 当前连接能看到的对象 id（由 `buildVisibility` 从 DS Bot state 与桥的会话授权算出）。 */
export interface DsBotVisibility {
  botIds: Set<string>
  roomIds: Set<string>
  sessionIds: Set<string>
}

export const DS_BOT_READ_ENDPOINTS = new Set([
  'hello', 'state', 'chat', 'room-chat', 'notices', 'avatar',
  'room-progress', 'group-rows', 'group-search', 'group-relay-replies', 'models',
])

/** 只读端点只接受这几个参数名；多余字段一律丢弃（不透传任意 body 给 DS Bot）。 */
// 群聊的 room-progress / group-rows / group-search / group-relay-replies 用于多 Bot 协作视图。
export const DS_BOT_PAYLOAD_FIELDS: Readonly<Record<string, readonly string[]>> = {
  hello: [],
  state: [],
  chat: ['botId', 'cursor', 'steps'],
  'room-chat': ['roomId', 'cursor', 'after', 'steps'],
  notices: ['boot', 'since'],
  avatar: ['botId', 'roomId'],
  'room-progress': ['roomId'],
  'group-rows': ['roomId', 'from', 'to', 'anchor'],
  'group-search': ['roomId', 'query', 'before', 'offset'],
  'group-relay-replies': ['sessionId', 'preview'],
  models: [],
}

const MAX_PAYLOAD_BYTES = 16 * 1024
const MAX_STRING = 8 * 1024

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function idOf(value: unknown): string | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.length === 0) return undefined
  return value.id
}

export function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : []
}

export type DsBotCallNormalization =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; code: 'ds-bot/unsupported' | 'ds-bot/invalid-params' | 'ds-bot/payload-too-large'; error: string }

/**
 * 白名单校验后的最小参数集。
 * 只按端点取需要的字段：`state` 不接任意查询参数（选项在桥里固定为 avatars:'ref'），
 * `chat` / `room-chat` / `notices` 只接分页游标与有限开关，`avatar` 接对象 id。
 */
export function normalizeDsBotCall(endpoint: string, rawPayload: unknown): DsBotCallNormalization {
  if (!DS_BOT_READ_ENDPOINTS.has(endpoint)) {
    return { ok: false, code: 'ds-bot/unsupported', error: `DS Bot endpoint is not readable here: ${endpoint}` }
  }
  if (rawPayload !== undefined && !isRecord(rawPayload)) {
    return { ok: false, code: 'ds-bot/invalid-params', error: 'DS Bot call payload must be an object' }
  }
  const input = isRecord(rawPayload) ? rawPayload : {}
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > MAX_PAYLOAD_BYTES) {
    return { ok: false, code: 'ds-bot/payload-too-large', error: 'DS Bot call payload is too large' }
  }
  const allowed = DS_BOT_PAYLOAD_FIELDS[endpoint] ?? []
  const payload: Record<string, unknown> = {}
  for (const field of allowed) {
    if (!(field in input)) continue
    const value = input[field]
    if (value === undefined) continue
    if (field === 'steps') {
      if (typeof value !== 'boolean') return invalid(`${field} must be a boolean`)
      payload[field] = value
      continue
    }
    if (field === 'since' || field === 'from' || field === 'to' || field === 'before' || field === 'offset') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return invalid(`${field} must be a non-negative integer`)
      payload[field] = value
      continue
    }
    if (field === 'preview') {
      if (typeof value !== 'boolean') return invalid('preview must be a boolean')
      payload[field] = value
      continue
    }
    if (field === 'cursor' || field === 'after') {
      if (!isRecord(value)) return invalid(`${field} must be an object`)
      const cleaned = cleanCursor(value, field === 'after')
      if (cleaned === undefined) return invalid(`${field} is not a valid pagination cursor`)
      payload[field] = cleaned
      continue
    }
    if (field === 'boot') {
      if (typeof value === 'string' && value.length > 0 && value.length <= 512) payload[field] = value
      else if (typeof value === 'number' && Number.isFinite(value)) payload[field] = value
      else if (value !== null) return invalid('boot must be a string, number or null')
      else payload[field] = null
      continue
    }
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_STRING) return invalid(`${field} must be a non-empty string`)
    payload[field] = value
  }
  if (endpoint === 'state') payload.avatars = 'ref'
  return { ok: true, payload }
}

function invalid(error: string): DsBotCallNormalization {
  return { ok: false, code: 'ds-bot/invalid-params', error }
}

/**
 * 分页游标只保留标量键，防止把任意对象/大字符串原样转给 DS Bot；
 * `after` 是 group 增量快路径的复合游标，保留已知的计数对象。
 */
function cleanCursor(value: Record<string, unknown>, isAfter: boolean): Record<string, unknown> | undefined {
  if (Object.keys(value).length > 16) return undefined
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value)) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key)) return undefined
    if (key === 'openCounts' && isAfter) {
      if (!isRecord(field)) return undefined
      const counts: Record<string, number> = {}
      for (const [id, count] of Object.entries(field)) {
        if (Object.keys(counts).length >= 64) return undefined
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return undefined
        counts[id] = count
      }
      out[key] = counts
      continue
    }
    if (typeof field === 'number') {
      if (!Number.isFinite(field)) return undefined
      out[key] = field
    } else if (typeof field === 'string') {
      if (field.length > 512) return undefined
      out[key] = field
    } else if (typeof field === 'boolean' || field === null) {
      out[key] = field
    } else {
      return undefined
    }
  }
  return out
}

const SENSITIVE_KEYS = new Set([
  'secrets', 'secretStore', 'secretRequests', 'connectorRequests', 'mailRequests',
  'privateArchives', 'token', 'tokens', 'apiKey', 'apiKeys', 'authorization',
  'authHeader', 'password', 'passwordHash', 'privateKey', 'cookie', 'cookies',
  'sessionToken', 'accessToken', 'refreshToken',
  // DS Bot 的审批记录带内部会话 lineage；只读展示不需要，也避免把隐藏会话 id 带出去。
  'ownerSessionId', 'lineageSessionIds',
])

function hasOwnershipRefs(value: Record<string, unknown>): boolean {
  for (const key of ['sessionId', 'botId', 'roomId', 'chatId'] as const) {
    if (key in value && value[key] !== undefined && value[key] !== null && value[key] !== '') return true
  }
  return false
}

function isOwnedRecord(value: Record<string, unknown>, visibility: DsBotVisibility): boolean {
  for (const key of ['sessionId', 'botId', 'roomId'] as const) {
    const ref = value[key]
    if (ref === undefined || ref === null) continue
    if (typeof ref !== 'string') return false
    if (ref === '') {
      // 协调库的审批可以从空 sessionId 开始；botId / roomId 为空则不认。
      if (key === 'sessionId') continue
      return false
    }
    const allowed = key === 'sessionId' ? visibility.sessionIds : key === 'botId' ? visibility.botIds : visibility.roomIds
    if (!allowed.has(ref)) return false
  }
  const chatId = value.chatId
  if (chatId !== undefined && chatId !== null && chatId !== '') {
    if (typeof chatId !== 'string') return false
    if (!visibility.botIds.has(chatId) && !visibility.roomIds.has(chatId)) return false
  }
  return true
}

/**
 * 递归清理：去掉敏感键、以及任何带着不可见归属 id 的子对象。
 * 这不替代下面的显式字段白名单，而是最后一道「子结构里也夹着别人的东西」的兜底。
 */
function cleanValue(value: unknown, visibility: DsBotVisibility, depth = 0): unknown {
  if (depth > 40) return undefined
  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (const item of value) {
      const cleaned = cleanValue(item, visibility, depth + 1)
      if (cleaned !== undefined) out.push(cleaned)
    }
    return out
  }
  if (!isRecord(value)) return value
  if (hasOwnershipRefs(value) && !isOwnedRecord(value, visibility)) return undefined
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key)) continue
    const cleaned = cleanValue(field, visibility, depth + 1)
    if (cleaned !== undefined) out[key] = cleaned
  }
  return out
}

/** 给非 state 的读响应（chat / room-chat / avatar）复用同一套递归清理。 */
export function sanitizeDsBotValue(value: unknown, visibility: DsBotVisibility): unknown {
  return cleanValue(value, visibility)
}

function filterKeyed(
  value: unknown,
  keep: (key: string, entry: unknown) => boolean,
  visibility: DsBotVisibility,
): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!keep(key, entry)) continue
    const cleaned = cleanValue(entry, visibility)
    if (cleaned !== undefined) out[key] = cleaned
  }
  return out
}

function filterOwnedArray(value: unknown, visibility: DsBotVisibility): unknown[] {
  if (!Array.isArray(value)) return []
  const out: unknown[] = []
  for (const entry of value) {
    if (!isRecord(entry) || !isOwnedRecord(entry, visibility)) continue
    const cleaned = cleanValue(entry, visibility)
    if (cleaned !== undefined) out.push(cleaned)
  }
  return out
}

/**
 * `work.paused` 的真实形状没有 botId/roomId 顶层字段：归属在 `to`（执行的 Bot）
 * 与 `from`（派发方，可为 null；也可能来自父 work 的 botId），房间任务另有 `roomId`。
 * 必须两端都可见才保留，否则隐藏 Bot 的名称/目标/提问会从这里漏出去。
 */
function filterPausedWorks(raw: unknown, visibility: DsBotVisibility): unknown[] {
  if (!Array.isArray(raw)) return []
  const out: unknown[] = []
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const to = entry.to
    if (typeof to !== 'string' || (!visibility.botIds.has(to) && !visibility.roomIds.has(to))) continue
    const from = entry.from
    if (from !== undefined && from !== null) {
      if (typeof from !== 'string' || (!visibility.botIds.has(from) && !visibility.roomIds.has(from))) continue
    }
    const roomId = entry.roomId
    if (roomId !== undefined && roomId !== null) {
      if (typeof roomId !== 'string' || !visibility.roomIds.has(roomId)) continue
    }
    const cleaned = cleanValue(entry, visibility)
    if (cleaned !== undefined) out.push(cleaned)
  }
  return out
}

const CAPABILITY_SAFE_KEYS = [
  'name', 'kind', 'description', 'createdBy', 'createdAt', 'updatedAt', 'transport', 'approved', 'command',
] as const

/**
 * 能力库是全局的（含隐藏 Bot 建的 skill/MCP 定义）：按 createdBy 过滤，
 * 只留展示元数据，剥离 env/headers/args/url/content/items 等可能含字面量凭据或正文的字段。
 */
function filterCapabilities(raw: unknown, visibility: DsBotVisibility): unknown[] {
  if (!Array.isArray(raw)) return []
  const out: unknown[] = []
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const createdBy = entry.createdBy
    if (createdBy !== null && createdBy !== undefined) {
      if (typeof createdBy !== 'string' || !visibility.botIds.has(createdBy)) continue
    }
    const cleaned: Record<string, unknown> = {}
    for (const key of CAPABILITY_SAFE_KEYS) {
      if (!(key in entry)) continue
      const value = cleanValue(entry[key], visibility)
      if (value !== undefined) cleaned[key] = value
    }
    out.push(cleaned)
  }
  return out
}

const STATE_KEYS = new Set([
  'revision', 'workspaceId', 'mainBotId', 'mainBotIds', 'bots', 'rooms', 'agents', 'sections',
  'questions', 'views', 'resolvedViews', 'closedCards', 'btwCards', 'sideChats', 'exchangeTurns',
  'approvalReviews', 'capabilities', 'colors', 'models', 'defaultModel', 'profileDefaultModel',
  'permissions', 'modelsKey', 'prefs', 'imageLimits', 'browser', 'memory', 'memoryReview',
  'memoryReviewAvailable', 'learningEnabled', 'learningAvailable', 'readOnly', 'computer', 'liveKey',
])

/**
 * 按白名单重建 state。不在这里的字段（secrets、secretRequests、connectorRequests、
 * mailRequests、privateArchives、im…）不是忘了抄，是把「本机凭据 / 其他连接方式 /
 * 私有归档」明确排除在只读桥之外。
 */
export function filterDsBotState(raw: unknown, visibility: DsBotVisibility): Record<string, unknown> {
  if (!isRecord(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const key of STATE_KEYS) {
    if (!(key in raw)) continue
    const value = raw[key]
    switch (key) {
      case 'bots':
        out.bots = Array.isArray(value)
          ? value.filter(entry => isRecord(entry) && idOf(entry) !== undefined && visibility.botIds.has(idOf(entry) as string))
            .flatMap(entry => { const cleaned = cleanValue(entry, visibility); return cleaned === undefined ? [] : [cleaned] })
          : []
        break
      case 'rooms':
        out.rooms = Array.isArray(value)
          ? value.filter(entry => isRecord(entry) && idOf(entry) !== undefined && visibility.roomIds.has(idOf(entry) as string))
            .flatMap(entry => { const cleaned = cleanValue(entry, visibility); return cleaned === undefined ? [] : [cleaned] })
          : []
        break
      case 'agents':
        out.agents = Array.isArray(value)
          ? value.filter(entry => isRecord(entry) && (
            (typeof entry.sessionId === 'string' && visibility.sessionIds.has(entry.sessionId))
            || (entry.sessionId === undefined && idOf(entry) !== undefined && visibility.sessionIds.has(idOf(entry) as string))
          )).flatMap(entry => { const cleaned = cleanValue(entry, visibility); return cleaned === undefined ? [] : [cleaned] })
          : []
        break
      case 'sections':
        out.sections = cleanValue(value, visibility) ?? []
        break
      case 'questions':
      case 'views':
      case 'resolvedViews':
      case 'closedCards':
      case 'exchangeTurns':
        out[key] = filterKeyed(value, keyName => visibility.sessionIds.has(keyName), visibility) ?? {}
        break
      case 'btwCards':
      case 'sideChats':
        out[key] = filterKeyed(value, keyName => visibility.botIds.has(keyName), visibility) ?? {}
        break
      case 'approvalReviews':
        out[key] = filterOwnedArray(value, visibility)
        break
      case 'computer': {
        const enabled = isRecord(value) && value.enabled === true
        out[key] = { enabled }
        break
      }
      case 'models':
      case 'permissions':
      case 'prefs':
      case 'imageLimits':
      case 'colors':
      case 'defaultModel':
      case 'profileDefaultModel':
      case 'modelsKey':
      case 'readOnly':
      case 'memory':
      case 'memoryReview':
      case 'memoryReviewAvailable':
      case 'learningEnabled':
      case 'learningAvailable':
      case 'browser':
      case 'revision':
      case 'workspaceId':
      case 'liveKey':
        out[key] = cleanValue(value, visibility)
        break
      case 'capabilities':
        out.capabilities = filterCapabilities(value, visibility)
        break
      case 'mainBotId':
        out.mainBotId = typeof value === 'string' && visibility.botIds.has(value) ? value : null
        break
      case 'mainBotIds':
        out.mainBotIds = Array.isArray(value)
          ? value.filter(id => typeof id === 'string' && visibility.botIds.has(id))
          : []
        break
      default:
        break
    }
  }
  // DS Bot 的 state 响应把 view 和 live 字段合并在同一个对象里返回（remote 只剥了
  // userQuestions/sessionQueues/phone.pairing/alwaysAllow）。这里补上 live 白名单。
  const live = filterDsBotLive(raw, visibility)
  for (const [key, value] of Object.entries(live)) {
    if (!(key in out)) out[key] = value
  }
  return out
}

const LIVE_KEYS = [
  'activity', 'work', 'memoryNews', 'memoryReviews', 'learning', 'learningSettled',
  'readOnly', 'computerLive', 'browserHolds', 'inbox', 'botTails',
] as const

/** 只保留 readOnly 白名单里的 live 字段，逐项裁掉别人 Bot/群/会话的条目。 */
export function filterDsBotLive(raw: unknown, visibility: DsBotVisibility): Record<string, unknown> {
  if (!isRecord(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const key of LIVE_KEYS) {
    if (!(key in raw)) continue
    const value = raw[key]
    switch (key) {
      case 'activity':
      case 'memoryNews':
      case 'memoryReviews':
      case 'learning':
      case 'learningSettled':
      case 'botTails':
        out[key] = filterKeyed(value, keyName => visibility.botIds.has(keyName) || visibility.roomIds.has(keyName), visibility) ?? {}
        break
      case 'work':
        out.work = filterWork(value, visibility)
        break
      case 'computerLive':
        out.computerLive = filterComputerLive(value, visibility)
        break
      case 'browserHolds':
        out.browserHolds = filterKeyed(value, keyName => visibility.botIds.has(keyName), visibility) ?? {}
        break
      case 'inbox':
        out.inbox = filterInbox(value, visibility)
        break
      case 'readOnly':
        out.readOnly = cleanValue(value, visibility) ?? null
        break
      default:
        break
    }
  }
  return out
}

function filterWork(raw: unknown, visibility: DsBotVisibility): Record<string, unknown> {
  if (!isRecord(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    switch (key) {
      case 'bots':
      case 'agents':
      case 'canBackground':
        out[key] = filterKeyed(value, keyName => visibility.botIds.has(keyName) || visibility.sessionIds.has(keyName), visibility) ?? {}
        break
      case 'rooms':
      case 'delegations':
        out[key] = filterKeyed(value, keyName => visibility.roomIds.has(keyName), visibility) ?? {}
        break
      case 'activeRooms': {
        const rooms = Array.isArray(value) ? value.filter(id => typeof id === 'string' && visibility.roomIds.has(id)) : []
        out[key] = rooms
        break
      }
      case 'approvals':
        out[key] = filterOwnedArray(value, visibility)
        break
      case 'paused':
        out[key] = filterPausedWorks(value, visibility)
        break
      case 'waiting':
        out[key] = filterWaiting(value, visibility)
        break
      case 'turns':
      case 'steered':
        out[key] = filterKeyed(value, keyName => visibility.sessionIds.has(keyName), visibility) ?? {}
        break
      default:
        break
    }
  }
  return out
}

function filterWaiting(raw: unknown, visibility: DsBotVisibility): Record<string, unknown> {
  if (!isRecord(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const [ownerId, value] of Object.entries(raw)) {
    if (!visibility.botIds.has(ownerId) || !isRecord(value)) continue
    const entry: Record<string, unknown> = {}
    entry.bots = stringsOf(value.bots).filter(id => visibility.botIds.has(id))
    entry.rooms = stringsOf(value.rooms).filter(id => visibility.roomIds.has(id))
    entry.for = stringsOf(value.for).filter(id => visibility.botIds.has(id) || visibility.roomIds.has(id))
    entry.waits = Array.isArray(value.waits)
      ? value.waits.filter(item => isRecord(item) && (
        (typeof item.to === 'string' && visibility.botIds.has(item.to))
        || (typeof item.room === 'string' && visibility.roomIds.has(item.room))
        || (typeof item.to === 'string' && visibility.roomIds.has(item.to))
        || (typeof item.for === 'string' && (visibility.botIds.has(item.for) || visibility.roomIds.has(item.for)))
      )).map(item => cleanValue(item, visibility))
      : []
    out[ownerId] = entry
  }
  return out
}

function filterComputerLive(raw: unknown, visibility: DsBotVisibility): Record<string, unknown> {
  if (!isRecord(raw)) return {}
  const out: Record<string, unknown> = {}
  const bots = raw.bots
  if (isRecord(bots)) {
    out.bots = filterKeyed(bots, keyName => visibility.botIds.has(keyName), visibility) ?? {}
  }
  // leases / cursors / asks / holds 的键不是 Bot id，里面的对象若带 botId/sessionId
  // 会在 cleanValue 里被 ownership 检查挡掉；为了不误留别人的条目，仅保留能辨认归属的子树。
  for (const key of ['leases', 'cursors', 'asks', 'holds']) {
    if (!(key in raw)) continue
    const value = raw[key]
    if (Array.isArray(value)) {
      out[key] = filterOwnedArray(value, visibility)
    } else if (isRecord(value)) {
      out[key] = filterKeyed(value, keyName => key === 'holds'
        ? visibility.botIds.has(keyName) || visibility.roomIds.has(keyName)
        : visibility.botIds.has(keyName) || visibility.roomIds.has(keyName), visibility) ?? {}
    }
  }
  return out
}

function filterInbox(raw: unknown, visibility: DsBotVisibility): unknown {
  if (!isRecord(raw)) return raw
  const items = filterOwnedArray(raw.items, visibility)
  const out: Record<string, unknown> = { items, count: items.length }
  if (isRecord(raw.counts)) {
    const counts: Record<string, number> = {}
    for (const group of Object.keys(raw.counts)) {
      counts[group] = items.filter(item => isRecord(item) && item.group === group).length
    }
    out.counts = counts
  }
  return out
}

/** 通知列表只含 botId/roomId/sessionId 归属的条目；没有归属的整条丢掉，不猜它是谁的。 */
export function filterDsBotNotices(raw: unknown, visibility: DsBotVisibility): Record<string, unknown> {
  if (!isRecord(raw)) return { notices: [] }
  const notices: unknown[] = []
  if (Array.isArray(raw.notices)) {
    for (const entry of raw.notices) {
      if (!isRecord(entry)) continue
      if (!hasOwnershipRefs(entry) || !isOwnedRecord(entry, visibility)) continue
      const cleaned = cleanValue(entry, visibility)
      if (cleaned !== undefined) notices.push(cleaned)
    }
  }
  const out: Record<string, unknown> = { notices }
  if ('boot' in raw) out.boot = cleanValue(raw.boot, visibility)
  if ('seq' in raw) out.seq = cleanValue(raw.seq, visibility)
  if ('reset' in raw) out.reset = cleanValue(raw.reset, visibility)
  return out
}

/** feed 单个事件的裁剪；未知事件直接丢弃（不猜它的归属）。 */
export function filterDsBotFeedEvent(event: string, data: unknown, visibility: DsBotVisibility): unknown {
  if (event === 'live') return filterDsBotLive(data, visibility)
  if (event === 'hello' || event === 'revision') {
    if (!isRecord(data)) return {}
    const out: Record<string, unknown> = {}
    for (const key of ['revision', 'api', 'boot', 'seq', 'plugin', 'capabilities'] as const) {
      if (key in data) out[key] = cleanValue(data[key], visibility)
    }
    return out
  }
  if (event === 'notice') {
    if (!isRecord(data)) return undefined
    if (!hasOwnershipRefs(data) || !isOwnedRecord(data, visibility)) return undefined
    return cleanValue(data, visibility)
  }
  if (event === 'room') {
    return isRecord(data) && typeof data.roomId === 'string' && visibility.roomIds.has(data.roomId)
      ? { roomId: data.roomId }
      : undefined
  }
  if (event === 'message' || event === 'stream' || event === 'send-confirmed') {
    if (!isRecord(data) || !hasOwnershipRefs(data) || !isOwnedRecord(data, visibility)) return undefined
    return cleanValue(data, visibility)
  }
  return undefined
}
