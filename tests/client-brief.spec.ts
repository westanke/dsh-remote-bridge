import { beforeEach, describe, expect, it } from 'vitest'
import {
  CLIENT_BRIEF_CONTEXT_NAME,
  CLIENT_BRIEF_HEADER,
  attachClientBriefContext,
  clientBriefFingerprint,
  clientBriefLine,
  clientBriefTextForSession,
  parseClientBrief,
  resetClientBriefMemo,
  setSessionClientBrief,
  withClientBrief,
  type ClientBriefContextDefinition,
  type ClientBriefHost,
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

describe('setSessionClientBrief / clientBriefTextForSession', () => {
  const profile = parseClientBrief(JSON.stringify(IPHONE))

  beforeEach(() => {
    resetClientBriefMemo()
  })

  it('returns the brief text for a session that declared a profile', () => {
    setSessionClientBrief('s1', profile, 'zh')
    expect(clientBriefTextForSession('s1')).toContain('[client-brief]')
    expect(clientBriefTextForSession('s1')).toContain('dsh-chat 1.0.61')
  })

  it('returns an empty string for a session with no declared profile', () => {
    expect(clientBriefTextForSession('unknown')).toBe('')
    expect(clientBriefTextForSession('')).toBe('')
    expect(clientBriefTextForSession(undefined)).toBe('')
  })

  it('is per session, not global', () => {
    setSessionClientBrief('a', profile, 'zh')
    expect(clientBriefTextForSession('b')).toBe('')
  })

  it('follows profile and locale changes on the same session', () => {
    setSessionClientBrief('s2', profile, 'zh')
    const zh = clientBriefTextForSession('s2')
    const enProfile = parseClientBrief(JSON.stringify({ ...IPHONE, theme: 'light', locale: 'en-US' }))
    setSessionClientBrief('s2', enProfile, 'en')
    const en = clientBriefTextForSession('s2')
    expect(en).not.toBe(zh)
    expect(en).toContain('light theme')
    expect(en).toContain('Client dsh-chat')
  })

  it('ignores an undefined profile without clearing an existing entry', () => {
    setSessionClientBrief('s3', profile, 'zh')
    setSessionClientBrief('s3', undefined, 'zh')
    expect(clientBriefTextForSession('s3')).toContain('[client-brief]')
  })
})

describe('attachClientBriefContext', () => {
  interface FakeScope {
    systemPrompt: {
      context(definition: ClientBriefContextDefinition): () => void
      getContextOrder(name: string): number | undefined
    }
  }

  function attach(options: { order?: number | undefined; withInject?: boolean } = {}): {
    definitions: ClientBriefContextDefinition[]
    scope: FakeScope
    disposed: () => boolean
  } {
    let disposed = false
    const definitions: ClientBriefContextDefinition[] = []
    const scope: FakeScope = {
      systemPrompt: {
        context(definition) {
          definitions.push(definition)
          return () => { disposed = true }
        },
        getContextOrder(name) {
          if (options.order === undefined) return undefined
          expect(name).toBe('PLUGIN_CLIS')
          return options.order
        },
      },
    }
    const host: ClientBriefHost = options.withInject === false
      ? {}
      : {
          inject(dependencies, register) {
            expect(dependencies).toEqual(['systemPrompt'])
            return register(scope as never)
          },
        }
    attachClientBriefContext(host)
    return { definitions, scope, disposed: () => disposed }
  }

  beforeEach(() => {
    resetClientBriefMemo()
  })

  it('registers one runtime context with fixed name / order / interpolate:false', () => {
    const { definitions } = attach({ order: 220 })
    expect(definitions).toHaveLength(1)
    expect(definitions[0]?.name).toBe(CLIENT_BRIEF_CONTEXT_NAME)
    expect(definitions[0]?.order).toBe(220)
    expect(definitions[0]?.interpolate).toBe(false)
  })

  it('falls back to 230 when getContextOrder is missing or returns undefined', () => {
    expect(attach().definitions[0]?.order).toBe(230)
    expect(attach({ order: 220 }).definitions[0]?.order).toBe(220)
  })

  it('returns empty text for a session without a declared profile', () => {
    const { definitions } = attach({ order: 220 })
    expect(definitions[0]?.text({ session: { id: 's-none' } } as never)).toBe('')
    expect(definitions[0]?.text({} as never)).toBe('')
  })

  it('resolves the profile by agent id or session id and follows profile changes', () => {
    const { definitions } = attach({ order: 220 })
    const definition = definitions[0] as ClientBriefContextDefinition
    const profile = parseClientBrief(JSON.stringify(IPHONE))
    setSessionClientBrief('s1', profile, 'zh')
    expect(definition.text({ agent: { id: 's1' } } as never)).toContain('dsh-chat 1.0.61')
    expect(definition.text({ session: { id: 's1' } } as never)).toContain('dsh-chat 1.0.61')
    setSessionClientBrief('s1', parseClientBrief(JSON.stringify({ ...IPHONE, theme: 'light' })), 'en')
    const changed = definition.text({ agent: { id: 's1' } } as never)
    expect(changed).toContain('light theme')
    expect(changed).toContain('Client dsh-chat')
  })

  it('silently skips when the host has no cordis inject', () => {
    expect(() => attach({ withInject: false })).not.toThrow()
  })

  it('returns the disposer from the inject callback', () => {
    let accepted: unknown
    const host: ClientBriefHost = {
      inject(_deps, register) {
        accepted = register({
          systemPrompt: {
            context: () => () => {},
            getContextOrder: () => 220,
          },
        })
        return accepted
      },
    }
    attachClientBriefContext(host)
    expect(typeof accepted).toBe('function')
  })
})

describe('withClientBrief (legacy no-op)', () => {
  const parts: PromptContentPart[] = [{ type: 'text', text: '你好' }]

  beforeEach(() => {
    resetClientBriefMemo()
  })

  it('no longer prepends the brief to user content (migrated to systemPrompt.context)', () => {
    const profile = parseClientBrief(JSON.stringify(IPHONE))
    const out = withClientBrief('s1', parts, profile, 'zh')
    expect(out).toEqual(parts)
    expect(textOf(out)).toBe('你好')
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
