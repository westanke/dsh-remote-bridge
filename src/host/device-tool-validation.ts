/**
 * 设备工具的入参/出参校验器 —— 从 `dsh-plugin-mobile-gateway` 的
 * `lib/device-tool-validation.mjs` **逐条移植**（复刻能力，issue IKZX7G）。
 *
 * 为什么是移植而不是重写：这套校验是网关与手机端之间的**跨端契约**——手机端按
 * 这些边界造帧、Agent 侧按这些边界验收结果。重写一次就等于给两套边界留了漂移口，
 * 出问题最先炸的是手机端。所以这里保留源文件的每一个上限、每一个错误分支，
 * 只做语言层面的等价转换（JS → TS）。
 *
 * 错误码语义（与源文件一致）：
 * - 入参非法（键集外 / 值域外 / 结构不对）→ 调用方应回 `invalid_request`；
 * - 出参非法（手机端篡改或实现不匹配）→ 调用方应回 `invalid_result`；
 * - 结果过大 → `result_too_large`（由调用方的体积预算判，不在本模块内）。
 */

/** 设备工具名全集。`TOOLS` 是新一代 19 个，`LEGACY_TOOLS` 是旧版 10 个，合计 29。 */
export const MODULES = ['calendar', 'reminders', 'location', 'photos', 'music', 'health', 'alarms'] as const

export const TOOLS = [
  'calendar.create', 'calendar.busy',
  'reminders.create', 'reminders.list',
  'location.precise', 'location.current',
  'photos.select',
  'music.catalog-search', 'music.library', 'music.play-library', 'music.search', 'music.state', 'music.play', 'music.pause', 'music.seek',
  'health.daily-summary',
  'alarms.open-create', 'alarms.create', 'alarms.list', 'alarms.cancel',
  'maps.search', 'maps.geocode', 'maps.reverse-geocode', 'maps.directions', 'maps.open',
  'maps.markers.create', 'maps.markers.list', 'maps.markers.update', 'maps.markers.delete',
] as const

export const LEGACY_TOOLS = ['calendar.busy', 'reminders.list', 'location.precise', 'music.catalog-search', 'music.library', 'music.play-library', 'music.search', 'music.state', 'health.daily-summary', 'photos.select'] as const

/**
 * 写入类工具：调用会真正改变手机侧状态。
 * **断线降级的核心**——如果调用已派发、手机却在结果返回前断开，Agent 侧必须知道
 * 「写出去了但确认不了」，而不是当成失败重试（重试可能产生重复写入）。
 * 这类结果的降级码固定为 `outcome_unknown`。
 */
export const WRITES = [
  'alarms.open-create', 'alarms.create', 'alarms.cancel',
  'calendar.create', 'reminders.create',
  'music.play', 'music.pause', 'music.seek', 'music.play-library',
  'maps.open', 'maps.markers.create', 'maps.markers.update', 'maps.markers.delete',
] as const

export type ToolName = (typeof TOOLS)[number]
export type LegacyToolName = (typeof LEGACY_TOOLS)[number]

type Validation = { ok: true } | { ok: false; code: 'invalid_request' | 'invalid_result'; message: string }

const markerText = (value: unknown, max: number, empty = false) =>
  typeof value === 'string' && !value.includes('\0') && value.length <= max && (empty || value.trim().length > 0)

/** 经纬度成对且在合法球面范围内；缺任一侧即为非法（设备端不允许只给一半坐标）。 */
const coordinate = (args: Record<string, unknown>, lat = 'latitude', lon = 'longitude') =>
  Number.isFinite(args[lat]) && (args[lat] as number) >= -90 && (args[lat] as number) <= 90
  && Number.isFinite(args[lon]) && (args[lon] as number) >= -180 && (args[lon] as number) <= 180

/**
 * 只接受苹果音乐官方域名的 https URL，且强制剥掉用户名/密码/端口/hash 与多余搜索参数。
 * 设备的 URL 常由用户粘贴，把任意外部 URL 透传给结果会让手机端跳到陌生站点，所以必须逐项排除。
 */
export function appleMusicArtworkURL(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !(url.hostname === 'mzstatic.com' || url.hostname.endsWith('.mzstatic.com')) || url.username || url.password || url.port || url.hash) return null
    return url.href
  } catch { return null }
}

const androidArtwork = (value: unknown) =>
  typeof value === 'string' && /^content:\/\/media\/external\/audio\/albumart\/[1-9][0-9]{0,18}$/.test(value)

/** 曲目详情通用字段：封面 URL 白名单 + 时长在一天内的有限非负秒数。 */
const musicDetails = (row: Record<string, unknown>, android = false) =>
  (row.artworkURL === undefined || (android ? androidArtwork(row.artworkURL) : appleMusicArtworkURL(row.artworkURL) !== null))
  && (row.durationSeconds === undefined || (typeof row.durationSeconds === 'number' && Number.isFinite(row.durationSeconds) && row.durationSeconds >= 0 && row.durationSeconds <= 86400))

/** 曲目 URL 白名单：apple 音乐域名 + 标准 song/album/artist/playlist 路径形态。 */
export function appleMusicURL(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 4096) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.hostname !== 'music.apple.com' || url.username || url.password || url.port || url.hash) return null
    const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean)
    if (/^[a-z]{2}$/.test(parts[0] as string)) parts.shift()
    if (parts.length < 2 || parts.length > 3 || !['song', 'album', 'artist', 'playlist'].includes(parts[0] as string)) return null
    if (!(parts[0] === 'playlist' ? /^pl\.[A-Za-z0-9._-]{1,200}$/.test(parts.at(-1) as string) : /^[0-9]{1,20}$/.test(parts.at(-1) as string))) return null
    const songs = url.searchParams.getAll('i')
    if (songs.length > 1 || songs.some(id => !/^[0-9]{1,20}$/.test(id))) return null
    url.search = ''
    if (songs.length) url.searchParams.set('i', songs[0] as string)
    return url.href
  } catch { return null }
}

/** 本地媒体库条目 ID 形态（iOS 媒体库 / Android media store 共用前缀）。 */
const libraryId = (value: unknown) =>
  typeof value === 'string' && value.startsWith('library:') && value.length > 8 && value.length <= 208 && !/[\x00-\x1f\x7f]/.test(value)

const uuid = (value: unknown) =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

/** 带时区偏移的 ISO8601 日期时间（不要求是「本地时刻」）。 */
const offsetDate = (value: unknown) =>
  typeof value === 'string' && value.length <= 40 && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value))

/** IANA 时区名：用 Intl 真解析一次，拒绝伪造的伪时区字符串。 */
const validZone = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 80 || !value) return false
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max = 128) => typeof value === 'string' && value.trim().length > 0 && value.length <= max

/**
 * 入参校验：键集白名单先行，再按工具逐项值域校验。
 * 任一条不过 → `invalid_request`（调用方据此拒绝发 `device-tool-invoke` 帧）。
 */
export function validateArguments(tool: string, args: unknown): Validation {
  if (!object(args)) return fail('invalid_request', 'arguments must be a JSON object')
  const allowed = {
    'calendar.create': ['operationId', 'title', 'start', 'end', 'timeZone', 'notes', 'location', 'allDay', 'alertMinutesBefore'],
    'reminders.create': ['operationId', 'title', 'dueDate', 'timeZone', 'notes', 'priority', 'notify'],
    'alarms.open-create': ['operationId', 'title', 'fireDate', 'timeZone'],
    'alarms.create': ['operationId', 'title', 'fireDate', 'timeZone'],
    'alarms.list': [], 'alarms.cancel': ['operationId', 'alarmId'],
    'calendar.busy': ['start', 'end', 'timeZone'], 'reminders.list': ['start', 'end', 'timeZone'],
    'location.precise': ['maxAgeSeconds'],
    'maps.search': ['query', 'latitude', 'longitude', 'radiusMeters', 'limit'], 'maps.geocode': ['address', 'limit'],
    'maps.reverse-geocode': ['latitude', 'longitude'],
    'maps.directions': ['startLatitude', 'startLongitude', 'endLatitude', 'endLongitude', 'transport'],
    'maps.open': ['latitude', 'longitude', 'name', 'mode', 'transport'],
    'maps.markers.create': ['operationId', 'name', 'latitude', 'longitude', 'address', 'notes'],
    'maps.markers.list': ['query', 'offset', 'limit'],
    'maps.markers.update': ['operationId', 'markerId', 'name', 'latitude', 'longitude', 'address', 'notes', 'expectedRevision'],
    'maps.markers.delete': ['operationId', 'markerId', 'expectedRevision'],
    'location.current': ['requestedPrecision', 'maxAgeSeconds'], 'photos.select': [],
    'music.catalog-search': ['query', 'limit'], 'music.library': ['kind', 'query', 'offset', 'limit'], 'music.play-library': ['kind', 'itemId'],
    'music.search': ['query'], 'music.state': [], 'music.play': ['itemId'], 'music.pause': [], 'music.seek': ['seconds'],
    'health.daily-summary': ['start', 'end', 'timeZone'],
  }[tool]
  if (allowed === undefined || Object.keys(args as object).some(key => !(allowed as string[]).includes(key))) return fail('invalid_request', `unexpected key for ${tool}`)
  const a = args as Record<string, unknown>
  if (['calendar.busy', 'reminders.list', 'health.daily-summary'].includes(tool)) {
    if (![a.start, a.end].every(v => text(v, 40) && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(v as string))) return fail('invalid_request', `${tool}: start/end must be offset dates`)
    const start = Date.parse(a.start as string), end = Date.parse(a.end as string)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 8 * 86400000 || !text(a.timeZone, 80)) return fail('invalid_request', `${tool}: end must be after start within 8 days`)
    try { new Intl.DateTimeFormat('en', { timeZone: a.timeZone as string }) } catch { return fail('invalid_request', `${tool}: invalid timeZone`) }
  }
  if (tool === 'location.current' && ((a.requestedPrecision !== undefined && a.requestedPrecision !== 'coarse') || (a.maxAgeSeconds !== undefined && (!Number.isInteger(a.maxAgeSeconds) || (a.maxAgeSeconds as number) < 1 || (a.maxAgeSeconds as number) > 300)))) return fail('invalid_request', 'location.current: bad requestedPrecision/maxAgeSeconds')
  if (tool.startsWith('maps.markers.')) {
    if (tool === 'maps.markers.list') return okIf((a.query === undefined || markerText(a.query, 200)) &&
      (a.offset === undefined || (Number.isInteger(a.offset) && (a.offset as number) >= 0 && (a.offset as number) <= 2147483647)) &&
      (a.limit === undefined || (Number.isInteger(a.limit) && (a.limit as number) >= 1 && (a.limit as number) <= 20)), 'maps.markers.list: bad query/offset/limit')
    if (!uuid(a.operationId)) return fail('invalid_request', 'markers: operationId must be a UUID')
    if (tool !== 'maps.markers.create' && !uuid(a.markerId)) return fail('invalid_request', 'markers: markerId must be a UUID')
    if ((tool === 'maps.markers.create' || a.name !== undefined) && !markerText(a.name, 200)) return fail('invalid_request', 'markers: bad name')
    if ((tool === 'maps.markers.create' || a.latitude !== undefined || a.longitude !== undefined) && !coordinate(a)) return fail('invalid_request', 'markers: coordinates must be paired')
    if (a.address !== undefined && !markerText(a.address, 400, true)) return fail('invalid_request', 'markers: bad address')
    if (a.notes !== undefined && !markerText(a.notes, 1000, true)) return fail('invalid_request', 'markers: bad notes')
    if (a.expectedRevision !== undefined && (!Number.isInteger(a.expectedRevision) || (a.expectedRevision as number) < 1 || (a.expectedRevision as number) > 2147483647)) return fail('invalid_request', 'markers: bad expectedRevision')
    if (tool === 'maps.markers.update' && !['name', 'latitude', 'longitude', 'address', 'notes'].some(key => a[key] !== undefined)) return fail('invalid_request', 'markers.update: nothing to update')
  }
  if (tool === 'location.precise' && a.maxAgeSeconds !== undefined && (!Number.isInteger(a.maxAgeSeconds) || (a.maxAgeSeconds as number) < 1 || (a.maxAgeSeconds as number) > 300)) return fail('invalid_request', 'location.precise: bad maxAgeSeconds')
  if (tool === 'maps.search') {
    if (!text(a.query, 200) || ((a.latitude !== undefined || a.longitude !== undefined) && !coordinate(a))) return fail('invalid_request', 'maps.search: bad query/coordinates')
    if (a.radiusMeters !== undefined && (!coordinate(a) || !Number.isFinite(a.radiusMeters) || (a.radiusMeters as number) < 100 || (a.radiusMeters as number) > 100000)) return fail('invalid_request', 'maps.search: radiusMeters must be 100..100000')
  }
  if (tool === 'maps.geocode' && !text(a.address, 200)) return fail('invalid_request', 'maps.geocode: bad address')
  if (['maps.search', 'maps.geocode'].includes(tool) && a.limit !== undefined && (!Number.isInteger(a.limit) || (a.limit as number) < 1 || (a.limit as number) > (tool === 'maps.search' ? 20 : 5))) return fail('invalid_request', 'maps: bad limit')
  if (['maps.reverse-geocode', 'maps.open'].includes(tool) && !coordinate(a)) return fail('invalid_request', `${tool}: coordinates must be paired`)
  if (tool === 'maps.directions' && (!coordinate(a, 'startLatitude', 'startLongitude') || !coordinate(a, 'endLatitude', 'endLongitude') || (a.transport !== undefined && !['driving', 'walking'].includes(a.transport as string)))) return fail('invalid_request', 'maps.directions: bad endpoints/transport')
  if (tool === 'maps.open' && ((a.name !== undefined && !text(a.name, 200)) || (a.mode !== undefined && !['show', 'directions'].includes(a.mode as string)) ||
      (a.transport !== undefined && (a.mode !== 'directions' || !['driving', 'walking', 'transit'].includes(a.transport as string))))) return fail('invalid_request', 'maps.open: bad name/mode/transport')
  if (tool === 'music.catalog-search' && (!text(a.query, 100) || (a.limit !== undefined && (!Number.isInteger(a.limit) || (a.limit as number) < 1 || (a.limit as number) > 20)))) return fail('invalid_request', 'music.catalog-search: bad query/limit')
  if (tool === 'music.library') {
    if (a.kind !== undefined && !['songs', 'albums', 'artists', 'playlists'].includes(a.kind as string)) return fail('invalid_request', 'music.library: bad kind')
    if (a.query !== undefined && !text(a.query, 100)) return fail('invalid_request', 'music.library: bad query')
    if (a.offset !== undefined && (!Number.isInteger(a.offset) || (a.offset as number) < 0 || (a.offset as number) > 10000)) return fail('invalid_request', 'music.library: bad offset')
    if (a.limit !== undefined && (!Number.isInteger(a.limit) || (a.limit as number) < 1 || (a.limit as number) > 50)) return fail('invalid_request', 'music.library: bad limit')
  }
  if (tool === 'music.play-library' && (!['songs', 'albums', 'playlists'].includes(a.kind as string) || !libraryId(a.itemId))) return fail('invalid_request', 'music.play-library: bad kind/itemId')
  if (tool === 'music.search' && !text(a.query, 100)) return fail('invalid_request', 'music.search: bad query')
  if (tool === 'music.play' && a.itemId !== undefined && (typeof a.itemId !== 'string' || !/^\d{1,20}$/.test(a.itemId))) return fail('invalid_request', 'music.play: bad itemId')
  if (tool === 'music.seek' && (!Number.isFinite(a.seconds) || (a.seconds as number) < 0 || (a.seconds as number) > 86400)) return fail('invalid_request', 'music.seek: bad seconds')
  if (['calendar.create', 'reminders.create', 'alarms.create', 'alarms.cancel', 'alarms.open-create'].includes(tool)) {
    if (!uuid(a.operationId)) return fail('invalid_request', 'operationId must be a UUID')
    if (tool === 'alarms.cancel') return uuid(a.alarmId) ? { ok: true } : fail('invalid_request', 'alarms.cancel: bad alarmId')
    if (!text(a.title, 500) || !validZone(a.timeZone)) return fail('invalid_request', 'title/timeZone invalid')
    if (a.notes !== undefined && (typeof a.notes !== 'string' || (a.notes as string).length > 2000)) return fail('invalid_request', 'notes too long')
    if (tool === 'calendar.create') {
      if (!offsetDate(a.start) || !offsetDate(a.end) || Date.parse(a.end as string) <= Date.parse(a.start as string) || Date.parse(a.end as string) - Date.parse(a.start as string) > 31 * 86400000) return fail('invalid_request', 'calendar.create: end must be after start within 31 days')
      if (a.location !== undefined && (typeof a.location !== 'string' || (a.location as string).length > 500)) return fail('invalid_request', 'calendar.create: bad location')
      if (a.allDay !== undefined && typeof a.allDay !== 'boolean') return fail('invalid_request', 'calendar.create: allDay must be boolean')
      if (a.alertMinutesBefore !== undefined && (!Number.isInteger(a.alertMinutesBefore) || (a.alertMinutesBefore as number) < 0 || (a.alertMinutesBefore as number) > 10080)) return fail('invalid_request', 'calendar.create: bad alertMinutesBefore')
    }
    if (tool === 'reminders.create') {
      if (a.dueDate !== undefined && !offsetDate(a.dueDate)) return fail('invalid_request', 'reminders.create: bad dueDate')
      if (a.priority !== undefined && ![0, 1, 5, 9].includes(a.priority as number)) return fail('invalid_request', 'reminders.create: bad priority')
      if (a.notify !== undefined && typeof a.notify !== 'boolean') return fail('invalid_request', 'reminders.create: notify must be boolean')
      if (a.notify === true && a.dueDate === undefined) return fail('invalid_request', 'reminders.create: notify requires dueDate')
    }
    if (['alarms.create', 'alarms.open-create'].includes(tool) && !offsetDate(a.fireDate)) return fail('invalid_request', 'alarm: bad fireDate')
  }
  return { ok: true }
}

const keys = (value: unknown, allowed: string[]) => object(value) && Object.keys(value as object).every(key => allowed.includes(key))
const date = (value: unknown) => text(value, 40) && Number.isFinite(Date.parse(value as string))
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0

/**
 * 出参校验：手机端返回值的键集与值域白名单。
 * 这条是 Agent 侧的验收线——手机端实现与契约不符（多键、改值域、伪造状态）都会被挡下。
 */
export function validateResult(tool: string, value: unknown): Validation {
  if (!object(value)) return fail('invalid_result', 'result must be a JSON object')
  const metadata = ['collectedAt', 'timeZone', 'coverage', 'truncated', 'source', 'availability']
  if (metadata.some(key => (value as Record<string, unknown>)[key] !== undefined && (key === 'truncated' ? typeof (value as Record<string, unknown>)[key] !== 'boolean' : !text((value as Record<string, unknown>)[key], 128)))) return fail('invalid_result', 'bad metadata')
  const v = value as Record<string, unknown>
  if (tool === 'calendar.create') return okIf(keys(v, ['id', 'title', 'start', 'end', 'timeZone', 'allDay', 'operationId', 'status']) && text(v.id, 512) && text(v.title, 500) && offsetDate(v.start) && offsetDate(v.end) && Date.parse(v.start as string) < Date.parse(v.end as string) && validZone(v.timeZone) && typeof v.allDay === 'boolean' && uuid(v.operationId) && v.status === 'created', 'calendar.create result')
  if (tool === 'reminders.create') return okIf(keys(v, ['id', 'title', 'dueDate', 'timeZone', 'notify', 'priority', 'operationId', 'status']) && text(v.id, 512) && text(v.title, 500) && (v.dueDate === null || offsetDate(v.dueDate)) && validZone(v.timeZone) && typeof v.notify === 'boolean' && [0, 1, 5, 9].includes(v.priority as number) && uuid(v.operationId) && v.status === 'created', 'reminders.create result')
  if (tool === 'alarms.open-create') return okIf(keys(v, ['operationId', 'status', 'requiresConfirmation', 'skipUIRequested', 'title', 'fireDate', 'timeZone']) && uuid(v.operationId) && v.status === 'handoff-requested' && ((v.requiresConfirmation === true && v.skipUIRequested === undefined) || (v.skipUIRequested === true && v.requiresConfirmation === undefined)) && text(v.title, 500) && offsetDate(v.fireDate) && validZone(v.timeZone), 'alarms.open-create result')
  const alarmRow = (row: unknown) => keys(row, ['id', 'title', 'fireDate', 'timeZone', 'state']) && uuid((row as Record<string, unknown>).id) && text((row as Record<string, unknown>).title, 500) && offsetDate((row as Record<string, unknown>).fireDate) && validZone((row as Record<string, unknown>).timeZone) && ['scheduled', 'alerting', 'countdown', 'paused', 'unknown'].includes((row as Record<string, unknown>).state as string)
  if (tool === 'alarms.create') { const { operationId, status, ...row } = v; return okIf(uuid(operationId) && status === 'created' && alarmRow(row), 'alarms.create result') }
  if (tool === 'alarms.list') return okIf(keys(v, ['items', 'truncated', 'source']) && v.source === 'whaleness-host-alarms' && typeof v.truncated === 'boolean' && Array.isArray(v.items) && (v.items as unknown[]).length <= 100 && (v.items as unknown[]).every(alarmRow), 'alarms.list result')
  if (tool === 'alarms.cancel') return okIf(keys(v, ['id', 'operationId', 'status']) && uuid(v.id) && uuid(v.operationId) && v.status === 'cancelled', 'alarms.cancel result')
  if (tool === 'calendar.busy') return okIf(keys(v, [...metadata, 'busyIntervals']) && Array.isArray(v.busyIntervals) && (v.busyIntervals as unknown[]).length <= 2000 && (v.busyIntervals as unknown[]).every(row => { const r = row as Record<string, unknown>; return keys(r, ['start', 'end']) && date(r.start) && date(r.end) && Date.parse(r.start as string) < Date.parse(r.end as string) }), 'calendar.busy result')
  if (tool === 'reminders.list') return okIf(keys(v, [...metadata, 'items']) && Array.isArray(v.items) && (v.items as unknown[]).length <= 100 && (v.items as unknown[]).every(row => { const r = row as Record<string, unknown>; return keys(r, ['title', 'completed', 'dueDate']) && typeof r.title === 'string' && (r.title as string).length <= 500 && typeof r.completed === 'boolean' && (r.dueDate === null || date(r.dueDate)) }), 'reminders.list result')
  const marker = (row: unknown) => { const r = row as Record<string, unknown>; return keys(r, ['id', 'name', 'latitude', 'longitude', 'address', 'notes', 'revision', 'createdAt', 'updatedAt']) && uuid(r.id) && markerText(r.name, 200) && coordinate(r) && markerText(r.address, 400, true) && markerText(r.notes, 1000, true) && Number.isSafeInteger(r.revision) && (r.revision as number) > 0 && date(r.createdAt) && date(r.updatedAt) }
  if (tool === 'maps.markers.list') return okIf(keys(v, ['items', 'total', 'offset', 'limit', 'hasMore', 'nextOffset', 'source']) && v.source === 'whaleness-host-markers' &&
    Number.isSafeInteger(v.total) && (v.total as number) >= 0 && Number.isInteger(v.offset) && (v.offset as number) >= 0 && (v.offset as number) <= 2147483647 && Number.isInteger(v.limit) && (v.limit as number) >= 1 && (v.limit as number) <= 20 &&
    Array.isArray(v.items) && (v.items as unknown[]).length <= (v.limit as number) && (v.items as unknown[]).length <= Math.max((v.total as number) - (v.offset as number), 0) && (v.items as unknown[]).every(marker) && typeof v.hasMore === 'boolean' && v.hasMore === ((v.offset as number) + (v.items as unknown[]).length < (v.total as number)) &&
    (v.hasMore ? (v.items as unknown[]).length > 0 && v.nextOffset === (v.offset as number) + (v.items as unknown[]).length : v.nextOffset === null), 'maps.markers.list result')
  if (['maps.markers.create', 'maps.markers.update'].includes(tool)) return okIf(keys(v, ['marker', 'operationId', 'status', 'replayed', 'source']) && marker(v.marker) && uuid(v.operationId) && typeof v.replayed === 'boolean' && v.source === 'whaleness-host-markers' && v.status === (tool === 'maps.markers.create' ? 'created' : 'updated'), `${tool} result`)
  if (tool === 'maps.markers.delete') return okIf(keys(v, ['markerId', 'operationId', 'status', 'existed', 'replayed', 'source']) && uuid(v.markerId) && uuid(v.operationId) && v.status === 'deleted' && typeof v.existed === 'boolean' && typeof v.replayed === 'boolean' && v.source === 'whaleness-host-markers', 'maps.markers.delete result')
  if (tool === 'location.precise') return okIf(keys(v, ['latitude', 'longitude', 'precision', 'horizontalAccuracyMeters', 'sampledAt']) && coordinate(v) && v.precision === 'precise' && number(v.horizontalAccuracyMeters) && date(v.sampledAt), 'location.precise result')
  if (['maps.search', 'maps.geocode', 'maps.reverse-geocode'].includes(tool)) return okIf(keys(v, ['items', 'truncated', 'source']) && ['apple-maps', 'android-geocoder'].includes(v.source as string) && typeof v.truncated === 'boolean' && Array.isArray(v.items) && (v.items as unknown[]).length <= (tool === 'maps.search' ? 20 : 5) && (v.items as unknown[]).every(row => { const r = row as Record<string, unknown>; return keys(r, ['name', 'latitude', 'longitude', 'address']) && coordinate(r) && typeof r.name === 'string' && (r.name as string).length <= 200 && typeof r.address === 'string' && (r.address as string).length <= 400 }), `${tool} result`)
  if (tool === 'maps.directions') return okIf(keys(v, ['routes', 'transport', 'truncated', 'estimatedAt', 'source']) && v.source === 'apple-maps' && ['driving', 'walking'].includes(v.transport as string) && typeof v.truncated === 'boolean' && date(v.estimatedAt) && Array.isArray(v.routes) && (v.routes as unknown[]).length <= 3 && (v.routes as unknown[]).every(row => { const r = row as Record<string, unknown>; return keys(r, ['name', 'distanceMeters', 'expectedTravelSeconds', 'steps', 'stepsTruncated']) && typeof r.name === 'string' && (r.name as string).length <= 200 && number(r.distanceMeters) && number(r.expectedTravelSeconds) && typeof r.stepsTruncated === 'boolean' && Array.isArray(r.steps) && (r.steps as unknown[]).length <= 40 && (r.steps as unknown[]).every(step => { const s = step as Record<string, unknown>; return keys(s, ['instruction', 'distanceMeters']) && typeof s.instruction === 'string' && (s.instruction as string).length <= 160 && number(s.distanceMeters) }) }), 'maps.directions result')
  if (tool === 'maps.open') return okIf(keys(v, ['status', 'latitude', 'longitude', 'name', 'mode', 'transport']) && ['ready', 'handoff-requested'].includes(v.status as string) && coordinate(v) && typeof v.name === 'string' && (v.name as string).length <= 200 && ['show', 'directions'].includes(v.mode as string) && (v.mode === 'directions' ? ['driving', 'walking', 'transit'].includes(v.transport as string) : v.transport === undefined), 'maps.open result')
  if (tool === 'location.current') return okIf(keys(v, ['latitude', 'longitude', 'precision', 'horizontalAccuracyMeters', 'sampledAt']) && Number.isFinite(v.latitude) && Math.abs(v.latitude as number) <= 90 && Number.isFinite(v.longitude) && Math.abs(v.longitude as number) <= 180 && v.precision === 'coarse' && number(v.horizontalAccuracyMeters) && (v.horizontalAccuracyMeters as number) >= 1500 && date(v.sampledAt), 'location.current result')
  if (tool === 'music.catalog-search') return okIf(keys(v, ['items', 'source']) && v.source === 'apple-music-catalog' && Array.isArray(v.items) && (v.items as unknown[]).length <= 20 && (v.items as unknown[]).every(row => { const r = row as Record<string, unknown>; return keys(r, ['id', 'title', 'artist', 'album', 'url', 'artworkURL', 'durationSeconds']) && musicDetails(r) && typeof r.id === 'string' && /^catalog:[0-9]{1,20}$/.test(r.id) && text(r.title, 500) &&
    ['artist', 'album'].every(key => r[key] === undefined || (typeof r[key] === 'string' && (r[key] as string).length <= 500)) && (r.url === undefined || appleMusicURL(r.url) !== null) }), 'music.catalog-search result')
  const androidLibrary = v.source === 'android-media-store'
  if (tool === 'music.library') return okIf(keys(v, ['items', 'kind', 'offset', 'limit', 'hasMore', 'nextOffset', 'pagingLimitReached', 'source', 'scope', 'downloadedOnly', 'status']) &&
    ['songs', 'albums', 'artists', 'playlists'].includes(v.kind as string) && Number.isInteger(v.offset) && (v.offset as number) >= 0 && (v.offset as number) <= 10000 &&
    Number.isInteger(v.limit) && (v.limit as number) >= 1 && (v.limit as number) <= 50 && typeof v.hasMore === 'boolean' &&
    Array.isArray(v.items) && (v.items as unknown[]).length <= (v.limit as number) && (v.items as unknown[]).every(row => { const r = row as Record<string, unknown>; return keys(r, ['id', 'title', 'artist', 'album', 'url', 'artworkURL', 'durationSeconds']) && musicDetails(r, androidLibrary) && (r.url === undefined || (!androidLibrary && appleMusicURL(r.url) !== null)) && (androidLibrary ? /^library:android:songs:[1-9][0-9]{0,18}$/.test(r.id as string) : libraryId(r.id)) && typeof r.title === 'string' && (r.title as string).length <= 500 &&
      ['artist', 'album'].every(key => r[key] === undefined || (typeof r[key] === 'string' && (r[key] as string).length <= 500)) }) &&
    typeof v.pagingLimitReached === 'boolean' && v.pagingLimitReached === (v.hasMore && (v.offset as number) + (v.items as unknown[]).length > 10000) &&
    (v.hasMore && !v.pagingLimitReached ? (v.items as unknown[]).length > 0 && v.nextOffset === (v.offset as number) + (v.items as unknown[]).length : v.nextOffset === null) &&
    (androidLibrary ? v.kind === 'songs' && v.scope === 'device-shared-audio' && v.downloadedOnly === true : v.source === 'apple-music-library' && v.scope === 'device-synced-personal-library' && v.downloadedOnly === false) &&
    v.status === ((v.items as unknown[]).length ? 'ok' : 'empty-in-requested-scope'), 'music.library result')
  if (tool === 'music.search') return okIf(keys(v, [...metadata, 'items']) && Array.isArray(v.items) && (v.items as unknown[]).length <= 20 && (v.items as unknown[]).every(row => { const r = row as Record<string, unknown>; return keys(r, v.source === 'android-media-store' ? ['id', 'title', 'artist', 'album', 'artworkURL', 'durationSeconds'] : ['id', 'title', 'artist']) && (v.source !== 'android-media-store' || (musicDetails(r, true) && (r.album === undefined || (typeof r.album === 'string' && (r.album as string).length <= 500)))) && typeof r.id === 'string' && /^\d{1,20}$/.test(r.id) && typeof r.title === 'string' && (r.title as string).length <= 500 && typeof r.artist === 'string' && (r.artist as string).length <= 500 }), 'music.search result')
  if (tool.startsWith('music.') && ['android-media-store', 'android-media-session'].includes(v.source as string)) return okIf(keys(v, ['playbackState', 'playbackSeconds', 'requested', 'source', 'status', 'playerPackage', 'track']) && Number.isInteger(v.playbackState) && (v.playbackState as number) >= 0 && (v.playbackState as number) <= 5 && (v.playbackSeconds === undefined || number(v.playbackSeconds)) && (v.requested === undefined || v.requested === tool) && (v.status === undefined || v.status === 'handoff-requested') && (v.playerPackage === undefined || (text(v.playerPackage, 255) && /^[A-Za-z0-9_.]+$/.test(v.playerPackage as string))) && (v.track === undefined || (keys(v.track, ['title', 'artist', 'album']) && Object.values(v.track as object).every(item => typeof item === 'string' && (item as string).length <= 500))), `${tool} (android) result`)
  if (tool.startsWith('music.')) return okIf(keys(v, ['playbackState', 'playbackSeconds', 'requested']) && Number.isInteger(v.playbackState) && (v.playbackState as number) >= 0 && (v.playbackState as number) <= 5 && (v.playbackSeconds === undefined || number(v.playbackSeconds)) && (v.requested === undefined || v.requested === tool), `${tool} result`)
  if (tool === 'health.daily-summary') {
    if (!(v.steps === null || number(v.steps)) || !(v.sleepMinutes === null || number(v.sleepMinutes))) return fail('invalid_result', 'health.daily-summary: steps/sleepMinutes must be null or non-negative numbers')
    // 旧版手机保留原始响应；v2 是固定摘要 schema，绝不接受任意 HealthKit 记录。
    if (v.schemaVersion === undefined) return okIf(keys(v, [...metadata, 'steps', 'sleepMinutes']), 'health.daily-summary v1 result')
    if (v.schemaVersion !== 2 || !keys(v, [...metadata, 'steps', 'sleepMinutes', 'schemaVersion', 'metrics', 'start', 'end']) ||
        !offsetDate(v.start) || !offsetDate(v.end) || !validZone(v.timeZone)) return fail('invalid_result', 'health.daily-summary: bad v2 envelope')
    const start = Date.parse(v.start as string), end = Date.parse(v.end as string)
    if (end <= start || end - start > 8 * 86400000) return fail('invalid_result', 'health.daily-summary: range invalid')
    const definitions: Record<string, [string, string]> = {
      steps: ['count', 'sum'], sleepMinutes: ['min', 'union-duration'], walkingRunningDistance: ['m', 'sum'],
      flightsClimbed: ['count', 'sum'], activeEnergy: ['kcal', 'sum'], basalEnergy: ['kcal', 'sum'], exerciseMinutes: ['min', 'sum'],
      heartRate: ['bpm', 'average'], restingHeartRate: ['bpm', 'average'], heartRateVariability: ['ms', 'average'],
      oxygenSaturation: ['%', 'average'], respiratoryRate: ['breaths/min', 'average'], bodyMass: ['kg', 'latest'],
    }
    const metrics = v.metrics
    if (!object(metrics) || !keys(metrics, Object.keys(definitions)) || Object.keys(metrics as object).length !== Object.keys(definitions).length) return fail('invalid_result', 'health.daily-summary: metrics must contain exactly 13 entries')
    const metricRows = metrics as Record<string, Record<string, unknown>>
    for (const [name, [unit, aggregation]] of Object.entries(definitions)) {
      const row = metricRows[name]
      const rowKeys = name === 'bodyMass' ? ['value', 'unit', 'aggregation', 'recordedAt'] : ['value', 'unit', 'aggregation']
      if (!row || !keys(row, rowKeys) || row.unit !== unit || row.aggregation !== aggregation || !(row.value === null || number(row.value))) return fail('invalid_result', `health.daily-summary: bad metric ${name}`)
      if (name === 'oxygenSaturation' && (row.value as number) > 100) return fail('invalid_result', 'health.daily-summary: oxygenSaturation must be <= 100')
      if (name === 'bodyMass' && (row.value === null ? row.recordedAt !== undefined : !offsetDate(row.recordedAt) || Date.parse(row.recordedAt as string) < start || Date.parse(row.recordedAt as string) > end)) return fail('invalid_result', 'health.daily-summary: bodyMass recordedAt must be inside range')
    }
    const m = metrics as Record<string, Record<string, unknown>>
    return okIf(m.steps!.value === v.steps && m.sleepMinutes!.value === v.sleepMinutes, 'health.daily-summary: metrics inconsistent with top-level')
  }
  if (tool !== 'photos.select' || !keys(v, ['images']) || !Array.isArray(v.images) || (v.images as unknown[]).length !== 1) return fail('invalid_result', 'photos.select: exactly one image required')
  return okIf((v.images as unknown[]).every(image => { const r = image as Record<string, unknown>; return keys(r, ['mediaType', 'width', 'height', 'data']) && r.mediaType === 'image/jpeg' &&
    Number.isInteger(r.width) && (r.width as number) > 0 && (r.width as number) <= 768 &&
    Number.isInteger(r.height) && (r.height as number) > 0 && (r.height as number) <= 768 &&
    typeof r.data === 'string' && (r.data as string).length <= 87384 && /^[A-Za-z0-9+/]+={0,2}$/.test(r.data as string) &&
    Buffer.from(r.data as string, 'base64').length <= 65536 && Buffer.from(r.data as string, 'base64').toString('base64') === r.data }), 'photos.select result')
}

function fail(code: 'invalid_request' | 'invalid_result', message: string): Validation {
  return { ok: false, code, message }
}
function okIf(condition: boolean, message: string): Validation {
  return condition ? { ok: true } : fail('invalid_result', message)
}

/** 是否是写入类工具（供断线降级判定使用）。 */
export function isWriteTool(tool: string): boolean {
  return (WRITES as readonly string[]).includes(tool)
}
