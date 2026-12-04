# ADR-0011：助手回复里的本地图片继续走「桥侧字节 + attachmentId」，不引入媒体块投影

状态：accepted（2026-12-04）

## 背景

助手回复正文里常带本地图片，比如 `![](app/build/shots/x.png)` 或
`[Image: source: D:\…\.dsh-images\ab12….png]`。手机端要看到它，桥必须先把「正文里的一段路径」
变成客户端能取到字节的东西。这里曾有两个候选实现：

1. **`src/host/chat/assistant-images.ts`（本仓现有路线）**：扫正文里的交接标记与 markdown 图片语法，
   **读文件字节**（上限 16 MiB）、按 `sha256` 存进进程内 registry，把那段文本换成
   `{type:'image', attachment:{attachmentId}}`；客户端用现成的 `GET /api/v1/attachments/{id}` 取图。
2. **媒体块投影（社区分支的 `media-blocks.ts`）**：只在**文本层**把路径改写成
   `{type:'media', mediaType, path, name}` 块，**完全不碰文件系统**；客户端自己拿 `path` 去
   `/roots/resolve` + `/roots/{id}/content` 两步取字节。覆盖面更广（视频 / 音频 / 22 种扩展名），
   但需要客户端先有「媒体块」模型与一套新的取字节 + 渲染 UI。

## 决策

**保留路线 1，不引入路线 2。** 社区那份媒体块实现只吸收它已经证明必要的两点语义：

1. **历史事件是双层包装的**（`{type:'event', event:{type:'assistant/message', …}}`）。
   路线 1 早先只认扁平形状，对真实历史**一个块都长不出来** —— 这正是「手机上图片不显示」的主因。
   现在 `expandEvent` 先剥一层包装，剥完再按扁平形状处理。
2. **正文 `content` 可能是纯字符串**，不只是 parts 数组。字符串要拆成
   `[{type:'text'}, …imageBlocks]` 才能插图片块。

另外把「Windows 路径在 markdown 里被反斜杠转义吃掉」单独修在客户端（见 dsh-Chat
`43ae337`），与桥无关。

## 理由

- **一张图不该变成两次往返**。路线 2 的块只有路径，客户端得先 `roots/resolve` 拿 `rootId`、
  再 `roots/{id}/content` 拿字节；路线 1 一次 `attachments/{id}` 就够。手机在弱网下这一步的差别
  是「图能不能快点出来」。
- **授权判断留在服务端**。路线 1 由宿主读字节，路径是否在授权根内、文件多大、是不是图片，
  全在宿主判一次；路线 2 把 `path` 交给客户端，等于让客户端去问授权，多一层可被绕过的面
  （`roots/resolve` 本身也是要鉴权的，但把「读哪个文件」的意图摊在客户端上）。
- **客户端已有一条跑通的通道**。`chat_image.dart` / `image_viewer.dart` 已经在用
  `attachments/{id}`；换成媒体块要重写模型层（`content.dart`）、取字节层、渲染层三处，
  而收益只有「视频/音频也能显示」—— 这个需求目前**没有任何真机反馈**。
- **两条路线不能并存**：社区那份 `assistant-images.ts` 是**逐字复制**本仓的，但它已经不再
  接到历史装配里（改成只调媒体块投影）。同一段正文若两个实现都投影，会出现
  「一张图两遍」或「块里没有 attachmentId、客户端取不到」的错配。既然留路线 1，
  路线 2 的代码一行都不进。

## 后果

- 视频 / 音频 / `.svg` 等路线 1 不认的媒体暂不显示；若将来有真机需求，**先补客户端媒体渲染
  再回来讨论投影**，不要在服务端先长出没人消费的块。
- 大图（> 16 MiB）走路线 1 会被跳过（`MAX_BYTES`），表现为「图不显示」。若成为问题，
  正确的修法是提高上限或改成分块回源，而不是换成媒体块。
- 相关回归：`tests/assistant-images.spec.ts`（含包装形状与字符串正文两节）、
  dsh-Chat `app/test/md_destination_test.dart`。
