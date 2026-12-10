import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { expandAssistantMedia, splitMediaPaths } from '../src/host/chat/assistant-media.ts'

function assistantEvent(text: string): Record<string, unknown> {
  return {
    type: 'assistant/message',
    seq: 7,
    time: 1_765_000_000_000,
    data: { message: { role: 'assistant', content: [{ type: 'text', text }] } },
  }
}

/** 真机历史是包装过的（`{event:{…}}`），见 assistant-images.spec.ts 的同名辅助。 */
function wrapped(event: Record<string, unknown>): Record<string, unknown> {
  return { event }
}

function contentOf(event: Record<string, unknown>): unknown[] {
  return (event.data as { message: { content: unknown[] } }).message.content
}

/**
 * 助手消息里的媒体块（ADR-0012）。
 *
 * 背景：ADR-0011 为了「图片一次往返」不引入媒体块；视频必须走 Range 流式，
 * 于是 2026-12-09 补了这条文本层投影。客户端 `lib/bridge/media.dart` 按
 * `{type:'media', mediaType, path, name}` 解析，再 `roots/resolve` + `content` 取字节。
 */
describe('assistant media blocks', () => {
  it('把正文里的视频路径换成媒体块，并保留其余文本', () => {
    const [expanded] = expandAssistantMedia([
      assistantEvent('渲染好了：\n/media/wangke/out/final.mp4\n可以播了。'),
    ]) as [Record<string, unknown>]
    const content = contentOf(expanded)
    expect(content).toEqual([
      { type: 'text', text: '渲染好了：\n\n可以播了。' },
      { type: 'media', mediaType: 'video/mp4', path: '/media/wangke/out/final.mp4', name: 'final.mp4' },
    ])
  })

  it('纯字符串正文：拆成 text 块 + 媒体块', () => {
    const [expanded] = expandAssistantMedia([assistantEvent('/abs/take.wav')]) as [Record<string, unknown>]
    expect(contentOf(expanded)).toEqual([
      { type: 'media', mediaType: 'audio/wav', path: '/abs/take.wav', name: 'take.wav' },
    ])
  })

  it('认包装形状（{event:{…}}），外层字段原样保留', () => {
    const [expanded] = expandAssistantMedia([
      wrapped(assistantEvent('/abs/clip.mov')),
    ]) as [Record<string, unknown>]
    const inner = expanded.event as Record<string, unknown>
    const content = contentOf(inner)
    expect(content).toEqual([
      { type: 'media', mediaType: 'video/quicktime', path: '/abs/clip.mov', name: 'clip.mov' },
    ])
    expect(inner.seq).toBe(7)
  })

  it('Windows 反斜杠路径统一成正斜杠', () => {
    const [expanded] = expandAssistantMedia([assistantEvent('D:\\shots\\a.mp4')]) as [Record<string, unknown>]
    expect(contentOf(expanded)).toEqual([
      { type: 'media', mediaType: 'video/mp4', path: 'D:/shots/a.mp4', name: 'a.mp4' },
    ])
  })

  it('用户消息里的路径不动（只投影助手）', () => {
    const user = {
      type: 'user/message',
      data: { message: { role: 'user', content: [{ type: 'text', text: '/abs/a.mp4' }] } },
    }
    expect(expandAssistantMedia([user])).toEqual([user])
  })

  it('URL 里的路径不误伤', () => {
    const events = [assistantEvent('见 https://example.com/videos/a.mp4 这个链接')]
    expect(expandAssistantMedia(events)).toEqual(events)
  })

  it('同一路径去重，且单条消息最多 8 条', () => {
    const nine = Array.from({ length: 9 }, (_, i) => `/abs/v${i}.mp4`)
    const [expanded] = expandAssistantMedia([
      assistantEvent(`${nine.join('\n')}\n/abs/v0.mp4`),
    ]) as [Record<string, unknown>]
    const media = contentOf(expanded).filter((b) => (b as { type: string }).type === 'media')
    expect(media).toHaveLength(8)
    expect(media.map((b) => (b as { path: string }).path)).toEqual(nine.slice(0, 8))
  })

  it('非媒体扩展名与相对路径保持原样', () => {
    const events = [assistantEvent('日志在 /abs/app.log，脚本是 scripts/run.sh，图 app/x.png')]
    expect(expandAssistantMedia(events)).toEqual(events)
  })

  it('splitMediaPaths 单独可用：返回去路径文本与引用', () => {
    const split = splitMediaPaths('A /x/y.mp3 B C:/z/w.webm')
    expect(split.text).toBe('A  B')
    expect(split.refs).toEqual([
      { path: '/x/y.mp3', name: 'y.mp3', mediaType: 'audio/mpeg' },
      { path: 'C:/z/w.webm', name: 'w.webm', mediaType: 'video/webm' },
    ])
  })

  it('markdown 链接目标里的绝对媒体路径也投影（链接保留 label 文字）', () => {
    const [expanded] = expandAssistantMedia([
      assistantEvent('看这个 [录屏](/abs/screen.mp4) 和 ![封面](/abs/cover.png)'),
    ]) as [Record<string, unknown>]
    expect(contentOf(expanded)).toEqual([
      { type: 'text', text: '看这个 录屏 和 ![封面](/abs/cover.png)' },
      { type: 'media', mediaType: 'video/mp4', path: '/abs/screen.mp4', name: 'screen.mp4' },
    ])
  })

  it('markdown 图片目标是视频时整段删掉', () => {
    const [expanded] = expandAssistantMedia([
      assistantEvent('预览：![demo](/abs/demo.webm) 完'),
    ]) as [Record<string, unknown>]
    expect(contentOf(expanded)).toEqual([
      { type: 'text', text: '预览： 完' },
      { type: 'media', mediaType: 'video/webm', path: '/abs/demo.webm', name: 'demo.webm' },
    ])
  })

  it('markdown 目标里的相对路径按会话 cwd 解析，越界不投影', () => {
    // 期望值用 path.resolve 算，别写死 POSIX 分隔符 —— Windows 上会得到 `\\work\\sess\\…`。
    // 生产口径还会把反斜杠归一成 `/`（assistant-media 的 resolveMediaPath），期望值同步归一。
    const baseDir = path.resolve('/work/sess')
    const events = [assistantEvent('出片了 ![v](out/clip.mp4) 和 [坏](../../etc/x.mp4)')]
    const [expanded] = expandAssistantMedia(events, { baseDir }) as [Record<string, unknown>]
    expect(contentOf(expanded)).toEqual([
      { type: 'text', text: '出片了  和 [坏](../../etc/x.mp4)' },
      {
        type: 'media',
        mediaType: 'video/mp4',
        path: path.resolve(baseDir, 'out/clip.mp4').split(path.sep).join('/'),
        name: 'clip.mp4',
      },
    ])
  })

  it('没有 cwd 基准时相对路径保持原样', () => {
    const events = [assistantEvent('![v](out/clip.mp4)')]
    expect(expandAssistantMedia(events)).toEqual(events)
  })

  it('file:// 前缀还原成文件系统路径', () => {
    const [expanded] = expandAssistantMedia([
      assistantEvent('本机 file:///D:/media/a.mp3 可听'),
    ]) as [Record<string, unknown>]
    expect(contentOf(expanded)).toEqual([
      { type: 'text', text: '本机  可听' },
      { type: 'media', mediaType: 'audio/mpeg', path: 'D:/media/a.mp3', name: 'a.mp3' },
    ])
  })
})
