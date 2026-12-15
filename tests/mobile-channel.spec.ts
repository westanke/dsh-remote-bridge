import { describe, expect, it } from 'vitest'
import {
  channelAcceptsEvent,
  channelAcceptsPush,
  channelAcceptsRequest,
  MOBILE_CHANNEL_HEADER,
  parseMobileChannel,
  wrongChannelPayload,
} from '../src/host/mobile-channel.ts'

/**
 * 分信道（split-channels，2026-12-03）的语义单测。
 *
 * 这套判据决定了「一条连接能发什么、能收什么」，一旦错了会出现两种难查的故障：
 * 客户端发错道却收到成功回包（静默错面），或控制面收不到会话事件（页面不更新）。
 */
describe('分信道：通道解析', () => {
  it('升级头名与网关一致（大小写不敏感由 http 层负责，这里只认小写）', () => {
    expect(MOBILE_CHANNEL_HEADER).toBe('x-dsh-channel')
  })

  it('缺省（undefined/空）一律 legacy —— 老客户端不受影响', () => {
    expect(parseMobileChannel(undefined)).toBe('legacy')
    expect(parseMobileChannel('')).toBe('legacy')
    expect(parseMobileChannel('   ')).toBe('legacy')
  })

  it('认识 control 与 conversation', () => {
    expect(parseMobileChannel('control')).toBe('control')
    expect(parseMobileChannel('conversation')).toBe('conversation')
  })

  it('不认识的值退化成 legacy（不拒绝连接）', () => {
    expect(parseMobileChannel('CONTROL')).toBe('legacy')
    expect(parseMobileChannel('webrtc')).toBe('legacy')
    expect(parseMobileChannel('conversation; x=1')).toBe('legacy')
  })
})

describe('分信道：请求判据', () => {
  it('legacy 全收（行为与引入前一致）', () => {
    expect(channelAcceptsRequest('legacy', 'message')).toBe(true)
    expect(channelAcceptsRequest('legacy', 'workspace-list')).toBe(true)
    expect(channelAcceptsRequest('legacy', 'plugin-catalog')).toBe(true)
  })

  it('conversation 收会话面四帧 + ping', () => {
    for (const type of ['message', 'history', 'subscribe', 'unsubscribe', 'ping']) {
      expect(channelAcceptsRequest('conversation', type), type).toBe(true)
    }
  })

  it('conversation 拒控制面帧', () => {
    for (const type of ['workspace-list', 'plugin-catalog', 'schedule-list', 'sessions', 'settings-describe']) {
      expect(channelAcceptsRequest('conversation', type), type).toBe(false)
    }
  })

  it('control 拒会话面四帧，但收 ping', () => {
    for (const type of ['message', 'history', 'subscribe', 'unsubscribe']) {
      expect(channelAcceptsRequest('control', type), type).toBe(false)
    }
    expect(channelAcceptsRequest('control', 'ping')).toBe(true)
  })

  it('control 收其余控制面帧', () => {
    expect(channelAcceptsRequest('control', 'workspace-list')).toBe(true)
    expect(channelAcceptsRequest('control', 'device-tools-status')).toBe(true)
  })
})

describe('分信道：错误帧载荷', () => {
  it('带 wrong-channel 码、请求类型与固定文案', () => {
    const payload = wrongChannelPayload('message', 'req-1')
    expect(payload.code).toBe('wrong-channel')
    expect(payload.requestType).toBe('message')
    expect(payload.requestId).toBe('req-1')
    expect(payload.message).toBe('Request belongs to the other mobile channel')
  })

  it('没有 requestId 时不带这个键（不留空串假字段）', () => {
    const payload = wrongChannelPayload('plugin-catalog')
    expect(payload.code).toBe('wrong-channel')
    expect('requestId' in payload).toBe(false)
  })
})

describe('分信道：推送分流', () => {
  it('会话流事件只发 conversation/legacy', () => {
    for (const type of [
      'chat.message.delta',
      'chat.message.committed',
      'chat.deliverables.presented',
      'chat.turn.failed',
      'chat.session.snapshot',
      'chat.session.event',
      'chat.session.status',
    ]) {
      expect(channelAcceptsEvent('conversation', type), type).toBe(true)
      expect(channelAcceptsEvent('control', type), type).toBe(false)
      expect(channelAcceptsEvent('legacy', type), type).toBe(true)
    }
  })

  it('交互与会话元数据事件只发 control/legacy', () => {
    for (const type of ['chat.approval.requested', 'chat.approval.resolved', 'chat.userQuestions/requested']) {
      expect(channelAcceptsEvent('control', type), type).toBe(true)
      expect(channelAcceptsEvent('conversation', type), type).toBe(false)
      expect(channelAcceptsEvent('legacy', type), type).toBe(true)
    }
  })

  it('投影快照帧（队列/目标/轮次大纲/时间线）只发 control/legacy', () => {
    for (const kind of ['queue-item-updated', 'goal-updated', 'turn-outline-updated', 'timeline-updated']) {
      expect(channelAcceptsPush('control', kind), kind).toBe(true)
      expect(channelAcceptsPush('conversation', kind), kind).toBe(false)
      expect(channelAcceptsPush('legacy', kind), kind).toBe(true)
    }
  })
})
