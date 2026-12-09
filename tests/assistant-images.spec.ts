import { TestCleanup } from './test-cleanup.ts'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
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
 * 真机上的历史事件是**包装过的**：`{event:{type:'assistant/message', …}}`。
 *
 * dsh-Chat 的 `history_page.dart` 就是按 `e['event']` 解的（「REST 返回 {event:{...}}
 * 包装；WS history 同构。容错：直接给事件体也收」），WS 事件流那一路还多一层
 * `type:'event'`。
 */
function wrappedAssistantEvent(text: string): Record<string, unknown> {
  return { event: assistantEvent(text) }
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

  /**
   * 真机上的历史事件是**包装过的**：`{event:{type:'assistant/message', …}}`。
   *
   * dsh-Chat 的 `history_page.dart` 就是按 `e['event']` 解的（「REST 返回 {event:{...}}
   * 包装；WS history 同构。容错：直接给事件体也收」）。早先 `expandEvent` 只认扁平
   * 形状，于是真机上一个图片块都长不出来：助手正文里的 `[Image: source: …]` 只能被
   * markdown 渲染器当成坏图（2026-11-30 真机复现）。
   */
  describe('包装形状（真机历史实际形状）', () => {
    it('`{event:{…}}` 包装里也能长出图片块，外层字段原样保留', async () => {
      const file = await tempImage()
      const event = wrappedAssistantEvent(`结果如下：\n\n[Image: source: ${file}]`)
      const [expanded] = (await expandAssistantImages('sess-1', [event])) as [Record<string, unknown>]
      // 外层仍是包装：客户端按 `event.event` 解，不能被我们拆平。
      expect(expanded).toHaveProperty('event')
      const inner = (expanded as { event: { data: { message: { content: unknown[] } } } }).event
      const content = inner.data.message.content
      expect(content).toHaveLength(2)
      expect((content[0] as { text: string }).text).toBe('结果如下：')
      const image = content[1] as { type: string; attachment: { attachmentId: string } }
      expect(image.type).toBe('image')
      expect(image.attachment.attachmentId).toMatch(/^sha256:[0-9a-f]{64}$/)
      // 登记后的字节能从桥侧索引取回。
      expect(lookupSyntheticAttachment('sess-1', image.attachment.attachmentId)?.path).toBe(file)
    })

    it('WS 事件流那一路的多一层 `type:"event"` 也认（剥两层）', async () => {
      const file = await tempImage()
      const event = { type: 'event', event: assistantEvent(`看这个：[Image: source: ${file}]`) }
      const [expanded] = (await expandAssistantImages('sess-1', [event])) as [Record<string, unknown>]
      // 两层都在：外层 `type:'event'`，内层才是消息体。
      expect((expanded as { type?: unknown }).type).toBe('event')
      const inner = (expanded as { event: { data: { message: { content: unknown[] } } } }).event
      const content = inner.data.message.content
      expect(content).toHaveLength(2)
      expect((content[0] as { text: string }).text).toBe('看这个：')
      expect((content[1] as { type: string }).type).toBe('image')
    })

    it('包装里没有可换的图时**原样返回**（不白改一遍形状）', async () => {
      const event = wrappedAssistantEvent('没有图的普通回答')
      const [expanded] = (await expandAssistantImages('sess-1', [event])) as [Record<string, unknown>]
      expect(expanded).toBe(event)
    })
  })

  /**
   * 内核历史里 `content` 有时是**纯字符串**（不是块数组）—— `hasReplyContentOf`
   * 就是为这个形状留了分支（`access.ts` 的 `typeof content === 'string'`）。
   * 早先 `expandEvent` 只认数组，于是这类消息一个图片块都长不出来。
   */
  describe('纯字符串正文', () => {
    it('字符串正文里的图片标记也换成图片块', async () => {
      const file = await tempImage()
      const event = {
        type: 'assistant/message',
        data: { message: { role: 'assistant', content: `看这个：[Image: source: ${file}]` } },
      }
      const [expanded] = (await expandAssistantImages('sess-1', [event])) as [Record<string, unknown>]
      const content = (expanded.data as { message: { content: unknown[] } }).message.content
      expect(Array.isArray(content)).toBe(true)
      const blocks = content as unknown[]
      expect(blocks).toHaveLength(2)
      expect((blocks[0] as { text: string }).text).toBe('看这个：')
      expect((blocks[1] as { type: string }).type).toBe('image')
    })

    it('字符串正文里没有图时原样返回', async () => {
      const event = {
        type: 'assistant/message',
        data: { message: { role: 'assistant', content: '纯文字' } },
      }
      const [expanded] = (await expandAssistantImages('sess-1', [event])) as [Record<string, unknown>]
      expect(expanded).toBe(event)
    })
  })

  describe('相对路径（交付脚本、出图流程常写 data/…）', () => {
    it('给了 cwd 基准时按基准展开并登记', async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'daw-assistant-image-'))
      cleanup.dir(dir)
      await mkdir(path.join(dir, 'out'), { recursive: true })
      await writeFile(path.join(dir, 'out', 'chart.png'), PNG_BYTES)
      const [expanded] = (await expandAssistantImages(
        'sess-rel',
        [assistantEvent('出图：![](out/chart.png)')],
        { baseDir: dir },
      )) as [Record<string, unknown>]
      const blocks = (expanded.data as { message: { content: unknown[] } }).message.content
      expect(blocks).toHaveLength(2)
      expect((blocks[1] as { type: string }).type).toBe('image')
    })

    it('没有 cwd 基准时不猜基准，原样保留', async () => {
      const event = assistantEvent('出图：![](out/chart.png)')
      const [expanded] = (await expandAssistantImages('sess-rel', [event])) as [Record<string, unknown>]
      expect(expanded).toBe(event)
    })
  })
})
