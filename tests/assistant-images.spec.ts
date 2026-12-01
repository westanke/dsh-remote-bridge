import { TestCleanup } from './test-cleanup.ts'
import { mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { expandAssistantImages, lookupSyntheticAttachment, registerAssistantImage, splitImageMarkers } from '../src/host/chat/assistant-images.ts'

const cleanup = new TestCleanup()

afterEach(async () => {
  await cleanup.dispose()
})

/** 1×1 PNG 的魔数 + 少量尾字节：`sniffMediaType` 只看头 12 字节。 */
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x00, 0x00, 0x00, 0x00,
])

async function tempImage(name = 'shot.png'): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'daw-assistant-image-'))
  cleanup.dir(dir)
  const file = path.join(dir, name)
  await writeFile(file, PNG_BYTES)
  return file
}

function assistantEvent(text: string): Record<string, unknown> {
  return {
    type: 'assistant/message',
    seq: 7,
    time: 1_765_000_000_000,
    data: { message: { role: 'assistant', content: [{ type: 'text', text }] } },
  }
}

/**
 * 助手消息里的图片。
 *
 * 背景：手机端只认两种图片源（附件 REST + 用户发图回显），模型输出只有文本，
 * 于是「助手发图」此前没有任何通道。桥把正文里的 `[Image: source: …]` /
 * `![](…)` 换成 `{type:'image', attachment:{attachmentId}}`，并把字节登记在
 * 桥侧索引里（内核不认识桥合成的 ref，交给内核必然 404）。
 */
describe('assistant image blocks', () => {
  it('把占位文本换成图片块，并保留其余文本', async () => {
    const file = await tempImage()
    const event = assistantEvent(`接口返回如下：\n\n[Image: source: ${file}]\n\n以上。`)
    const [expanded] = (await expandAssistantImages('sess-1', [event])) as [Record<string, unknown>]
    const content = (expanded.data as { message: { content: unknown[] } }).message.content
    expect(content).toHaveLength(2)
    expect(content[0]).toMatchObject({ type: 'text' })
    expect((content[0] as { text: string }).text).not.toContain('[Image:')
    expect((content[0] as { text: string }).text).toBe('接口返回如下：\n\n以上。')
    const image = content[1] as { type: string; attachment: { attachmentId: string } }
    expect(image.type).toBe('image')
    expect(image.attachment.attachmentId).toMatch(/^sha256:[0-9a-f]{64}$/)
    // 登记后的字节可以从桥侧索引取回，且只对该会话可见。
    const lookup = lookupSyntheticAttachment('sess-1', image.attachment.attachmentId)
    expect(lookup?.path).toBe(file)
    expect(lookup?.mediaType).toBe('image/png')
    expect(lookupSyntheticAttachment('sess-2', image.attachment.attachmentId)).toBeUndefined()
  })

  it('Markdown 图片语法同样识别', async () => {
    const file = await tempImage('md.jpg')
    const split = splitImageMarkers(`看 ![](${file}) 是不是要的`)
    expect(split.paths).toEqual([file])
    expect(split.text).toBe('看  是不是要的')
  })

  it('不是图片的文件保持原文', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'daw-assistant-image-'))
    cleanup.dir(dir)
    const file = path.join(dir, 'notes.txt')
    await writeFile(file, 'hello')
    const event = assistantEvent(`[Image: source: ${file}]`)
    const [expanded] = (await expandAssistantImages('sess-1', [event])) as [Record<string, unknown>]
    const content = (expanded.data as { message: { content: unknown[] } }).message.content
    expect(content).toHaveLength(1)
    expect((content[0] as { text: string }).text).toContain('[Image:')
  })

  it('不存在的路径不会让整次历史读取失败', async () => {
    const event = assistantEvent('[Image: source: /nonexistent/nope.png]')
    const [expanded] = (await expandAssistantImages('sess-1', [event])) as [Record<string, unknown>]
    const content = (expanded.data as { message: { content: unknown[] } }).message.content
    expect(content).toHaveLength(1)
    expect((content[0] as { text: string }).text).toContain('[Image:')
    expect(await registerAssistantImage('sess-1', '/nonexistent/nope.png')).toBeUndefined()
  })

  it('非助手消息不处理', async () => {
    const file = await tempImage()
    const event = {
      type: 'user/message',
      data: { message: { role: 'user', content: [{ type: 'text', text: `[Image: source: ${file}]` }] } },
    }
    const [expanded] = (await expandAssistantImages('sess-1', [event])) as [Record<string, unknown>]
    expect(expanded).toBe(event)
  })
})
