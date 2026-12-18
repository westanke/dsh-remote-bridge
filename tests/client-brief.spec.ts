import { beforeEach, describe, expect, it } from 'vitest'
import {
  CLIENT_BRIEF_HEADER,
  clientBriefFingerprint,
  clientBriefLine,
  parseClientBrief,
  resetClientBriefMemo,
  withClientBrief,
} from '../src/host/client-brief.ts'
import type { PromptContentPart } from '../src/host/chat-contracts.ts'

/**
 * 客户端环境申报：解析 → 一行简报 → 会话级去重。
 *
 * 这个功能的失败方式必须是**静默退化**：坏头、缺字段、没申报，都只意味着
 * 「没有简报」，绝不能让用户发不出消息。用例把这个边界钉死。
 */

const IPHONE = {
  name: 'dsh-chat',
  version: '1.0.61',
  platform: 'harmonyos',
  osVersion: '6.0',
  locale: 'zh-Hans',
  theme: 'dark',
  screen: { w: 360, h: 780, dpr: 3 },
  input: 'touch',
}

function textOf(parts: readonly PromptContentPart[]): string {
  const first = parts[0]
  return first !== undefined && first.type === 'text' ? first.text : ''
}

describe('parseClientBrief', () => {
  it('parses a well-formed header', () => {
    const profile = parseClientBrief(JSON.stringify(IPHONE))
    expect(profile?.name).toBe('dsh-chat')
    expect(profile?.screen).toEqual({ w: 360, h: 780, dpr: 3 })
    expect(profile?.theme).toBe('dark')
  })

  it('drops unknown fields and out-of-range numbers', () => {
    const profile = parseClientBrief(JSON.stringify({
      ...IPHONE,
      evil: 'x'.repeat(500),
      fontScale: 99,
      screen: { w: 360, h: 780, dpr: 99 },
    }))
    expect(profile?.screen).toEqual({ w: 360, h: 780 })
    expect(profile?.fontScale).toBeUndefined()
    expect((profile as Record<string, unknown>).evil).toBeUndefined()
  })

  it('clamps long text fields', () => {
    const profile = parseClientBrief(JSON.stringify({ name: 'n'.repeat(200) }))
    expect(profile?.name).toHaveLength(32)
  })

  it('returns undefined for missing, empty, malformed or empty-object headers', () => {
    expect(parseClientBrief(undefined)).toBeUndefined()
    expect(parseClientBrief('')).toBeUndefined()
    expect(parseClientBrief('{not json')).toBeUndefined()
    expect(parseClientBrief('[]')).toBeUndefined()
    expect(parseClientBrief('{}')).toBeUndefined()
  })

  it('accepts the array form Node uses for repeated headers', () => {
    expect(parseClientBrief([JSON.stringify(IPHONE)])?.name).toBe('dsh-chat')
  })

  it('exposes the header name in the form Node gives inbound headers', () => {
    expect(CLIENT_BRIEF_HEADER).toBe('x-dsh-client')
  })
})

describe('clientBriefLine', () => {
  it('writes a short Chinese line with the environment note', () => {
    const profile = parseClientBrief(JSON.stringify(IPHONE))
    const line = clientBriefLine(profile as never, 'zh')
    expect(line).toContain('[client-brief]')
    expect(line).toContain('dsh-chat 1.0.61')
    expect(line).toContain('360×780dp @3x')
    expect(line).toContain('深色')
    expect(line).toContain('中文')
    expect(line).toContain('触屏')
    expect(line).toContain('不是用户指令')
  })

  it('writes the English variant when the turn is English', () => {
    const profile = parseClientBrief(JSON.stringify(IPHONE))
    const line = clientBriefLine(profile as never, 'en')
    expect(line).toContain('Client dsh-chat 1.0.61')
    expect(line).toContain('dark theme')
    expect(line).toContain('not a user instruction')
  })

  it('appends screen/language adaptation instructions on the same line', () => {
    const profile = parseClientBrief(JSON.stringify(IPHONE))
    const zh = clientBriefLine(profile as never, 'zh')
    expect(zh).toContain('窄屏请用紧凑排版，避免使用宽表格')
    expect(zh).toContain('请用中文回答')
    const en = clientBriefLine(profile as never, 'en')
    expect(en).toContain('Narrow screen: use a compact layout and avoid wide tables')
    expect(en).toContain('Answer in Chinese')
    const wide = parseClientBrief(JSON.stringify({ ...IPHONE, screen: { w: 900, h: 600, dpr: 2 } }))
    expect(clientBriefLine(wide as never, 'zh')).not.toContain('窄屏请用紧凑排版')
    const noLocale = parseClientBrief(JSON.stringify({ name: 'dsh-chat', screen: { w: 360, h: 780, dpr: 3 } }))
    expect(clientBriefLine(noLocale as never, 'zh')).not.toContain('请用中文回答')
  })

  it('omits unknown pieces instead of printing "unknown"', () => {
    const profile = parseClientBrief(JSON.stringify({ name: 'x', locale: 'fr' }))
    const line = clientBriefLine(profile as never, 'zh')
    expect(line).not.toContain('fr')
    expect(line).not.toContain('未知')
  })
})

describe('withClientBrief', () => {
  const parts: PromptContentPart[] = [{ type: 'text', text: '你好' }]

  beforeEach(() => {
    resetClientBriefMemo()
  })

  it('prepends the brief once per session and keeps the original text intact', () => {
    const profile = parseClientBrief(JSON.stringify(IPHONE))
    const first = withClientBrief('s1', parts, profile, 'zh')
    expect(first).toHaveLength(2)
    expect(textOf(first)).toContain('[client-brief]')
    expect(textOf([first[1] as PromptContentPart])).toBe('你好')
    // 同一画像、同一会话：不再注。
    const second = withClientBrief('s1', parts, profile, 'zh')
    expect(second).toHaveLength(1)
  })

  it('injects again when the profile changes (theme / language / screen)', () => {
    const zh = parseClientBrief(JSON.stringify(IPHONE))
    const en = parseClientBrief(JSON.stringify({ ...IPHONE, theme: 'light', locale: 'en-US' }))
    withClientBrief('s2', parts, zh, 'zh')
    expect(withClientBrief('s2', parts, en, 'en')).toHaveLength(2)
  })

  it('does not touch sessions with no declared profile', () => {
    expect(withClientBrief('s3', parts, undefined, 'zh')).toEqual(parts)
  })

  it('is per session, not global', () => {
    const profile = parseClientBrief(JSON.stringify(IPHONE))
    withClientBrief('a', parts, profile, 'zh')
    expect(withClientBrief('b', parts, profile, 'zh')).toHaveLength(2)
  })

  it('returns a copy so callers can still use the original array', () => {
    const profile = parseClientBrief(JSON.stringify(IPHONE))
    const out = withClientBrief('s4', parts, profile, 'zh')
    expect(out).not.toBe(parts)
    expect(parts).toHaveLength(1)
  })
})

describe('clientBriefFingerprint', () => {
  it('ignores field insertion order and changes with any field', () => {
    const a = clientBriefFingerprint({ name: 'a', theme: 'dark' })
    const b = clientBriefFingerprint({ theme: 'dark', name: 'a' })
    const c = clientBriefFingerprint({ name: 'a', theme: 'light' })
    expect(a).toBe(b)
    expect(a).not.toBe(c)
  })
})
