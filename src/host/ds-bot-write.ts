/**
 * DS Bot 写端点的**白名单与参数校验**（issue IL2S3S 读写扩展）。
 *
 * 这一层只做纯函数的事：把客户端送来的写请求收敛为 DS Bot 真正接受的字段集，
 * 拒绝未知字段与危险字段（`workDir` / `permission` / `parent` / `always` 等）。
 * 网络调用、可见性前置校验、幂等与响应过滤在 `ws-ds-bot.ts`。
 *
 * 只开放团队协作需要的写面：发消息、答卡片/审批、停止/恢复、群聊与 Bot 管理、
 * 目标/任务面板。附件 staging、渠道/密钥/供应商/电脑操作/会话库管理不在这里。
 */

const MAX_PAYLOAD_BYTES = 64 * 1024
const MAX_ID = 512
const MAX_TEXT = 32 * 1024
const MAX_INSTRUCTIONS = 16 * 1024
const MAX_STRING = 8 * 1024
const MAX_NAME = 128

export const DS_BOT_WRITE_ENDPOINTS = new Set([
  'send',
  'answer-question',
  'view-reply',
  'approval-answer',
  'dismiss-question',
  'dismiss-view',
  'stop-member-work',
  'stop-room-work',
  'resume-room-pause',
  'stop-chat',
  'stop-agent',
  'stop-subagent',
  'resume',
  'resume-work',
  'abandon-work',
  'cancel-work',
  'group-new-part',
  'goal-draft',
  'goal-control',
  'task-note',
  'task-cancel',
  'room-todo',
  'create-room',
  'update-room',
  'delete-room',
  'create-bot',
  'update-bot',
  'duplicate-bot',
  'delete-bot',
  'set-main',
  'set-flags',
])

/** 会改动团队全局结构、需要设备「全部授权根」的端点（其余只需目标可见）。 */
export const DS_BOT_WRITE_ALL_ROOTS_ENDPOINTS = new Set([
  'create-bot', 'duplicate-bot', 'delete-bot', 'set-main',
])

export type DsBotWriteNormalization =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; code: 'ds-bot/unsupported' | 'ds-bot/invalid-params' | 'ds-bot/payload-too-large'; error: string }

class Invalid extends Error {}

function invalid(message: string): never {
  throw new Invalid(message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function onlyKeys(input: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) invalid(`field ${key} is not allowed for this endpoint`)
  }
}

function requireString(input: Record<string, unknown>, key: string, max = MAX_STRING): string {
  const value = input[key]
  if (typeof value !== 'string' || value.trim() === '') invalid(`${key} must be a non-empty string`)
  if (value.length > max) invalid(`${key} is too long`)
  return value
}

function optionalString(input: Record<string, unknown>, key: string, max = MAX_STRING): string | undefined {
  const value = input[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.trim() === '') invalid(`${key} must be a non-empty string`)
  if (value.length > max) invalid(`${key} is too long`)
  return value
}

function optionalNullableString(input: Record<string, unknown>, key: string, max = MAX_STRING): string | null | undefined {
  const value = input[key]
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  if (typeof value !== 'string') invalid(`${key} must be a string or null`)
  if (value.length > max) invalid(`${key} is too long`)
  return value
}

function optionalBoolean(input: Record<string, unknown>, key: string): boolean | undefined {
  const value = input[key]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') invalid(`${key} must be a boolean`)
  return value
}

function optionalEnum<T extends string>(input: Record<string, unknown>, key: string, allowed: readonly T[]): T | undefined {
  const value = input[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !allowed.includes(value as T)) invalid(`${key} is not allowed`)
  return value as T
}

function optionalInt(input: Record<string, unknown>, key: string): number | undefined {
  const value = input[key]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) invalid(`${key} must be a non-negative integer`)
  return value
}

function requireIdList(input: Record<string, unknown>, key: string, min: number, max: number): string[] {
  const value = input[key]
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid(`${key} must be an array of ${min}..${max} ids`)
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '' || item.length > MAX_ID) invalid(`${key} contains an invalid id`)
    out.push(item)
  }
  if (new Set(out).size !== out.length) invalid(`${key} must not contain duplicate ids`)
  return out
}

function optionalIdList(input: Record<string, unknown>, key: string, min = 0, max = 100): string[] | undefined {
  if (input[key] === undefined) return undefined
  return requireIdList(input, key, min, max)
}

function cloneJson(value: unknown, depth = 0): unknown {
  if (depth > 8) invalid('values is too deeply nested')
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid('values contains a non-finite number')
    return value
  }
  if (Array.isArray(value)) {
    if (value.length > 200) invalid('values array is too long')
    return value.map(item => cloneJson(item, depth + 1))
  }
  if (isRecord(value)) {
    if (Object.keys(value).length > 100) invalid('values object is too large')
    const out: Record<string, unknown> = {}
    for (const [key, field] of Object.entries(value)) {
      if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(key)) invalid('values contains an invalid key')
      out[key] = cloneJson(field, depth + 1)
    }
    return out
  }
  invalid('values contains an unsupported value')
}

function validateAnswer(input: Record<string, unknown>): Record<string, unknown> {
  onlyKeys(input, ['selected', 'custom'])
  const out: Record<string, unknown> = {}
  if (input.selected !== undefined) {
    if (!Array.isArray(input.selected) || input.selected.length > 64) invalid('answer.selected must be an array of strings')
    const selected: string[] = []
    for (const item of input.selected) {
      if (typeof item !== 'string' || item.length > 2048) invalid('answer.selected contains an invalid value')
      selected.push(item)
    }
    out.selected = selected
  }
  if (input.custom !== undefined) {
    if (typeof input.custom !== 'string' || input.custom.length > MAX_STRING) invalid('answer.custom must be a string')
    out.custom = input.custom
  }
  if (Object.keys(out).length === 0) invalid('answer needs selected or custom')
  return out
}

function validateViewValues(value: unknown): unknown {
  const serialized = JSON.stringify(value)
  if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') > 16 * 1024) invalid('values is too large')
  return cloneJson(value)
}

function normalizeEndpoint(endpoint: string, input: Record<string, unknown>): Record<string, unknown> {
  switch (endpoint) {
    case 'send': {
      onlyKeys(input, ['sessionId', 'text', 'mode'])
      const out: Record<string, unknown> = {
        sessionId: requireString(input, 'sessionId', MAX_ID),
        text: requireString(input, 'text', MAX_TEXT),
      }
      const mode = optionalEnum(input, 'mode', ['queue', 'steer'] as const)
      if (mode !== undefined) out.mode = mode
      return out
    }
    case 'answer-question': {
      onlyKeys(input, ['sessionId', 'questionId', 'answer'])
      if (!isRecord(input.answer)) invalid('answer must be an object')
      return {
        sessionId: requireString(input, 'sessionId', MAX_ID),
        questionId: requireString(input, 'questionId', MAX_ID),
        answer: validateAnswer(input.answer),
      }
    }
    case 'view-reply': {
      onlyKeys(input, ['sessionId', 'viewId', 'action', 'values'])
      const out: Record<string, unknown> = {
        sessionId: requireString(input, 'sessionId', MAX_ID),
        viewId: requireString(input, 'viewId', MAX_ID),
        action: requireString(input, 'action', 128),
      }
      if (input.values !== undefined) out.values = validateViewValues(input.values)
      return out
    }
    case 'approval-answer': {
      onlyKeys(input, ['id', 'choice'])
      return {
        id: requireString(input, 'id', MAX_ID),
        choice: optionalEnum(input, 'choice', ['allow', 'reject'] as const) ?? invalid('choice must be allow or reject'),
      }
    }
    case 'dismiss-question':
    case 'dismiss-view': {
      onlyKeys(input, ['sessionId'])
      return { sessionId: requireString(input, 'sessionId', MAX_ID) }
    }
    case 'stop-room-work':
    case 'resume-room-pause': {
      onlyKeys(input, ['roomId'])
      return { roomId: requireString(input, 'roomId', MAX_ID) }
    }
    case 'stop-member-work': {
      onlyKeys(input, ['roomId', 'botId'])
      return { roomId: requireString(input, 'roomId', MAX_ID), botId: requireString(input, 'botId', MAX_ID) }
    }
    case 'stop-chat': {
      onlyKeys(input, ['botId'])
      return { botId: requireString(input, 'botId', MAX_ID) }
    }
    case 'stop-agent': {
      onlyKeys(input, ['agentId', 'sessionId'])
      const out: Record<string, unknown> = { agentId: requireString(input, 'agentId', MAX_ID) }
      const sessionId = optionalString(input, 'sessionId', MAX_ID)
      if (sessionId !== undefined) out.sessionId = sessionId
      return out
    }
    case 'stop-subagent': {
      onlyKeys(input, ['sessionId', 'parentSessionId'])
      const out: Record<string, unknown> = { sessionId: requireString(input, 'sessionId', MAX_ID) }
      const parent = optionalString(input, 'parentSessionId', MAX_ID)
      if (parent !== undefined) out.parentSessionId = parent
      return out
    }
    case 'resume': {
      onlyKeys(input, ['botId', 'sessionId', 'roomId'])
      const out: Record<string, unknown> = { botId: requireString(input, 'botId', MAX_ID) }
      const sessionId = optionalString(input, 'sessionId', MAX_ID)
      const roomId = optionalString(input, 'roomId', MAX_ID)
      if (sessionId !== undefined) out.sessionId = sessionId
      if (roomId !== undefined) out.roomId = roomId
      return out
    }
    case 'resume-work':
    case 'abandon-work': {
      onlyKeys(input, ['id'])
      return { id: requireString(input, 'id', MAX_ID) }
    }
    case 'cancel-work': {
      onlyKeys(input, ['id', 'reason'])
      const out: Record<string, unknown> = { id: requireString(input, 'id', MAX_ID) }
      const reason = optionalString(input, 'reason', 2048)
      if (reason !== undefined) out.reason = reason
      return out
    }
    case 'group-new-part': {
      onlyKeys(input, ['roomId', 'botIds'])
      const out: Record<string, unknown> = { roomId: requireString(input, 'roomId', MAX_ID) }
      const botIds = optionalIdList(input, 'botIds', 1, 100)
      if (botIds !== undefined) out.botIds = botIds
      return out
    }
    case 'goal-draft': {
      onlyKeys(input, ['roomId', 'text'])
      return { roomId: requireString(input, 'roomId', MAX_ID), text: requireString(input, 'text', MAX_TEXT) }
    }
    case 'goal-control': {
      onlyKeys(input, ['roomId', 'goalId', 'action', 'stopWork'])
      const out: Record<string, unknown> = {
        roomId: requireString(input, 'roomId', MAX_ID),
        goalId: requireString(input, 'goalId', MAX_ID),
        action: optionalEnum(input, 'action', ['pause', 'resume', 'stop', 'clear'] as const) ?? invalid('action is not allowed'),
      }
      const stopWork = optionalBoolean(input, 'stopWork')
      if (stopWork !== undefined) out.stopWork = stopWork
      return out
    }
    case 'task-note': {
      onlyKeys(input, ['roomId', 'id', 'text'])
      return {
        roomId: requireString(input, 'roomId', MAX_ID),
        id: requireString(input, 'id', MAX_ID),
        text: requireString(input, 'text', MAX_STRING),
      }
    }
    case 'task-cancel': {
      onlyKeys(input, ['roomId', 'id'])
      return { roomId: requireString(input, 'roomId', MAX_ID), id: requireString(input, 'id', MAX_ID) }
    }
    case 'room-todo': {
      onlyKeys(input, ['roomId', 'action', 'id', 'done'])
      const roomId = requireString(input, 'roomId', MAX_ID)
      const action = optionalEnum(input, 'action', ['clear', 'remove', 'done'] as const)
      if (action === 'clear') return { roomId, action: 'clear' }
      if (action === 'remove') return { roomId, action: 'remove', id: requireString(input, 'id', MAX_ID) }
      const out: Record<string, unknown> = { roomId, id: requireString(input, 'id', MAX_ID) }
      const done = optionalBoolean(input, 'done')
      if (done !== undefined) out.done = done
      return out
    }
    case 'create-room': {
      onlyKeys(input, ['members', 'name', 'admin', 'greet'])
      const members = requireIdList(input, 'members', 2, 100)
      const admin = optionalString(input, 'admin', MAX_ID)
      if (admin !== undefined && !members.includes(admin)) invalid('admin must be one of the members')
      const out: Record<string, unknown> = { members }
      const name = optionalString(input, 'name', MAX_NAME)
      if (name !== undefined) out.name = name
      if (admin !== undefined) out.admin = admin
      const greet = optionalBoolean(input, 'greet')
      if (greet !== undefined) out.greet = greet
      return out
    }
    case 'update-room': {
      onlyKeys(input, ['id', 'name', 'notice', 'mode', 'admin', 'members', 'add', 'remove', 'section', 'sectionId'])
      const out: Record<string, unknown> = { id: requireString(input, 'id', MAX_ID) }
      const name = optionalString(input, 'name', MAX_NAME)
      if (name !== undefined) out.name = name
      const notice = optionalString(input, 'notice', MAX_STRING)
      if (notice !== undefined) out.notice = notice
      const mode = optionalEnum(input, 'mode', ['admin', 'everyone'] as const)
      if (mode !== undefined) out.mode = mode
      const admin = optionalString(input, 'admin', MAX_ID)
      if (admin !== undefined) out.admin = admin
      const members = optionalIdList(input, 'members', 2, 100)
      if (members !== undefined) out.members = members
      const add = optionalIdList(input, 'add', 1, 100)
      if (add !== undefined) out.add = add
      const remove = optionalIdList(input, 'remove', 1, 100)
      if (remove !== undefined) out.remove = remove
      const section = optionalString(input, 'section', 128)
      if (section !== undefined) out.section = section
      const sectionId = optionalNullableString(input, 'sectionId', 128)
      if (sectionId !== undefined) out.sectionId = sectionId
      return out
    }
    case 'delete-room': {
      onlyKeys(input, ['id'])
      return { id: requireString(input, 'id', MAX_ID) }
    }
    case 'create-bot': {
      onlyKeys(input, ['name', 'role', 'color', 'instructions', 'brief', 'model', 'effort', 'agentPreset', 'section', 'sectionId'])
      const out: Record<string, unknown> = { name: requireString(input, 'name', MAX_NAME) }
      const role = optionalString(input, 'role', MAX_NAME)
      if (role !== undefined) out.role = role
      const color = optionalString(input, 'color', 64)
      if (color !== undefined) out.color = color
      const instructions = optionalString(input, 'instructions', MAX_INSTRUCTIONS)
      if (instructions !== undefined) out.instructions = instructions
      const brief = optionalString(input, 'brief', MAX_STRING)
      if (brief !== undefined) out.brief = brief
      const model = optionalString(input, 'model', 256)
      if (model !== undefined) out.model = model
      const effort = optionalString(input, 'effort', 64)
      if (effort !== undefined) out.effort = effort
      const agentPreset = optionalString(input, 'agentPreset', 256)
      if (agentPreset !== undefined) out.agentPreset = agentPreset
      const section = optionalString(input, 'section', 128)
      if (section !== undefined) out.section = section
      const sectionId = optionalNullableString(input, 'sectionId', 128)
      if (sectionId !== undefined) out.sectionId = sectionId
      return out
    }
    case 'update-bot': {
      onlyKeys(input, ['id', 'name', 'role', 'color', 'instructions', 'brief', 'model', 'effort', 'agentPreset', 'section', 'sectionId'])
      const out: Record<string, unknown> = { id: requireString(input, 'id', MAX_ID) }
      for (const key of ['name', 'role', 'color', 'instructions', 'brief', 'model', 'effort', 'agentPreset', 'section', 'sectionId'] as const) {
        if (input[key] === undefined) continue
        if (key === 'sectionId') {
          const value = optionalNullableString(input, key, 128)
          if (value !== undefined) out[key] = value
          continue
        }
        const max = key === 'name' || key === 'role' ? MAX_NAME : key === 'instructions' ? MAX_INSTRUCTIONS : key === 'brief' ? MAX_STRING : 256
        const value = optionalString(input, key, max)
        if (value !== undefined) out[key] = value
      }
      if (Object.keys(out).length === 1) invalid('update-bot needs at least one changed field')
      return out
    }
    case 'duplicate-bot':
    case 'delete-bot': {
      onlyKeys(input, ['id'])
      return { id: requireString(input, 'id', MAX_ID) }
    }
    case 'set-main': {
      onlyKeys(input, ['id', 'main', 'primary', 'replace'])
      const out: Record<string, unknown> = { id: requireString(input, 'id', MAX_ID) }
      const main = optionalBoolean(input, 'main')
      if (main !== undefined) out.main = main
      const primary = optionalBoolean(input, 'primary')
      if (primary !== undefined) out.primary = primary
      const replace = optionalString(input, 'replace', MAX_ID)
      if (replace !== undefined) out.replace = replace
      return out
    }
    case 'set-flags': {
      onlyKeys(input, ['id', 'pinned', 'hidden', 'sectionId'])
      const out: Record<string, unknown> = { id: requireString(input, 'id', MAX_ID) }
      const pinned = optionalBoolean(input, 'pinned')
      if (pinned !== undefined) out.pinned = pinned
      const hidden = optionalBoolean(input, 'hidden')
      if (hidden !== undefined) out.hidden = hidden
      const sectionId = optionalNullableString(input, 'sectionId', 128)
      if (sectionId !== undefined) out.sectionId = sectionId
      if (Object.keys(out).length === 1) invalid('set-flags needs at least one flag')
      return out
    }
    default:
      invalid('endpoint is not writable')
  }
}

export function normalizeDsBotWrite(endpoint: string, rawPayload: unknown): DsBotWriteNormalization {
  if (!DS_BOT_WRITE_ENDPOINTS.has(endpoint)) {
    return { ok: false, code: 'ds-bot/unsupported', error: `DS Bot endpoint is not writable here: ${endpoint}` }
  }
  if (rawPayload !== undefined && !isRecord(rawPayload)) {
    return { ok: false, code: 'ds-bot/invalid-params', error: 'DS Bot write payload must be an object' }
  }
  const input = isRecord(rawPayload) ? rawPayload : {}
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > MAX_PAYLOAD_BYTES) {
    return { ok: false, code: 'ds-bot/payload-too-large', error: 'DS Bot write payload is too large' }
  }
  try {
    return { ok: true, payload: normalizeEndpoint(endpoint, input) }
  } catch (error) {
    if (error instanceof Invalid) return { ok: false, code: 'ds-bot/invalid-params', error: error.message }
    throw error
  }
}
