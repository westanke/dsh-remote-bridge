# ADR-0013：媒体传输三处硬化（mtime 取整、读配额、附件流式）

- 状态：accepted（2026-12-09）
- 来源：从 `asulada/dsh-remote-bridge` fork（`451929f`，分叉点 `ad4db52`）移植
  `83cdd47` / `d34b60d` / `5bac2b8` / `ec9eeaf` 四个提交的设计与回归，按本仓结构重写。
- 触及：`src/host/stat-metadata.ts`（新）、`root-resolver.ts`、`file-service.ts`、
  `ws-file-transfer.ts`、`auth.ts`、`router.ts`、`bridge/attachments.ts`、`chat/content.ts`、
  `chat/routes/files.ts`、`chat/assistant-images.ts`、`index.ts`

## 1. `modifiedAt` 只发整数毫秒

**症状**：文件面板「最近修改」显示 `1765180800000.123`，客户端（Dart `int`）解析崩。
**根因**：`fs.Stats.mtimeMs` 在部分文件系统（NTFS、SMB）带 100ns 小数，`JSON.stringify` 原样发出，
而 openapi 里 `ResolvedEntry.modifiedAt` 声明 `integer` —— 文档与实现不一致，实现错了。
**决定**：新增 `modifiedAtOf(info)` 统一 `Math.floor`，根解析、文件列表、内容探查/写入、ETag、
WS 传输六处全走它；openapi 的 `FileEntry.modifiedAt` 从 `number` 收紧为 `integer`。
**否决**：客户端容错（`double` 再取整）—— 协议声明 integer，服务端就该守。

## 2. 字节流路径单独限流（600/60s，按 peer 分桶）

**症状**：真机滚动图片墙 / 拖动视频进度条，一条 4G 链路上把 `/roots/{id}/content` 打到 429，
和「管理操作」（写文件、发消息）抢同一个 60 次/分钟桶。
**决定**：`auth.ts` 增加 `isByteStreamRequest(method, pathname)`（只认 GET：`roots/resolve`、
`roots/{id}/content`、`attachments/{id}`、`image-handoff`，fail-closed）与 `readLimiter`，
每 peer 600 次/60s；主桶不动。`router.ts` 只在命中时传 `principal(req,{bucket:'read'})`，
429 带 `Retry-After` 头（秒，向上取整）。openapi 抽 `RateLimited` 响应复用。
**取舍**：不是「取消限流」也不是「所有 GET 免限流」—— 流式路径按字节预算走 Range，
请求数天然多；管理接口仍按 60/60s。peer 分桶沿用现有 local/tunnelled 两档。

## 3. 附件/交接图流式发送（不再整包进内存）

**症状**：`GET /chats/{id}/attachments/{aid}` 与 `GET /image-handoff` 用 `readFile` 全量读进
内存再 `res.end(buffer)`；大视频/大图时桥 RSS 飙、首字节等到读完。
**决定**：`content.ts` 引入 `AttachmentSource = {path,size,mediaType} | {bytes,mediaType}`：
- 桥合成附件（助手图片）本来就落盘，直接回 `stat` 路径；
- 交接图新增 `handoffImagePath` 注入（生产由 `index.ts` 给 `resolveHandoffImageFile`），
  注入缺席时退回内核字节模式（测试/旧装配保持可用）；
- 路由用 `pipeline(createReadStream(path), res)` 流式发，`Content-Length` 取 `size`；
- 嗅探（前 12 字节）与 sha256 也改成 `open()+read` / `createHash+pipeline`，不再 `readFile`。
**结果**：`tests/attachment-api.spec.ts` 新增 4096 字节逐字节比对 + `Content-Length` 用例。

## 4. 为什么不整份照搬 fork

fork 把上述三处和媒体块增强、`committed` 帧媒体数组、多设备根发现、按设备与会话的
字节预算一起做了；本仓的分叉点在 `ad4db52` 之后各自演进（本仓已有 `cachedClientVersion`
权限修复、`roots/resolve` 最长前缀匹配等）。本次只取**与本仓缺的语义**对应的部分，
其余（`committed` 帧媒体、图片进媒体块）按 ADR-0012 补记的理由不做。
