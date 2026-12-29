import { beforeEach, describe, expect, it } from 'vitest'
import { clientBriefTextForSession, parseClientBrief, resetClientBriefMemo } from '../src/host/client-brief.ts'
import { localeOf } from '../src/host/i18n.ts'
import { MobileBasicFrames } from '../src/host/ws-basic.ts'
import type { DshChatAdapter } from '../src/host/chat-adapter.ts'
import type { ServerFrame } from '../src/host/ws-protocol.ts'
import type { Principal } from '../src/shared/contracts.ts'

/**
 * `message` 帧上的客户端环境登记（`X-DSH-Client` → `[client-brief]` 片段）。
 *
 * 简报已迁到内核 `systemPrompt.context()`（runtime-context），不再拼进用户消息
 * content。这里钉四件事：用户 content 原样透传、发送时按会话登记画像、
 * 帧语言决定登记语言、未申报时不登记。
 */

const principal = {
  kind: 'device',
  id: 'dev-1',
} as unknown as Principal

const PROFILE = {
  name: 'dsh-chat',
  version: '1.0.61',
  platform: 'harmonyos',
  osVersion: '6.0',
  locale: 'zh-Hans',
  theme: 'dark',
  screen: { w: 360, h: 780, dpr: 3 },
  input: 'touch',
}

interface PromptCall {
  parts: unknown[]
  locale: string | undefined
}

function frames(options: { profile?: unknown; locale?: string } = {}): {
  basic: MobileBasicFrames
  sent: ServerFrame[]
  calls: PromptCall[]
} {
  const sent: ServerFrame[] = []
  const calls: PromptCall[] = []
  const chat = {
    prompt: async (
      _principal: Principal,
      _sessionId: string,
      parts: unknown[],
      _mode: string,
      _timeZone: string | undefined,
      locale: string | undefined,
    ) => {
      calls.push({ parts, locale })
      return { accepted: true }
    },
  } as unknown as DshChatAdapter
  const basic = new MobileBasicFrames(
    chat,
    frame => sent.push(frame),
    principal,
    undefined,
    undefined,
    options.profile === undefined ? undefined : parseClientBrief(JSON.stringify(options.profile)),
    localeOf(options.locale),
  )
  return { basic, sent, calls }
}

function textParts(parts: readonly unknown[]): string[] {
  return parts
    .map(part => part as { type?: string; text?: string })
    .filter(part => part.type === 'text')
    .map(part => part.text ?? '')
}

describe('message 帧 × 客户端环境简报', () => {
  beforeEach(() => {
    resetClientBriefMemo()
  })

  it('keeps user content intact and registers the brief for the session', async () => {
    const { basic, sent, calls } = frames({ profile: PROFILE, locale: 'zh-CN' })
    await basic.message({ kind: 'message', sessionId: 's1', content: [{ type: 'text', text: '你好' }] } as never)
    expect(textParts(calls[0]?.parts ?? [])).toEqual(['你好'])
    const brief = clientBriefTextForSession('s1')
    expect(brief).toContain('[client-brief]')
    expect(brief).toContain('dsh-chat 1.0.61')
    expect(brief).toContain('窄屏请用紧凑排版')
    expect(sent.at(-1)?.kind).toBe('sent')
  })

  it('re-registers the current profile per message without touching content', async () => {
    const { basic, calls } = frames({ profile: PROFILE, locale: 'zh-CN' })
    await basic.message({ kind: 'message', sessionId: 's2', content: [{ type: 'text', text: 'a' }] } as never)
    await basic.message({ kind: 'message', sessionId: 's2', content: [{ type: 'text', text: 'b' }] } as never)
    expect(textParts(calls[0]?.parts ?? [])).toEqual(['a'])
    expect(textParts(calls[1]?.parts ?? [])).toEqual(['b'])
    expect(clientBriefTextForSession('s2')).toContain('[client-brief]')
  })

  it('updates the registered brief after the profile changes', async () => {
    const { basic } = frames({ profile: PROFILE, locale: 'zh-CN' })
    await basic.message({ kind: 'message', sessionId: 's3', content: [{ type: 'text', text: 'a' }] } as never)
    const first = clientBriefTextForSession('s3')
    const changed = frames({
      profile: { ...PROFILE, theme: 'light', locale: 'en-US' },
      locale: 'zh-CN',
    })
    await changed.basic.message({ kind: 'message', sessionId: 's3', content: [{ type: 'text', text: 'b' }] } as never)
    const second = clientBriefTextForSession('s3')
    expect(second).not.toBe(first)
    expect(second).toContain('dsh-chat 1.0.61')
    expect(second).toContain('浅色')
    expect(second).toContain('英文')
  })

  it('uses the frame locale for the brief language (WS has no headers)', async () => {
    const { basic, calls } = frames({ profile: PROFILE, locale: 'zh-CN' })
    await basic.message({ kind: 'message', sessionId: 's5', content: [{ type: 'text', text: 'hi' }], locale: 'en' } as never)
    expect(clientBriefTextForSession('s5')).toContain('Client dsh-chat')
    expect(calls[0]?.locale).toBe('en')
  })

  it('leaves sessions without a declared profile untouched and unregistered', async () => {
    const { basic, calls } = frames({})
    await basic.message({ kind: 'message', sessionId: 's6', content: [{ type: 'text', text: 'x' }] } as never)
    expect(textParts(calls[0]?.parts ?? [])).toEqual(['x'])
    expect(clientBriefTextForSession('s6')).toBe('')
    expect(calls[0]?.locale).toBe('zh')
  })
})
