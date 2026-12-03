/**
 * 工具结果图片提取（issue IKZX7G：学习移动网关 tool-result-images-v1）。
 *
 * 移植自上游 mobile-gateway `lib/tool-images.mjs`：**只传递持久附件引用**
 * （attachmentId/mediaType/bytes/width/height/name），字节不随事件内联，
 * 客户端后续用既有 `attachment` 控制帧向 Host 读取。桥已具备 `attachment`
 * 帧（ws-handler.ts），引用结构与消息 images 一致，无上行新帧。
 *
 * 语义要点（与上游逐条对齐）：
 * - 只接受 png/jpeg/webp/gif 四种媒体类型；attachmentId 非空、
 *   bytes/width/height 为正安全整数，缺一不可；
 * - 失败结果不生图（data.isError / data.message.isError / data.error 任一为真即跳过）；
 * - `tool/result` 读 `data.message.content`，`tool/ptc-dispatch`、`tool/code-dispatch`
 *   读 `data.content`；
 * - content 中 `image` 块取其 attachment，`tool-result` 块递归其 content（
 *   isError 为 true 的块不递归）；
 * - 兼容 dsh-image-gen 批次的 meta（kind 为 dsh-image-gen-batch 时遍历
 *   meta.images，否则按 meta 单候选处理）。
 */
import type { WorkspaceEvent } from '../shared/contracts.ts'
import type { ImageAttachmentRefLike } from './bridge/kernel-contracts.ts'

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/**
 * 从工具事件数据中提取持久附件引用数组。
 *
 * @param data 工具事件原始 data（与内核事件 data 同形）
 * @param type 事件类型，默认 `tool/result`
 * @returns 按 attachmentId 去重后的引用数组（未命中时为空数组）
 */
export function toolImages(data: Record<string, unknown>, type: string = 'tool/result'): ImageAttachmentRefLike[] {
  const images = new Map<string, ImageAttachmentRefLike>()
  const add = (attachment: unknown): void => {
    if (attachment === null || typeof attachment !== 'object') return
    const a = attachment as Record<string, unknown>
    if (
      typeof a.attachmentId !== 'string'
      || a.attachmentId.trim() === ''
      || !IMAGE_TYPES.has(a.mediaType as string)
      || !['bytes', 'width', 'height'].every(
        key => Number.isSafeInteger(a[key]) && (a[key] as number) > 0,
      )
    ) return
    const ref: ImageAttachmentRefLike = {
      attachmentId: a.attachmentId,
      mediaType: a.mediaType as string,
      bytes: a.bytes as number,
      width: a.width as number,
      height: a.height as number,
    }
    if (typeof a.name === 'string') ref.name = a.name
    images.set(ref.attachmentId, ref)
  }
  const visit = (blocks: unknown): void => {
    if (!Array.isArray(blocks)) return
    for (const block of blocks) {
      if (block === null || typeof block !== 'object') continue
      const b = block as Record<string, unknown>
      if (b.type === 'image') add(b.attachment)
      else if (b.type === 'tool-result' && b.isError !== true) visit(b.content)
    }
  }
  // 失败结果不当作成功生图；成功批次仍可包含单项失败的文字。
  if (data.isError === true || (data.message as Record<string, unknown> | undefined)?.isError === true || data.error) return []
  const readsMessageContent = type === 'chat.tool.result' || type === 'tool/result'
  visit(readsMessageContent ? (data.message as Record<string, unknown> | undefined)?.content : data.content)
  // dsh-image-gen 的普通调用还会持久化 presentation meta；兼容仅保留 meta 的结果。
  const meta = data.meta
  const candidates = meta !== null && typeof meta === 'object'
    && (meta as Record<string, unknown>).kind === 'dsh-image-gen-batch'
    && Array.isArray((meta as Record<string, unknown>).images)
    ? ((meta as Record<string, unknown>).images as unknown[])
    : [meta]
  for (const candidate of candidates) {
    if (candidate !== null && typeof candidate === 'object' && (candidate as Record<string, unknown>).kind === 'dsh-image-gen') {
      add((candidate as Record<string, unknown>).attachment)
    }
  }
  return [...images.values()]
}

/** 需要注入工具图片引用的事件类型（与上游 mobile-gateway 一致）。 */
export const TOOL_IMAGE_EVENT_TYPES: ReadonlySet<string> = new Set([
  // 桥规范化后的事件名（实时路径上客户端看到的就是这三个）。
  'chat.tool.result',
  'chat.tool.ptc-dispatch',
  'chat.tool.code-dispatch',
  // 内核原始事件名：历史路径与内核直通的事件仍是这个口径，一并认。
  'tool/result',
  'tool/ptc-dispatch',
  'tool/code-dispatch',
])

/**
 * 给一条内核事件注入工具图片引用（issue IKZX7G）。
 *
 * 命中工具事件类型时提取持久附件引用挂在事件对象上（与上游 mobile-gateway 的
 * `{...images.length ? { images } : {}}` 形态一致）；**不修改入参事件**，返回新对象，
 * 避免影响事件总线上的其它订阅者。无命中引用时原样返回。
 */
export function applyToolImages(event: WorkspaceEvent): WorkspaceEvent & { images?: ImageAttachmentRefLike[] } {
  if (typeof event.type === 'string' && TOOL_IMAGE_EVENT_TYPES.has(event.type)) {
    const images = toolImages(event.data ?? {}, event.type)
    if (images.length > 0) return { ...event, images }
  }
  return event
}
