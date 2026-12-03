/**
 * `src/host/tool-images.ts` 的单元测试（issue IKZX7G）。
 *
 * 覆盖点：image 块提取、tool-result 递归、失败结果不生图、
 * ptc/code 事件读 data.content、媒体类型/引用完整性过滤、
 * dsh-image-gen 批次 meta 兼容、按 attachmentId 去重。
 */
import { describe, expect, it } from 'vitest'
import { applyToolImages, toolImages } from '../src/host/tool-images.ts'

const goodRef = {
  attachmentId: 'sha256:aaa',
  mediaType: 'image/png',
  bytes: 1234,
  width: 640,
  height: 480,
}

function imageBlock(attachment: unknown) {
  return { type: 'image', attachment }
}

describe('toolImages 基础提取', () => {
  it('tool/result：message.content 中的 image 块被提取', () => {
    const data = { message: { content: [imageBlock(goodRef), { type: 'text', text: 'x' }] } }
    expect(toolImages(data)).toEqual([goodRef])
  })

  it('tool-result 块递归其 content', () => {
    const data = {
      message: {
        content: [
          { type: 'tool-result', content: [imageBlock(goodRef)] },
        ],
      },
    }
    expect(toolImages(data)).toEqual([goodRef])
  })

  it('isError 为 true 的 tool-result 块不递归', () => {
    const data = {
      message: {
        content: [{ type: 'tool-result', isError: true, content: [imageBlock(goodRef)] }],
      },
    }
    expect(toolImages(data)).toEqual([])
  })

  it('按 attachmentId 去重，Map 同键保留最后插入的引用（与上游语义一致）', () => {
    const dup = { ...goodRef, bytes: 9999 }
    const data = { message: { content: [imageBlock(goodRef), imageBlock(dup)] } }
    expect(toolImages(data)).toEqual([dup])
  })

  it('name 为字符串时保留', () => {
    const withName = { ...goodRef, name: 'chart.png' }
    expect(toolImages({ message: { content: [imageBlock(withName)] } })).toEqual([withName])
  })
})

describe('toolImages 失败结果不生图', () => {
  it('data.isError 为 true', () => {
    expect(toolImages({ isError: true, message: { content: [imageBlock(goodRef)] } })).toEqual([])
  })
  it('message.isError 为 true', () => {
    expect(toolImages({ message: { isError: true, content: [imageBlock(goodRef)] } })).toEqual([])
  })
  it('data.error 存在', () => {
    expect(toolImages({ error: 'boom', message: { content: [imageBlock(goodRef)] } })).toEqual([])
  })
})

describe('toolImages 引用完整性过滤', () => {
  const cases: Array<[string, unknown, number]> = [
    ['缺 attachmentId', { attachmentId: '', mediaType: 'image/png', bytes: 1, width: 1, height: 1 }, 0],
    ['attachmentId 全空白', { attachmentId: '   ', mediaType: 'image/png', bytes: 1, width: 1, height: 1 }, 0],
    ['媒体类型不在白名单', { attachmentId: 'a', mediaType: 'image/bmp', bytes: 1, width: 1, height: 1 }, 0],
    ['bytes 非正整数', { attachmentId: 'a', mediaType: 'image/png', bytes: 0, width: 1, height: 1 }, 0],
    ['bytes 非安全整数', { attachmentId: 'a', mediaType: 'image/png', bytes: 1.5, width: 1, height: 1 }, 0],
    ['width 为 0', { attachmentId: 'a', mediaType: 'image/png', bytes: 1, width: 0, height: 1 }, 0],
    ['height 为负', { attachmentId: 'a', mediaType: 'image/png', bytes: 1, width: 1, height: -2 }, 0],
    ['合法 gif 被接受', { attachmentId: 'a', mediaType: 'image/gif', bytes: 5, width: 2, height: 3 }, 1],
    ['合法 webp 被接受', { attachmentId: 'a', mediaType: 'image/webp', bytes: 5, width: 2, height: 3 }, 1],
  ]
  for (const [name, attachment, expected] of cases) {
    it(name, () => {
      expect(toolImages({ message: { content: [imageBlock(attachment)] } }).length).toBe(expected)
    })
  }
  it('attachment 为 null/非对象时跳过', () => {
    expect(toolImages({ message: { content: [imageBlock(null), imageBlock('x')] } })).toEqual([])
  })
})

describe('toolImages 事件形态', () => {
  it('tool/ptc-dispatch 读 data.content', () => {
    const data = { content: [imageBlock(goodRef)] }
    expect(toolImages(data, 'tool/ptc-dispatch')).toEqual([goodRef])
  })
  it('tool/code-dispatch 读 data.content', () => {
    const data = { content: [imageBlock(goodRef)] }
    expect(toolImages(data, 'tool/code-dispatch')).toEqual([goodRef])
  })
  it('ptc 事件不读 message.content', () => {
    const data = { message: { content: [imageBlock(goodRef)] }, content: [] }
    expect(toolImages(data, 'tool/ptc-dispatch')).toEqual([])
  })
})

describe('toolImages dsh-image-gen 批次 meta 兼容', () => {
  it('meta.kind 为 dsh-image-gen-batch 时遍历 meta.images', () => {
    const data = {
      meta: {
        kind: 'dsh-image-gen-batch',
        images: [{ kind: 'dsh-image-gen', attachment: goodRef }, { kind: 'other', attachment: goodRef }],
      },
    }
    expect(toolImages(data)).toEqual([goodRef])
  })
  it('普通 meta 单候选 dsh-image-gen 兼容', () => {
    const data = { meta: { kind: 'dsh-image-gen', attachment: goodRef } }
    expect(toolImages(data)).toEqual([goodRef])
  })
  it('meta 非 dsh-image-gen 时忽略', () => {
    expect(toolImages({ meta: { kind: 'other', attachment: goodRef } })).toEqual([])
    expect(toolImages({ meta: null })).toEqual([])
  })
})

describe('applyToolImages 挂载语义', () => {
  const goodRef2 = { ...goodRef, attachmentId: 'sha256:bbb' }

  it('tool/result 事件注入 images', () => {
    const event = { id: 'e1', type: 'tool/result', time: 1, data: { message: { content: [imageBlock(goodRef2)] } } }
    const out = applyToolImages(event as never)
    expect((out as { images?: unknown[] }).images).toEqual([goodRef2])
  })

  it('不修改入参事件（返回新对象）', () => {
    const event = { id: 'e2', type: 'tool/result', time: 1, data: { message: { content: [imageBlock(goodRef2)] } } }
    const out = applyToolImages(event as never)
    expect(out).not.toBe(event)
    expect(event.data).not.toHaveProperty('images')
  })

  it('无图片的事件原样返回同一对象', () => {
    const event = { id: 'e3', type: 'tool/result', time: 1, data: { message: { content: [] } } }
    expect(applyToolImages(event as never)).toBe(event)
  })

  it('非工具事件类型不注入', () => {
    const event = { id: 'e4', type: 'chat.message', time: 1, data: { message: { content: [imageBlock(goodRef2)] } } }
    expect(applyToolImages(event as never)).toBe(event)
  })

  it('数据为 undefined 时安全返回', () => {
    const event = { id: 'e5', type: 'tool/result', time: 1, data: undefined }
    expect(applyToolImages(event as never)).toBe(event)
  })
})
