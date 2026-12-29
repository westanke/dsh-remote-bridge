import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clientBriefTextForSession, parseClientBrief, resetClientBriefMemo } from '../src/host/client-brief.ts'
import { MessageChunkHandler } from '../src/host/ws-message-chunks.ts'
import type { ClientFrame, ServerFrame } from '../src/host/ws-protocol.ts'
import type { DshChatAdapter } from '../src/host/chat-adapter.ts'

/**
 * 大消息分块帧族（3.0.0）的契约测试。
 *
 * 这里钉死四件事：① 分片按 index 组包后走与 `message` 帧同一个 `chat.prompt`；
 * ② 上传状态按连接隔离、finish 即删；③ 上限与幂等；④ 不引入 setInterval。
 */
const DEVICE = { kind: 'device', id: 'dev-1', name: 'Phone' } as const

function harness(options: { prompt?: ReturnType<typeof vi.fn>; withWriter?: boolean; clientProfile?: unknown } = {}) {
  const sent: ServerFrame[] = []
  const prompt = options.prompt ?? vi.fn(async () => ({ accepted: true, command: undefined }))
  const idempotent = new Map<string, { status: number; body: unknown; createdAt: number }>()
  const handler = new MessageChunkHandler({
    chat: { prompt } as unknown as DshChatAdapter,
    sendFrame: frame => sent.push(frame),
    locale: 'en',
    ...(options.clientProfile === undefined
      ? {}
      : { clientProfile: parseClientBrief(JSON.stringify(options.clientProfile)) as NonNullable<ReturnType<typeof parseClientBrief>> }),
    ...(options.withWriter === true
      ? {
          writer: {
            readIdempotent: (_deviceId: string, key: string) => idempotent.get(key),
            saveIdempotent: (deviceId: string, key: string, status: number, body: unknown) => {
              void deviceId
              idempotent.set(key, { status, body, createdAt: Date.now() })
            },
          },
        }
      : {}),
  })
  return { handler, sent, prompt, idempotent }
}

function lastData(sent: ServerFrame[]): Record<string, unknown> {
  return sent.at(-1)?.data as Record<string, unknown>
}

function encodedParts(parts: unknown[]): string {
  return Buffer.from(JSON.stringify(parts), 'utf8').toString('base64')
}

async function openAndFeed(
  h: ReturnType<typeof harness>,
  parts: unknown[],
  frameOptions: { requestId?: string; totalBytesOverride?: number } = {},
): Promise<string> {
  const bytes = Buffer.byteLength(JSON.stringify(parts), 'utf8')
  await h.handler.handle(DEVICE, {
    type: 'message-open',
    sessionId: 'sess-1',
    mode: 'queue',
    clientTimeZone: 'Asia/Shanghai',
    clientRequestId: 'req-1',
    totalBytes: frameOptions.totalBytesOverride ?? bytes,
    requestId: frameOptions.requestId,
  } as ClientFrame)
  const uploadId = lastData(h.sent)['uploadId'] as string
  const data = encodedParts(parts)
  await h.handler.handle(DEVICE, {
    type: 'message-chunk',
    uploadId,
    index: 0,
    data,
    requestId: frameOptions.requestId,
  } as ClientFrame)
  return uploadId
}

describe('message-open / message-chunk / message-finish', () => {
  beforeEach(() => {
    resetClientBriefMemo()
  })

  it('registers the session client brief without altering user content', async () => {
    const h = harness({ clientProfile: { name: 'dsh-chat', version: '1.0.61', screen: { w: 360, h: 780, dpr: 3 } } })
    const parts = [{ type: 'text', text: '你好' }]
    const uploadId = await openAndFeed(h, parts)
    await h.handler.handle(DEVICE, { type: 'message-finish', uploadId } as ClientFrame)
    const call = h.prompt.mock.calls[0] as unknown[]
    expect(call[2]).toEqual(parts)
    expect(clientBriefTextForSession('sess-1')).toContain('[client-brief]')
    expect(clientBriefTextForSession('sess-1')).toContain('dsh-chat 1.0.61')
  })

  it('reassembles chunks by index and calls the same chat.prompt path', async () => {
    const h = harness()
    const parts = [
      { type: 'text', text: '看图' },
      { type: 'image', mediaType: 'image/jpeg', data: 'QUJD', name: 'a.jpg' },
    ]
    const uploadId = await openAndFeed(h, parts, { requestId: 'r-1' })
    expect(h.sent[0]).toMatchObject({ kind: 'message-open' })
    expect(lastData(h.sent)).toMatchObject({ ok: true, uploadId, index: 0, requestId: 'r-1' })
    expect(lastData(h.sent)['received']).toBeGreaterThan(0)

    await h.handler.handle(DEVICE, { type: 'message-finish', uploadId, requestId: 'r-2' } as ClientFrame)
    expect(h.prompt).toHaveBeenCalledOnce()
    const call = h.prompt.mock.calls[0] as unknown[]
    expect(call[1]).toBe('sess-1')
    expect(call[3]).toBe('queue')
    expect(call[4]).toBe('Asia/Shanghai')
    expect(h.sent.at(-1)).toMatchObject({ kind: 'message-finish' })
    expect(lastData(h.sent)).toMatchObject({
      ok: true,
      message: { sessionId: 'sess-1', accepted: true },
      requestId: 'r-2',
    })
  })

  it('consumes the upload on finish; replay is UPLOAD_NOT_FOUND', async () => {
    const h = harness()
    const uploadId = await openAndFeed(h, [{ type: 'text', text: 'hi' }])
    await h.handler.handle(DEVICE, { type: 'message-finish', uploadId } as ClientFrame)
    await h.handler.handle(DEVICE, { type: 'message-finish', uploadId } as ClientFrame)
    expect(h.sent.at(-1)).toMatchObject({ kind: 'error' })
    expect(lastData(h.sent)).toMatchObject({ code: 'UPLOAD_NOT_FOUND', requestType: 'message-finish' })
    expect(h.prompt).toHaveBeenCalledOnce()
  })

  it('rejects a conflicting chunk at the same index without poisoning the upload', async () => {
    const h = harness()
    const uploadId = await openAndFeed(h, [{ type: 'text', text: 'hi' }])
    await h.handler.handle(DEVICE, {
      type: 'message-chunk',
      uploadId,
      index: 0,
      data: encodedParts([{ type: 'text', text: 'other' }]),
    } as ClientFrame)
    expect(h.sent.at(-1)).toMatchObject({ kind: 'error' })
    expect(lastData(h.sent)).toMatchObject({ code: 'CHUNK_CONFLICT', requestType: 'message-chunk' })
  })

  it('enforces payload caps and connection-scoped upload limits', async () => {
    const h = harness()
    await h.handler.handle(DEVICE, {
      type: 'message-open',
      sessionId: 's',
      totalBytes: 13_000_000,
    } as ClientFrame)
    expect(lastData(h.sent)).toMatchObject({ code: 'UPLOAD_TOO_LARGE' })

    for (let i = 0; i < 4; i += 1) {
      await h.handler.handle(DEVICE, {
        type: 'message-open',
        sessionId: 's',
        totalBytes: 10,
      } as ClientFrame)
    }
    await h.handler.handle(DEVICE, {
      type: 'message-open',
      sessionId: 's',
      totalBytes: 10,
    } as ClientFrame)
    expect(lastData(h.sent)).toMatchObject({ code: 'UPLOAD_LIMIT' })
  })

  it('uses the REST idempotency table when a writer is injected', async () => {
    const h = harness({ withWriter: true })
    const parts = [{ type: 'text', text: 'hi' }]
    const uploadId = await openAndFeed(h, parts)
    await h.handler.handle(DEVICE, { type: 'message-finish', uploadId } as ClientFrame)
    expect(h.idempotent.size).toBe(1)

    const uploadId2 = await openAndFeed(h, parts)
    await h.handler.handle(DEVICE, { type: 'message-finish', uploadId: uploadId2 } as ClientFrame)
    expect(h.prompt).toHaveBeenCalledOnce()
    expect(lastData(h.sent)).toMatchObject({ ok: true, message: { sessionId: 'sess-1', accepted: true } })
  })

  it('dispose drops in-flight uploads (no cross-connection reuse)', async () => {
    const h = harness()
    const uploadId = await openAndFeed(h, [{ type: 'text', text: 'hi' }])
    h.handler.dispose()
    await h.handler.handle(DEVICE, { type: 'message-finish', uploadId } as ClientFrame)
    expect(lastData(h.sent)).toMatchObject({ code: 'UPLOAD_NOT_FOUND' })
  })
})
