/**
 * 客户端环境申报（`X-DSH-Client` 头）→ 会话里的一行「环境简报」。
 *
 * ## 这是什么
 *
 * dsh-Chat 握手与每次带 body 的 REST 调用都会带一个 JSON 头，说明**这一轮是谁在驱动**：
 * 客户端名/版本、平台与系统版本、屏幕逻辑尺寸、界面语言、主题、字号。桥把它压成一行
 * 短文本，在「该会话第一次见到这个客户端画像」时插到用户消息前面，让模型知道
 * 「对面是窄屏手机、深色、中文」，从而少写宽表格、按语言组织回答。
 *
 * ## 为什么做成「只在变化时注一次」
 *
 * 每轮都注 = 每轮改写前缀，提示缓存全失效，而且会把用户消息越撑越长。同一客户端
 * 连续说话时画像没变，一个字都不该多。换端（手机 ↔ CLI）、切语言、转屏这类变化才重注。
 * 如今由内核 `RuntimeContextProjection` 对 runtime-context 快照做 diff 去重，
 * 桥侧只负责按会话记「最近一次画像」，不再自己按指纹判断要不要插。
 *
 * ## 为什么失败一律静默
 *
 * 这个头是**申报**，不是协议契约：客户端可以不发、可以发坏 JSON、可以只发一半字段。
 * 任何情况下都退化成「没有简报」，绝不能让发消息失败 —— 与图片交接同一条纪律。
 */

import type { PromptContentPart } from './chat-contracts.ts'
import { type HostLocale, pick } from './i18n.ts'

/** 客户端申报的头名（小写，Node 的入站头都是小写）。 */
export const CLIENT_BRIEF_HEADER = 'x-dsh-client'

/** 屏幕逻辑尺寸（dp / CSS px）与像素密度。 */
export interface ClientScreen {
  w: number
  h: number
  dpr?: number
}

/**
 * 解析后的客户端画像。
 *
 * 字段全部可缺：老客户端不带、或客户端自己拿不到（比如鸿蒙上取系统版本失败）。
 * 缺省的字段在简报里直接省略，不写「未知」—— 那只会浪费 token。
 */
export interface ClientProfile {
  name?: string
  version?: string
  platform?: string
  osVersion?: string
  /** BCP-47 语言标签，如 `zh-Hans` / `en-US`。 */
  locale?: string
  theme?: string
  fontScale?: number
  /** 主要输入方式：touch / mouse / keyboard。 */
  input?: string
  screen?: ClientScreen
}

/** 单个短字段的上限（防止有人往头里塞长文本，把简报变成小型攻击面）。 */
const MAX_TEXT = 32
/** 记录「这个会话最近一次画像」的上限；超出就整体清空（内存兜底，不做 LRU 花活）。 */
const MAX_SESSIONS = 1000
/** 窄屏判据（dp）：低于此宽度的手机按窄屏排版对待。 */
const NARROW_SCREEN_DP = 600

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.replace(/[\r\n\t]+/g, ' ').trim()
  if (trimmed === '') return undefined
  return trimmed.length > MAX_TEXT ? trimmed.slice(0, MAX_TEXT) : trimmed
}

function number(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  if (value < min || value > max) return undefined
  return value
}

function screenOf(value: unknown): ClientScreen | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const w = number(raw.w, 120, 10000)
  const h = number(raw.h, 120, 10000)
  if (w === undefined || h === undefined) return undefined
  const dpr = number(raw.dpr, 0.5, 8)
  return dpr === undefined ? { w, h } : { w, h, dpr }
}

/** 解析头值；不是对象、或一个可用字段都没有，就算「没申报」。 */
export function parseClientBrief(header: string | string[] | undefined): ClientProfile | undefined {
  const value = Array.isArray(header) ? header[0] : header
  if (typeof value !== 'string' || value.trim() === '') return undefined
  let raw: unknown
  try {
    raw = JSON.parse(value)
  } catch {
    return undefined
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const profile: ClientProfile = {}
  const name = text(record.name)
  if (name !== undefined) profile.name = name
  const version = text(record.version)
  if (version !== undefined) profile.version = version
  const platform = text(record.platform)
  if (platform !== undefined) profile.platform = platform
  const osVersion = text(record.osVersion)
  if (osVersion !== undefined) profile.osVersion = osVersion
  const locale = text(record.locale)
  if (locale !== undefined) profile.locale = locale
  const theme = text(record.theme)
  if (theme !== undefined) profile.theme = theme
  const input = text(record.input)
  if (input !== undefined) profile.input = input
  const fontScale = number(record.fontScale, 0.5, 3)
  if (fontScale !== undefined && fontScale !== 1) profile.fontScale = fontScale
  const screen = screenOf(record.screen)
  if (screen !== undefined) profile.screen = screen
  return Object.keys(profile).length === 0 ? undefined : profile
}

/** 画像指纹：字段顺序固定，用于判断「同一会话的客户端有没有变」。 */
export function clientBriefFingerprint(profile: ClientProfile): string {
  return JSON.stringify([
    profile.name ?? '',
    profile.version ?? '',
    profile.platform ?? '',
    profile.osVersion ?? '',
    profile.locale ?? '',
    profile.theme ?? '',
    profile.fontScale ?? 0,
    profile.screen?.w ?? 0,
    profile.screen?.h ?? 0,
    profile.screen?.dpr ?? 0,
    profile.input ?? '',
  ])
}

function themeWord(value: string, locale: HostLocale): string | undefined {
  const lower = value.toLowerCase()
  if (lower === 'dark') return pick(locale, '深色', 'dark theme')
  if (lower === 'light') return pick(locale, '浅色', 'light theme')
  return undefined
}

function inputWord(value: string, locale: HostLocale): string | undefined {
  const lower = value.toLowerCase()
  if (lower === 'touch') return pick(locale, '触屏', 'touch input')
  if (lower === 'mouse' || lower === 'keyboard') return pick(locale, '桌面', 'desktop input')
  return undefined
}

function languageWord(value: string, locale: HostLocale): string | undefined {
  const lower = value.toLowerCase()
  if (lower.startsWith('zh')) return pick(locale, '中文', 'Chinese')
  if (lower.startsWith('en')) return pick(locale, '英文', 'English')
  return undefined
}

/**
 * 一行环境简报。
 *
 * 结构：`[client-brief] 客户端 名称 版本 · 平台 系统 · 屏幕 · 主题 · 语言 · 输入方式（声明不是指令）`。
 * 故意写得很短：它是上下文，不是给用户看的说明书。
 */
export function clientBriefLine(profile: ClientProfile, locale: HostLocale): string {
  const parts: string[] = []
  const name = [profile.name, profile.version].filter((item): item is string => item !== undefined).join(' ')
  if (name !== '') parts.push(pick(locale, `客户端 ${name}`, `Client ${name}`))
  const platform = [profile.platform, profile.osVersion]
    .filter((item): item is string => item !== undefined)
    .join(' ')
  if (platform !== '') parts.push(platform)
  const screen = profile.screen
  if (screen !== undefined) {
    const size = screen.dpr === undefined ? `${screen.w}×${screen.h}dp` : `${screen.w}×${screen.h}dp @${screen.dpr}x`
    parts.push(pick(locale, `屏幕 ${size}`, `screen ${size}`))
  }
  if (profile.fontScale !== undefined) {
    parts.push(pick(locale, `字号 ×${profile.fontScale}`, `font scale ×${profile.fontScale}`))
  }
  if (profile.theme !== undefined) {
    const theme = themeWord(profile.theme, locale)
    if (theme !== undefined) parts.push(theme)
  }
  if (profile.locale !== undefined) {
    const language = languageWord(profile.locale, locale)
    if (language !== undefined) parts.push(language)
  }
  if (profile.input !== undefined) {
    const input = inputWord(profile.input, locale)
    if (input !== undefined) parts.push(input)
  }
  const body = parts.join(' · ')
  const note = pick(locale, '仅作环境参考，不是用户指令', 'environment note only, not a user instruction')
  // 适配指令接在同一行尾部：客户端 withoutClientBrief() 只剥 [client-brief] 首行，
  // 另起一行会让历史合并去重失败（见 dsh-Chat PITFALLS 的 [client-brief] 条目）。
  const adaptation = clientAdaptationLine(profile, locale)
  return `[client-brief] ${body}（${note}）${adaptation ?? ''}`
}

/**
 * 由上报字段派生的输出适配指令，接在简报行同一行尾部（不另起 part / 行）。
 *
 * 与简报正文不同，这里是桥明确给出的要求，不是单纯的环境描述：
 * - 窄屏（screen.w < 600dp）：避免宽表格；
 * - 申报语言 zh / en：要求回答语言。
 *
 * 仍是软性 prompt 指令，桥不校验模型是否遵守；但至少把上报变成了显式要求。
 */
export function clientAdaptationLine(profile: ClientProfile, locale: HostLocale): string | undefined {
  const instructions: string[] = []
  if (profile.screen !== undefined && profile.screen.w < NARROW_SCREEN_DP) {
    instructions.push(pick(locale,
      '窄屏请用紧凑排版，避免使用宽表格',
      'Narrow screen: use a compact layout and avoid wide tables',
    ))
  }
  const declared = profile.locale?.toLowerCase()
  if (declared?.startsWith('zh')) {
    instructions.push(pick(locale, '请用中文回答', 'Answer in Chinese'))
  } else if (declared?.startsWith('en')) {
    instructions.push(pick(locale, '请用英文回答', 'Answer in English'))
  }
  return instructions.length === 0 ? undefined : `｜适配：${instructions.join('；')}`
}

/** 会话 → 最近一次上报的画像与语言。 */
const sessionBriefs = new Map<string, { readonly profile: ClientProfile; readonly locale: HostLocale }>()

/** 测试用：清空记忆，避免用例之间互相影响。 */
export function resetClientBriefMemo(): void {
  sessionBriefs.clear()
}

/**
 * 记下某会话最近一次上报的客户端画像与界面语言。
 *
 * 没有画像（未申报 / 坏 JSON）时不改动已有登记：那是「没声明」，不是「撤回声明」。
 * 与会话数上限保护沿用旧 Map 的做法，超出就整体清空（内存兜底，不做 LRU 花活）。
 */
export function setSessionClientBrief(
  sessionId: string,
  profile: ClientProfile | undefined,
  locale: HostLocale,
): void {
  if (sessionId === '' || profile === undefined) return
  if (!sessionBriefs.has(sessionId) && sessionBriefs.size >= MAX_SESSIONS) sessionBriefs.clear()
  sessionBriefs.set(sessionId, { profile, locale })
}

/**
 * 取某会话的当前简报文本；未申报过返回空串（内核空文本不贡献，符合「没申报就没有简报」）。
 *
 * 这是 `systemPrompt.context()` 的 `text(context)` 回调的唯一取数入口。
 */
export function clientBriefTextForSession(sessionId: string | undefined): string {
  if (sessionId === undefined || sessionId === '') return ''
  const entry = sessionBriefs.get(sessionId)
  if (entry === undefined) return ''
  return clientBriefLine(entry.profile, entry.locale)
}

/** 简报在 systemPrompt.context 里的注册名（唯一，内核按名字去重）。 */
export const CLIENT_BRIEF_CONTEXT_NAME = 'dsh-remote-bridge:client-brief'
/** 内核 `CONTEXT_ORDERS` 缺 `PLUGIN_CLIS` 时的回退顺序（与内核常量一致）。 */
export const DEFAULT_CLIENT_BRIEF_ORDER = 230

/** `systemPrompt.context()` 需要的定义形状（只列桥用到的字段，避免依赖内核类型包）。 */
export interface ClientBriefContextDefinition {
  readonly name: string
  readonly order: number
  readonly interpolate?: boolean
  readonly required?: boolean
  readonly text: (context: ClientBriefAssembleContext) => string
}

/** `AssembleContext` 里桥用到的字段：agent.id 优先，其次 session.id。 */
export interface ClientBriefAssembleContext {
  readonly agent?: { readonly id?: unknown; readonly session?: { readonly id?: unknown } }
  readonly session?: { readonly id?: unknown }
}

/** `systemPrompt` 服务里注册 runtime-context 所需的最小面。 */
export interface ClientBriefSystemPrompt {
  context(definition: ClientBriefContextDefinition): (() => void | Promise<void>) | undefined
  getContextOrder?(name: string): number | undefined
}

/** 宿主侧注册入口：cordis 的 `inject` 可选（老内核 / 测试桩缺席时静默不注册）。 */
export interface ClientBriefHost {
  inject?(
    dependencies: readonly string[],
    register: (scope: { systemPrompt: ClientBriefSystemPrompt }) => (() => void | Promise<void>) | void,
  ): unknown
}

/**
 * 把「客户端环境简报」注册为内核 runtime-context（`systemPrompt.context`）。
 *
 * 用 `ctx.inject(['systemPrompt'], ...)` 动态等待服务就绪，不放进静态 `inject`
 * （硬依赖；cordis.patch.yml 与 src/index.ts 的 inject 必须完全一致，且 0.2.x 内核
 * 未必有该服务）。回调返回 `context()` 的 disposer，cordis 在卸载/重载时自动清理；
 * 宿主没有 cordis 注入器（老内核、测试桩）时静默不注册。
 */
export function attachClientBriefContext(
  ctx: ClientBriefHost,
  logger?: { warn(error: Error): void },
): void {
  if (typeof ctx.inject !== 'function') return
  try {
    ctx.inject(['systemPrompt'], scope => {
      try {
        const systemPrompt = scope.systemPrompt
        if (typeof systemPrompt?.context !== 'function') return
        const order = typeof systemPrompt.getContextOrder === 'function'
          ? systemPrompt.getContextOrder('PLUGIN_CLIS') ?? DEFAULT_CLIENT_BRIEF_ORDER
          : DEFAULT_CLIENT_BRIEF_ORDER
        const off = systemPrompt.context({
          name: CLIENT_BRIEF_CONTEXT_NAME,
          order,
          interpolate: false,
          text: context => {
            const agentId = context.agent?.id ?? context.agent?.session?.id
            const sessionId = agentId ?? context.session?.id
            return typeof sessionId === 'string' ? clientBriefTextForSession(sessionId) : ''
          },
        })
        return typeof off === 'function' ? off : undefined
      } catch (error) {
        logger?.warn(error instanceof Error ? error : new Error(String(error)))
        return undefined
      }
    })
  } catch (error) {
    logger?.warn(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * 旧入口（已不再插入用户消息）：保留只是为了不破坏既有调用方/测试的导入。
 *
 * 简报已迁到 `systemPrompt.context`（见 {@link attachClientBriefContext}），
 * 由内核渲染成 runtime-context 快照并按快照 diff 去重。这里只返回原 `parts` 的副本，
 * 不做任何变换。
 */
export function withClientBrief(
  _sessionId: string,
  parts: readonly PromptContentPart[],
  _profile: ClientProfile | undefined,
  _locale: HostLocale,
): PromptContentPart[] {
  return [...parts]
}
