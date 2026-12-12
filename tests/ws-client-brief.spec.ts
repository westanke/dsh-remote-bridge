import { describe, expect, it } from 'vitest'
import { parseClientBrief } from '../src/host/client-brief.ts'
import { localeOf } from '../src/host/i18n.ts'
import { MobileBasicFrames } from '../src/host/ws-basic.ts'
import type { DshChatAdapter } from '../src/host/chat-adapter.ts'
import type { ServerFrame } from '../src/host/ws-protocol.ts'
import type { Principal } from '../src/shared/contracts.ts'

/**
 * `message` 帧上的客户端环境简报（`X-DSH-Client` → `[client-brief]` 片段）。
 *
 * 为什么钉在帧这一层：简报是**桥侧纯变换**，不改任何 wire 字段；
 * 一旦有人把它挪进 chat 适配器或内核参数，这条用例会先红。
 *
 * 钉四件事：首次注入、同画像不重复、换画像重注、帧语言决定简报语言。
 */

const principal = {
  kind: 'device',
  id: 'dev-1',
  scopes: new Set(['chat.write']),
  rootIds: new Set(['root-1']),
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
  it('prepends the brief on the first message and replies sent', async () => {
    const { basic, sent, calls } = frames({ profile: PROFILE, locale: 'zh-CN' })
    await basic.message({ kind: 'message', sessionId: 's1', content: [{ type: 'text', text: '你好' }] } as never)
    const texts = textParts(calls[0]?.parts ?? [])
    expect(texts[0]).toContain('[client-brief]')
    expect(texts[0]).toContain('dsh-chat 1.0.61')
    expect(texts[1]).toBe('你好')
    expect(sent.at(-1)?.kind).toBe('sent')
  })

  it('injects once per unchanged profile', async () => {
    const { basic, calls } = frames({ profile: PROFILE, locale: 'zh-CN' })
    await basic.message({ kind: 'message', sessionId: 's2', content: [{ type: 'text', text: 'a' }] } as never)
    await basic.message({ kind: 'message', sessionId: 's2', content: [{ type: 'text', text: 'b' }] } as never)
    expect(textParts(calls[0]?.parts ?? [])[0]).toContain('[client-brief]')
    expect(textParts(calls[1]?.parts ?? [])).toEqual(['b'])
  })

  it('injects again after the profile changes', async () => {
    const { basic, calls } = frames({ profile: PROFILE, locale: 'zh-CN' })
    await basic.message({ kind: 'message', sessionId: 's3', content: [{ type: 'text', text: 'a' }] } as never)
    const changed = frames({
      profile: { ...PROFILE, theme: 'light', locale: 'en-US' },
      locale: 'zh-CN',
    })
    await changed.basic.message({ kind: 'message', sessionId: 's4', content: [{ type: 'text', text: 'b' }] } as never)
    expect(textParts(changed.calls[0]?.parts ?? [])[0]).toContain('[client-brief]')
    expect(calls).toHaveLength(1)
  })

  it('uses the frame locale for the brief language (WS has no headers)', async () => {
    const { basic, calls } = frames({ profile: PROFILE, locale: 'zh-CN' })
    await basic.message({ kind: 'message', sessionId: 's5', content: [{ type: 'text', text: 'hi' }], locale: 'en' } as never)
    expect(textParts(calls[0]?.parts ?? [])[0]).toContain('Client dsh-chat')
    expect(calls[0]?.locale).toBe('en')
  })

  it('leaves sessions without a declared profile untouched', async () => {
    const { basic, calls } = frames({})
    await basic.message({ kind: 'message', sessionId: 's6', content: [{ type: 'text', text: 'x' }] } as never)
    expect(textParts(calls[0]?.parts ?? [])).toEqual(['x'])
    expect(calls[0]?.locale).toBe('zh')
  })
})
