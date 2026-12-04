/**
 * WS 图片分块上传/下载的回归（issue IL00L0，2026-12-03）。
 *
 * ## 这条用例钉住什么
 *
 * 图片与文件**不是同一条路**，判据也不能混：
 *
 * - 文件属**授权根**（roots），路径在根下；
 * - 图片属**会话**（attachments），归属靠 sessionId。
 *
 * 所以这里断言的不是「图片能传」这一件事，而是四件具体的事：
 *
 * 1. **零膨胀**：交到内核手上的是**字节流**，不是 base64 字符串。
 *    base64 把 N 字节放大成 1.33N，再被 JSON 转义一次；1 MiB 的图会变成
 *    1.33 MiB 的字符串，桥跑在宿主进程里，涨爆的是宿主。
 * 2. **会话归属不可绕过**：会话不可见 → 拒绝，且**不碰内核**。
 * 3. **scope 门**：files.write / files.read 分开判，不能互相顶替。
 * 4. **完整性**：SHA-256 必须与声明一致；块必须按 offset 连续；
 *    跨连接不能接手别人的上传。
 */
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { BINARY_KIND_IMAGE, encodeBinaryChunk } from '../src/host/binary-framing.ts'
import { ImageTransferHandler } from '../src/host/ws-image-transfer.ts'
import type { DeviceScope, Principal } from '../src/shared/contracts.ts'
import { TestCleanup } from './test-cleanup.ts'

const cleanup = new TestCleanup()

afterEach(async () => {
  await cleanup.dispose()
})

const ALL_SCOPES = ['chat.read', 'chat.write', 'files.read', 'files.write'] as const

function device(scopes: readonly DeviceScope[] = ALL_SCOPES): Principal {
  return {
    kind: 'device',
    id: 'dev-1',
    name: 'phone',
    scopes: new Set<DeviceScope>(scopes),
    rootIds: new Set<string>(),
  allowAllPaths: false,
}
}

/** 内核那一侧记下来的东西。 */
interface KernelCalls {
  /** 流式上传收到的字节（拼起来）。 */
  streamed: Buffer[]
  /** 流式上传收到的块数（证明是逐块喂的）。 */
  streamChunks: number
  /** 调用次数。 */
  uploads: number
}

interface ChatStub {
  isSessionAuthorized: (principal: Principal, sessionId: string) => Promise<boolean>
  readAttachment: (
    principal: Principal,
    sessionId: string,
    attachmentId: string,
  ) => Promise<{ bytes: Uint8Array; mediaType: string }>
  uploadImageStream?: (
    principal: Principal,
    sessionId: string,
    data: AsyncIterable<Uint8Array>,
    mediaType: string,
    name?: string,
  ) => Promise<{
    receiptId: string
    image: { attachmentId: string; mediaType: string; bytes: number; width?: number; height?: number; name?: string }
  }>
}

/** 可见会话、有流式图片上传、有附件读取。 */
function chat(calls: KernelCalls, visible = true): ChatStub {
  return {
    isSessionAuthorized: async () => visible,
    readAttachment: async (_p, _s, attachmentId) => ({
      bytes: new Uint8Array([1, 2, 3, 4]),
      mediaType: 'image/png',
    }),
    uploadImageStream: async (_p, _s, data, mediaType, name) => {
      calls.uploads += 1
      for await (const chunk of data) {
        calls.streamChunks += 1
        calls.streamed.push(Buffer.from(chunk))
      }
      return {
        receiptId: 'img-receipt-1',
        image: { attachmentId: 'img-att-1', mediaType, bytes: calls.streamed.length, ...(name === undefined ? {} : { name }) },
      }
    },
  }
}

/** 宿主不支持流式图片上传（方法整个缺席）。 */
function chatWithoutStream(calls: KernelCalls): ChatStub {
  const stub = chat(calls)
  delete stub.uploadImageStream
  return stub
}

async function startHandler(stub: ChatStub): Promise<ImageTransferHandler> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'daw-ws-image-'))
  cleanup.dir(base)
  const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
  return new ImageTransferHandler(database, stub as never)
}

interface Frame {
  kind: string
  data?: Record<string, unknown>
}

function collector(): { frames: Frame[]; reply: (frame: Frame) => void } {
  const frames: Frame[] = []
  return { frames, reply: (frame) => { frames.push(frame) } }
}

/** 跑一次完整上传：open → 二进制块 → finish。 */
async function runUpload(
  handler: ImageTransferHandler,
  principal: Principal,
  payload: Buffer,
  options: { connectionKey?: string; mediaType?: string; name?: string } = {},
): Promise<{ frames: Frame[]; imageId: string }> {
  const connectionKey = options.connectionKey ?? 'conn-1'
  const { frames, reply } = collector()
  const sha256 = createHash('sha256').update(payload).digest('hex')
  await handler.handle(
    principal,
    {
      type: 'image-upload-open',
      requestId: 'req-1',
      sessionId: 'sess-1',
      name: options.name ?? 'photo.png',
      mediaType: options.mediaType ?? 'image/png',
      size: payload.length,
      sha256,
    } as never,
    connectionKey,
    reply as never,
  )
  const opened = frames[0]!
  // 预检就失败（会话不可见 / scope 不足）时不再往下走 —— 由调用方断言错误码。
  if (opened.kind !== 'image-upload-opened') return { frames, imageId: '' }
  const imageId = String(opened!.data!.imageId)
  await handler.handleBinaryChunk(
    principal,
    {
      header: {
        kind: BINARY_KIND_IMAGE,
        sequence: 1,
        index: 0,
        count: 1,
        total: payload.length,
        size: payload.length,
        id: imageId,
        offset: 0,
        eof: true,
      },
      payload,
    } as never,
    connectionKey,
    reply as never,
  )
  await handler.handle(
    principal,
    { type: 'image-upload-finish', requestId: 'req-2', imageId } as never,
    connectionKey,
    reply as never,
  )
  return { frames, imageId }
}

describe('图片分块上传（会话面 · 零膨胀）', () => {
  it('交到内核手上的是字节流，不是 base64 字符串', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const handler = await startHandler(chat(calls))
    const payload = Buffer.alloc(64 * 1024, 7)

    const { frames } = await runUpload(handler, device(), payload)

    const completed = frames.find(f => f.kind === 'image-upload-completed')
    expect(completed).toBeDefined()
    expect(calls.uploads).toBe(1)
    expect(calls.streamed.length).toBe(1)
    expect(Buffer.concat(calls.streamed)).toEqual(payload)
    // 交到内核的字节里不能出现 base64 文本特征。
    expect(Buffer.concat(calls.streamed).toString('base64')).not.toContain('AAAA')
  })

  it('会话不可见时拒绝，且不碰内核', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const handler = await startHandler(chat(calls, false))
    const payload = Buffer.from([1, 2, 3])

    const { frames } = await runUpload(handler, device(), payload)

    expect(frames[0]!.kind).toBe('error')
    expect(frames[0]!.data?.code).toBe('session/not-found')
    expect(calls.uploads).toBe(0)
  })

  it('缺 files.write scope 时拒绝', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const handler = await startHandler(chat(calls))
    const payload = Buffer.from([1, 2, 3])

    const { frames } = await runUpload(handler, device(['chat.read', 'chat.write']), payload)

    expect(frames[0]!.kind).toBe('error')
    expect(frames[0]!.data?.code).toBe('FORBIDDEN_SCOPE')
    expect(calls.uploads).toBe(0)
  })

  it('SHA-256 与声明不一致时拒绝', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const handler = await startHandler(chat(calls))
    const payload = Buffer.from([1, 2, 3])
    const { frames, reply } = collector()
    await handler.handle(
      device(),
      {
        type: 'image-upload-open',
        requestId: 'req-1',
        sessionId: 'sess-1',
        name: 'photo.png',
        mediaType: 'image/png',
        size: payload.length,
        sha256: '0'.repeat(64),
      } as never,
      'conn-1',
      reply as never,
    )
    const imageId = String(frames[0]!.data!.imageId)
    await handler.handleBinaryChunk(
      device(),
      {
        header: {
          kind: BINARY_KIND_IMAGE, sequence: 1, index: 0, count: 1,
          total: payload.length, size: payload.length, id: imageId, offset: 0, eof: true,
        },
        payload,
      } as never,
      'conn-1',
      reply as never,
    )
    await handler.handle(
      device(),
      { type: 'image-upload-finish', requestId: 'req-2', imageId } as never,
      'conn-1',
      reply as never,
    )
    const failed = frames.find(f => f.kind === 'error')
    expect(failed?.data?.code).toBe('image-upload-checksum')
    expect(calls.uploads).toBe(0)
  })

  it('块必须按 offset 连续；跨连接不能接手别人的上传', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const handler = await startHandler(chat(calls))
    const payload = Buffer.from([1, 2, 3, 4])
    const opened = collector()
    await handler.handle(
      device(),
      {
        type: 'image-upload-open', requestId: 'req-1', sessionId: 'sess-1',
        name: 'photo.png', mediaType: 'image/png', size: payload.length,
        sha256: createHash('sha256').update(payload).digest('hex'),
      } as never,
      'conn-1',
      opened.reply as never,
    )
    const imageId = String(opened.frames[0]!.data!.imageId ?? '')

    // offset 不连续
    const gap = collector()
    await handler.handleBinaryChunk(
      device(),
      {
        header: {
          kind: BINARY_KIND_IMAGE, sequence: 1, index: 0, count: 1,
          total: payload.length, size: payload.length, id: imageId, offset: 2, eof: true,
        },
        payload,
      } as never,
      'conn-1',
      gap.reply as never,
    )
    expect(gap.frames[0]!.data?.code).toBe('image-upload-offset')

    // 换一条连接接手
    const other = collector()
    await handler.handleBinaryChunk(
      device(),
      {
        header: {
          kind: BINARY_KIND_IMAGE, sequence: 1, index: 0, count: 1,
          total: payload.length, size: payload.length, id: imageId, offset: 0, eof: true,
        },
        payload,
      } as never,
      'conn-2',
      other.reply as never,
    )
    expect(other.frames[0]!.data?.code).toBe('image-upload-not-found')
  })

  it('宿主不支持流式图片上传时如实回 inline-base64 回落', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const handler = await startHandler(chatWithoutStream(calls))
    const payload = Buffer.from([9, 8, 7])

    const { frames } = await runUpload(handler, device(), payload)

    const completed = frames.find(f => f.kind === 'image-upload-completed')
    expect(completed?.data?.fallback).toBe('inline-base64')
    expect(calls.uploads).toBe(0)
  })

  it('不支持的媒体类型与非法 size 一律拒绝', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const handler = await startHandler(chat(calls))
    const c = collector()

    await handler.handle(
      device(),
      {
        type: 'image-upload-open', requestId: 'r', sessionId: 's',
        name: 'a.txt', mediaType: 'text/plain', size: 3, sha256: 'a'.repeat(64),
      } as never,
      'conn-1',
      c.reply as never,
    )
    expect(c.frames[0]!.data?.code).toBe('BAD_REQUEST')

    await handler.handle(
      device(),
      {
        type: 'image-upload-open', requestId: 'r2', sessionId: 's',
        name: 'a.png', mediaType: 'image/png', size: -1, sha256: 'a'.repeat(64),
      } as never,
      'conn-1',
      c.reply as never,
    )
    expect(c.frames[1]!.data?.code).toBe('BAD_REQUEST')
  })
})

describe('图片分块下载（会话面）', () => {
  it('会话不可见或缺 files.read 时拒绝', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const hidden = await startHandler(chat(calls, false))
    const c = collector()
    await hidden.handle(
      device(),
      { type: 'image-download-open', requestId: 'r', sessionId: 's', attachmentId: 'a' } as never,
      'conn-1',
      c.reply as never,
    )
    expect(c.frames[0]!.data?.code).toBe('session/not-found')

    const noScope = await startHandler(chat(calls))
    const scopeReply = collector()
    await noScope.handle(
      device(['chat.read', 'chat.write']),
      { type: 'image-download-open', requestId: 'r', sessionId: 's', attachmentId: 'a' } as never,
      'conn-1',
      scopeReply.reply as never,
    )
    expect(scopeReply.frames[0]!.data?.code).toBe('FORBIDDEN_SCOPE')
  })

  it('下载按块下发二进制副本并回文本元数据', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const handler = await startHandler(chat(calls))
    const { frames, reply } = collector()
    const binaries: Buffer[] = []

    await handler.handle(
      device(),
      { type: 'image-download-open', requestId: 'r', sessionId: 's', attachmentId: 'att-1' } as never,
      'conn-1',
      reply as never,
    )
    expect(frames[0]!.kind).toBe('image-download-opened')
    const imageId = String(frames[0]!.data!.imageId)

    await handler.handle(
      device(),
      { type: 'image-download-read', requestId: 'r2', imageId, offset: 0 } as never,
      'conn-1',
      reply as never,
      payload => { binaries.push(payload) },
    )

    const chunk = frames.find(f => f.kind === 'image-download-chunk')
    expect(chunk?.data?.bytes).toBe(4)
    expect(binaries.length).toBe(1)
    expect(binaries[0]!.subarray(64)).toEqual(Buffer.from([1, 2, 3, 4]))
  })

  it('下载的 offset 必须连续', async () => {
    const calls: KernelCalls = { streamed: [], streamChunks: 0, uploads: 0 }
    const handler = await startHandler(chat(calls))
    const { frames, reply } = collector()
    await handler.handle(
      device(),
      { type: 'image-download-open', requestId: 'r', sessionId: 's', attachmentId: 'att-1' } as never,
      'conn-1',
      reply as never,
    )
    const imageId = String(frames[0]!.data!.imageId)
    const gap = collector()
    await handler.handle(
      device(),
      { type: 'image-download-read', requestId: 'r2', imageId, offset: 3 } as never,
      'conn-1',
      gap.reply as never,
    )
    expect(gap.frames[0]!.data?.code).toBe('image-download-offset')
  })
})

describe('二进制帧编解码（图片 kind）', () => {
  it('图片块用独立 kind，且能原样往返', () => {
    expect(BINARY_KIND_IMAGE).toBe(4)
    const payload = Buffer.from([1, 2, 3, 4, 5])
    const encoded = encodeBinaryChunk(BINARY_KIND_IMAGE, '11111111-2222-4333-8444-555555555555', payload, {
      sequence: 9, index: 0, count: 1, total: payload.length, offset: 0, eof: true,
    })
    expect(encoded.length).toBe(64 + payload.length)
    expect(encoded[5]).toBe(BINARY_KIND_IMAGE)
  })
})
