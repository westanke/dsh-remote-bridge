/**
 * 文件 WS 处理器（/ws/mobile）：浏览、写操作、回收站。
 *
 * 对齐 mobile-gateway v0.11.1，并在 2026-11-28 把原本只在 REST 的文件写/回收站
 * 补成帧（issue：帧化 REST-only 能力）：
 * - `file-list`：授权根内列举目录（FileService.list），与
 *   `GET /api/v1/roots/{id}/entries` 同源。
 * - `directory-create`：授权根内新建目录（FileService.createEntry），与
 *   `POST /api/v1/roots/{id}/entries {kind:'directory'}` 同源。
 * - `file-write`：写文件内容（base64 入参 → FileService.writeContent），与
 *   `PUT /api/v1/roots/{id}/content` 同源；体积上限复用桥的 `maxUploadBytes`。
 * - `file-rename`：改名/移动（FileService.moveEntry），与 `PATCH .../entries` 同源。
 * - `file-delete`：移入回收站（FileService.trashEntry），与 `DELETE .../entries` 同源。
 * - `trash-list` / `trash-restore`：与 `GET /trash`、`POST /trash/{id}/restore` 同源。
 *
 * 安全模型（与 REST 完全一致，**不另写一套**）：
 * - 路径参数以「`rootId` + 授权根内相对路径」为主；`file-list` 另保留宿主绝对
 *   路径的**兼容**入口（老客户端按 REST 习惯传绝对路径），绝对路径仍要过
 *   `matchAuthorizedRootResolved` 授权根校验，命中不了就回 `PATH_OUTSIDE_ROOTS`。
 * - 写类帧（file-write / file-rename / file-delete / trash-restore）只收相对路径，
 *   不接受绝对路径 —— 避免「看起来是根内」的字符串被当成宿主路径解析。
 * - 逐段校验与符号链接复核在 FileService → `resolveAuthorizedPath` 内完成
 *   （`..`、绝对路径、盘符、越过根的符号链接都会在那里被拒）。
 * - `rootId` 提示命中不了授权根时统一回 `ROOT_NOT_FOUND`（不区分「不存在」与
 *   「没授权」，避免拿错误码当存在性探针）。
 * - 帧上只回「根内相对路径 + rootId」，**不回**宿主绝对路径。
 */
import { createHash } from 'node:crypto'
import { resolve as resolvePath } from 'node:path'
import type { Principal } from '../shared/contracts.ts'
import type { StoredRoot, WorkspaceDatabase } from './database.ts'
import type { ClientFrame, SendFrame } from './ws-protocol.ts'
import { matchAuthorizedRootResolved } from './root-resolver.ts'
import { ApiError } from './errors.ts'
import { parentWirePath } from './path-policy.ts'

/**
 * `file-write` 单帧 content 的体积上限默认值（20 MiB，与 `index.ts` 的
 * `maxUploadBytes` 缺省一致）。生产路径由 `attachHostServices({maxUploadBytes})`
 * 注入同一份配置值，这里只是缺省与文档口径。
 */
export const DEFAULT_FILE_WRITE_MAX_BYTES = 20 * 1024 * 1024

/** `trash-list` 单页条数。 */
const DEFAULT_TRASH_LIST_LIMIT = 200
const MAX_TRASH_LIST_LIMIT = 500

const HEX_SHA256 = /^[a-fA-F0-9]{64}$/
/**
 * 标准 base64（带 padding）。空串合法（空文件）；URL-safe 与未补 padding 的写法
 * 一律拒 —— 客户端拿到 `bad-request` 比拿到一个被 Node 宽松解码出来的错字节流好。
 */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

export interface FilesHandlerOptions {
  /** `file-write` content 解码后的字节上限，默认 {@link DEFAULT_FILE_WRITE_MAX_BYTES}。 */
  maxWriteBytes?: number
}

/** FileService 中本处理器用到的方法面（结构类型，便于测试替身）。 */
export interface FilesDomainService {
  list: (root: StoredRoot, relativePath: string, limit?: number, cursor?: string) => Promise<unknown>
  createEntry: (root: StoredRoot, relativePath: string, kind: 'file' | 'directory') => Promise<unknown>
  inspectContent: (root: StoredRoot, relativePath: string) => Promise<{ size: number; etag: string }>
  contentSha256: (root: StoredRoot, relativePath: string) => Promise<{ sha256: string; size: number }>
  writeContent: (
    root: StoredRoot,
    relativePath: string,
    content: Uint8Array,
    conditions: { ifMatch?: string; ifNoneMatch?: string },
  ) => Promise<{ etag: string; size: number }>
  moveEntry: (root: StoredRoot, sourcePath: string, destinationPath: string) => Promise<void>
  trashEntry: (root: StoredRoot, relativePath: string) => Promise<{ id: string; rootId: string; path: string }>
  listTrash: (rootIds?: ReadonlySet<string>) => Array<{
    id: string
    rootId: string
    path: string
    kind: string
    size: number
    createdAt: number
  }>
  restoreTrash: (root: StoredRoot, trashId: string) => Promise<void>
}

/** 文件处理器（file-list / directory-create / file-write / file-rename / file-delete / trash-*）。 */
export class FilesHandler {
  private readonly maxWriteBytes: number

  constructor(
    private readonly database: WorkspaceDatabase,
    private readonly files: FilesDomainService,
    private readonly sendFrame: SendFrame,
    options: FilesHandlerOptions = {},
  ) {
    this.maxWriteBytes = options.maxWriteBytes ?? DEFAULT_FILE_WRITE_MAX_BYTES
  }

  /** 处理文件相关客户端帧。返回 true 表示已处理。 */
  async handle(principal: Principal, frame: ClientFrame): Promise<boolean> {
    switch (frame.type) {
      case 'file-list':
        return await this.handleFileList(principal, frame)
      case 'directory-create':
        return await this.handleDirectoryCreate(principal, frame)
      case 'file-write':
        return await this.handleFileWrite(principal, frame)
      case 'file-rename':
        return await this.handleFileRename(principal, frame)
      case 'file-delete':
        return await this.handleFileDelete(principal, frame)
      case 'trash-list':
        return await this.handleTrashList(principal, frame)
      case 'trash-restore':
        return await this.handleTrashRestore(principal, frame)
      default:
        return false
    }
  }

  private async handleFileList(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('files.read')) {
      this.sendFrame({ kind: 'error', data: { code: 'FORBIDDEN_SCOPE', message: 'file-list needs files.read scope.' } })
      return true
    }

    // 入参：rootId? + path?。以「rootId + 根内相对 path」为主；绝对路径是兼容入口，
    // 仍走授权根 realpath 归一（见 resolveListTarget）。
    const requestedPath = typeof frame.path === 'string' ? frame.path : ''
    const rootIdHint = typeof frame.rootId === 'string' ? frame.rootId : undefined
    const limit = typeof frame.limit === 'number' && Number.isInteger(frame.limit) ? frame.limit : 200
    const cursor = typeof frame.cursor === 'string' ? frame.cursor : undefined
    const requestId = typeof frame.requestId === 'string' ? frame.requestId : undefined

    try {
      const target = await this.resolveListTarget(principal, rootIdHint, requestedPath)
      const page = await this.files.list(target.root, target.relative, limit, cursor)
      this.sendFrame({ kind: 'file-list', data: { ...(requestId === undefined ? {} : { requestId }), rootId: target.root.id, ...(page as object) } })
    } catch (error) {
      this.reportError(error, 'Failed to list directory.')
    }
    return true
  }

  /**
   * 定位 `file-list` 的目标（授权根 + 根内相对路径）。
   *
   * 规则（2026-11-28 修 bug：此前任何非空 path 都按宿主绝对路径解析，导致
   * 「rootId + 子目录相对路径」被误判成绝对路径而在 realpath 时逃出授权根）：
   * - 给了 `rootId`：先在授权根里找它（找不到统一 `ROOT_NOT_FOUND`，不区分
   *   「不存在」与「没授权」）；相对 path 直接作为该根的内路径；绝对 path 仍按
   *   realpath 归一，但归一结果必须落在这个 rootId 上，否则 `PATH_OUTSIDE_ROOTS`。
   * - 没给 `rootId`：相对 path（含空串）落首个授权根；绝对 path 走 realpath
   *   归一（老行为不变）。
   */
  private async resolveListTarget(
    principal: Principal,
    rootIdHint: string | undefined,
    requestedPath: string,
  ): Promise<{ root: StoredRoot; relative: string }> {
    const allRoots = this.database.listRoots()
    const roots = principal.rootIds === 'all' ? allRoots : allRoots.filter(root => principal.rootIds.has(root.id))
    const absolute = isHostAbsolutePath(requestedPath)

    if (rootIdHint !== undefined) {
      const hinted = roots.find(item => item.id === rootIdHint)
      if (hinted === undefined) {
        throw new ApiError(404, 'ROOT_NOT_FOUND', 'The root does not exist or is not authorized.')
      }
      if (requestedPath === '') return { root: hinted, relative: '' }
      if (!absolute) return { root: hinted, relative: requestedPath }
      const match = await matchAuthorizedRootResolved(resolvePath(requestedPath), roots)
      if (match === undefined || match.rootId !== hinted.id) {
        throw new ApiError(403, 'PATH_OUTSIDE_ROOTS', 'The path is outside the authorized roots.')
      }
      return { root: hinted, relative: match.path }
    }

    if (absolute) {
      // 绝对路径兼容：双侧 realpath 归一定位授权根（与 router.ts entries 一致）。
      const match = await matchAuthorizedRootResolved(resolvePath(requestedPath), roots)
      if (match === undefined) {
        throw new ApiError(403, 'PATH_OUTSIDE_ROOTS', 'The path is outside the authorized roots.')
      }
      const matchedRoot = roots.find(item => item.id === match.rootId)
      if (matchedRoot === undefined) {
        throw new ApiError(403, 'PATH_OUTSIDE_ROOTS', 'The path is outside the authorized roots.')
      }
      return { root: matchedRoot, relative: match.path }
    }

    // 相对路径（含空串）：缺省取首个授权根。
    const root = roots[0]
    if (root === undefined) throw new ApiError(404, 'ROOT_NOT_FOUND', 'No authorized root.')
    return { root, relative: requestedPath }
  }

  /** directory-create：{rootId?, path} → 走 FileService.createEntry(root, path, 'directory')。 */
  private async handleDirectoryCreate(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('files.write')) {
      this.sendFrame({ kind: 'error', data: { code: 'FORBIDDEN_SCOPE', message: 'directory-create needs files.write scope.', requestType: 'directory-create' } })
      return true
    }
    const requestId = typeof frame.requestId === 'string' ? frame.requestId : undefined
    const relativeInput = typeof frame.path === 'string' ? frame.path : ''
    const rootIdHint = typeof frame.rootId === 'string' ? frame.rootId : undefined
    try {
      if (relativeInput === '' || relativeInput.includes('..')) {
        throw new ApiError(400, 'PATH_INVALID', 'path must be a nonempty relative path inside a root.')
      }
      const allRoots = this.database.listRoots()
      const roots = principal.rootIds === 'all' ? allRoots : allRoots.filter(root => principal.rootIds.has(root.id))

      // 安全模型：只能在某个授权根内创建目录（不接受宿主绝对路径，避免越权落到根外）。
      // 叶子目标尚不存在，无法对它双侧 realpath，交 FileService.createEntry 内部
      // 用 allowMissingLeaf + 父目录逐段 realpath 复核防逃逸。
      const selected = rootIdHint !== undefined ? roots.find(item => item.id === rootIdHint) : roots[0]
      if (selected === undefined) throw new ApiError(404, 'ROOT_NOT_FOUND', 'No authorized root.')

      const entry = await this.files.createEntry(selected, relativeInput.replace(/^\/+/, ''), 'directory')
      // 响应 kind 与上游 mobile-gateway 对齐（同名回显 directory-create）；路径模型更严格——
      // 不暴露宿主绝对路径，只回授权根 id + 根内相对条目。
      this.sendFrame({
        kind: 'directory-create',
        data: { ...(requestId === undefined ? {} : { requestId }), rootId: selected.id, entry },
      })
    } catch (error) {
      this.reportError(error, 'Failed to create directory.', 'directory-create')
    }
    return true
  }

  // ───────────────────────── file-write / file-rename / file-delete ─────────────────────────

  /**
   * file-write：{rootId?, path, content(base64), expectedSha256?, createParents?}
   * → `file-written {rootId,path,size,sha256}`。
   *
   * 语义与 REST `PUT /roots/{id}/content` 对齐，但把「前提条件」从 ETag 换成内容摘要：
   * 客户端手里通常只有字节（`expectedSha256` 来自它读到的内容），而 ETag 是桥自己
   * 造的时间戳摘要，客户端拿不到也不该自己拼。写入仍走 `FileService.writeContent`：
   * 已存在用 `ifMatch: <当前 ETag>`、缺失用 `ifNoneMatch: '*'` —— 即 REST 的两个条件头
   * 在这里由处理器替客户端填，「先比 SHA 再写」的窗口内文件若被改，得到的是
   * `ETAG_MISMATCH`（412），与 REST 同码同义。
   */
  private async handleFileWrite(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('files.write')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', 'file-write needs files.write scope.')
    }
    const rawContent = typeof frame.content === 'string' ? frame.content : undefined
    if (rawContent === undefined) {
      throw new ApiError(400, 'MISSING_PARAMS', 'file-write needs content (base64).')
    }
    const relativePath = this.requireRelativePath(frame, 'file-write')
    const expectedSha256 = this.optionalSha256(frame.expectedSha256)
    // 先按 base64 长度粗判上限，免得为「明显超限」的帧先分配一块大 Buffer。
    if (rawContent.length > Math.ceil(this.maxWriteBytes / 3) * 4 + 4) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `file-write content exceeds the ${this.maxWriteBytes}-byte limit.`)
    }
    const bytes = this.decodeBase64(rawContent)
    if (bytes.byteLength > this.maxWriteBytes) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `file-write content exceeds the ${this.maxWriteBytes}-byte limit.`)
    }

    const root = this.selectRoot(principal, frame.rootId)
    if (frame.createParents === true) {
      await this.createParentDirectories(root, relativePath)
    }

    const existing = await this.inspectExistingFile(root, relativePath)
    if (expectedSha256 !== undefined) {
      if (existing === undefined) {
        throw new ApiError(412, 'SHA256_MISMATCH', 'expectedSha256 was given but the file does not exist.')
      }
      const current = await this.files.contentSha256(root, relativePath)
      if (current.sha256 !== expectedSha256) {
        throw new ApiError(412, 'SHA256_MISMATCH', 'The file content does not match expectedSha256.', {
          currentSha256: current.sha256,
        })
      }
    }

    const written = await this.files.writeContent(
      root,
      relativePath,
      bytes,
      existing === undefined ? { ifNoneMatch: '*' } : { ifMatch: existing.etag },
    )
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    this.sendFrame({
      kind: 'file-written',
      data: { rootId: root.id, path: relativePath, size: written.size, sha256 },
    })
    return true
  }

  /**
   * file-rename：{rootId?, from, to} → `file-renamed {rootId,from,to}`（FileService.moveEntry）。
   *
   * 兼容两类路径（2026-11-28，客户端展示的是 deliverables 绝对路径）：
   * - 相对路径：按 rootId 或首个授权根解析；
   * - 宿主绝对路径：realpath 归一后必须落在授权根内，`to` 也必须在同一根内。
   */
  private async handleFileRename(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('files.write')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', 'file-rename needs files.write scope.')
    }
    const rawFrom = this.requirePathString(frame, 'file-rename', 'from')
    const rawTo = this.requirePathString(frame, 'file-rename', 'to')
    const rootHint = typeof frame.rootId === 'string' ? frame.rootId : undefined
    const target = await this.resolveListTarget(principal, rootHint, rawFrom)
    let to = rawTo
    if (isHostAbsolutePath(rawTo)) {
      const resolvedTo = await this.resolveListTarget(principal, target.root.id, rawTo)
      if (resolvedTo.root.id !== target.root.id) {
        throw new ApiError(403, 'PATH_OUTSIDE_ROOTS', 'Rename target is outside the source root.')
      }
      to = resolvedTo.relative
    }
    await this.files.moveEntry(target.root, target.relative, to)
    this.sendFrame({ kind: 'file-renamed', data: { rootId: target.root.id, from: target.relative, to } })
    return true
  }

  /** file-delete：{rootId?, path} → `file-deleted {rootId,path,trashId}`（进回收站，可恢复）。 */
  private async handleFileDelete(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('files.delete')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', 'file-delete needs files.delete scope.')
    }
    const rawPath = this.requirePathString(frame, 'file-delete')
    const rootHint = typeof frame.rootId === 'string' ? frame.rootId : undefined
    const target = await this.resolveListTarget(principal, rootHint, rawPath)
    const trashed = await this.files.trashEntry(target.root, target.relative)
    this.sendFrame({
      kind: 'file-deleted',
      data: { rootId: target.root.id, path: trashed.path, trashId: trashed.id },
    })
    return true
  }

  // ───────────────────────── 回收站 ─────────────────────────

  /** trash-list：{limit?} → `trash-list {entries:[{trashId,rootId,path,kind,deletedAt,size}]}`。 */
  private async handleTrashList(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('files.read')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', 'trash-list needs files.read scope.')
    }
    let limit = DEFAULT_TRASH_LIST_LIMIT
    if (frame.limit !== undefined) {
      if (typeof frame.limit !== 'number' || !Number.isInteger(frame.limit) || frame.limit <= 0) {
        throw new ApiError(400, 'BAD_REQUEST', 'limit must be a positive integer.')
      }
      limit = Math.min(frame.limit, MAX_TRASH_LIST_LIMIT)
    }
    const rootIds = principal.rootIds === 'all' ? undefined : new Set(principal.rootIds)
    const entries = this.files
      .listTrash(rootIds)
      .slice(0, limit)
      .map(view => ({
        trashId: view.id,
        rootId: view.rootId,
        path: view.path,
        kind: view.kind,
        deletedAt: view.createdAt,
        size: view.size,
      }))
    this.sendFrame({ kind: 'trash-list', data: { entries } })
    return true
  }

  /**
   * trash-restore：{trashId, overwrite?} → `trash-restored {rootId,path}`。
   *
   * 与 REST `POST /trash/{id}/restore` 同源（`FileService.restoreTrash` 自己会做
   * 「记录存在 / 归属该根 / 未被恢复」三重判据 → 404 `TRASH_NOT_FOUND`）。
   * `overwrite:true` 时若目标位置已被占用（409 `RESTORE_CONFLICT`），先把占位项
   * **移进回收站**（不是删除）再重试恢复 —— 恢复是「把旧版本拿回来」，两者都能救回。
   */
  private async handleTrashRestore(principal: Principal, frame: ClientFrame): Promise<boolean> {
    if (!principal.scopes.has('files.delete')) {
      throw new ApiError(403, 'FORBIDDEN_SCOPE', 'trash-restore needs files.delete scope.')
    }
    const trashId = typeof frame.trashId === 'string' && frame.trashId !== '' ? frame.trashId : undefined
    if (trashId === undefined) {
      throw new ApiError(400, 'MISSING_PARAMS', 'trash-restore needs trashId.')
    }
    const record = this.database.getTrash(trashId)
    if (record === undefined) {
      throw new ApiError(404, 'TRASH_NOT_FOUND', 'The trash item does not exist.')
    }
    if (principal.rootIds !== 'all' && !principal.rootIds.has(record.rootId)) {
      throw new ApiError(403, 'ROOT_FORBIDDEN', 'This device is not authorized for the requested root.')
    }
    const root = this.database.getRoot(record.rootId)
    if (root === undefined) {
      throw new ApiError(404, 'ROOT_NOT_FOUND', 'The root no longer exists.')
    }
    try {
      await this.files.restoreTrash(root, record.id)
    } catch (error) {
      if (frame.overwrite === true && error instanceof ApiError && error.code === 'RESTORE_CONFLICT') {
        await this.files.trashEntry(root, record.relativePath)
        await this.files.restoreTrash(root, record.id)
      } else {
        throw error
      }
    }
    this.sendFrame({ kind: 'trash-restored', data: { rootId: record.rootId, path: record.relativePath } })
    return true
  }

  // ───────────────────────── 辅助 ─────────────────────────

  /**
   * 取授权根：`rootId` 提示缺省取首个授权根；命中不了统一 404 `ROOT_NOT_FOUND`
   * （与 directory-create/file-list 一致，不区分「不存在」与「未授权」）。
   */
  private selectRoot(principal: Principal, hint: unknown): StoredRoot {
    const allRoots = this.database.listRoots()
    const roots = principal.rootIds === 'all' ? allRoots : allRoots.filter(root => principal.rootIds.has(root.id))
    if (typeof hint === 'string' && hint !== '') {
      const selected = roots.find(root => root.id === hint)
      if (selected === undefined) {
        throw new ApiError(404, 'ROOT_NOT_FOUND', 'The root does not exist or is not authorized.')
      }
      return selected
    }
    const first = roots[0]
    if (first === undefined) throw new ApiError(404, 'ROOT_NOT_FOUND', 'No authorized root.')
    return first
  }

  /**
   * 取根内相对路径（`field` 缺省为 `path`）。
   *
   * 与 REST `/roots/{rootId}/entries?path=` 同语义：**只收相对路径**。宿主绝对路径
   * 在这里直接拒（`PATH_INVALID`）—— 允许它就得再引入一套「绝对路径归一」的判据，
   * 同一个能力出现两条解析路径正是逃逸漏洞的温床。
   */
  /** 取非空路径字符串；允许绝对路径，由 resolveListTarget 做授权根归一。 */
  private requirePathString(frame: ClientFrame, type: string, field = 'path'): string {
    const value = frame[field]
    if (typeof value !== 'string' || value.trim() === '') {
      throw new ApiError(400, 'MISSING_PARAMS', `${type} requires a non-empty ${field}.`)
    }
    return value
  }

  private requireRelativePath(frame: ClientFrame, type: string, field = 'path'): string {
    const value = frame[field]
    if (typeof value !== 'string' || value === '') {
      throw new ApiError(400, 'MISSING_PARAMS', `${type} needs ${field}.`)
    }
    if (value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)) {
      throw new ApiError(400, 'PATH_INVALID', `${field} must be relative to a root; pass rootId to pick the root.`)
    }
    if (value.includes('..')) {
      throw new ApiError(400, 'PATH_INVALID', `${field} must not contain '..'.`)
    }
    return value
  }

  private optionalSha256(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'string' || !HEX_SHA256.test(value)) {
      throw new ApiError(400, 'BAD_REQUEST', 'expectedSha256 must be 64 hex characters.')
    }
    return value.toLowerCase()
  }

  private decodeBase64(value: string): Buffer {
    if (!BASE64.test(value)) {
      throw new ApiError(400, 'BAD_REQUEST', 'content must be standard base64.')
    }
    const bytes = Buffer.from(value, 'base64')
    // 正则只筛形状，`AB==` 这种「形状对、padding 位置错」的串 Node 仍会宽松接受；
    // 再编码回比一次才能保证「客户端以为写了 N 字节，桥写进去的也是那 N 字节」。
    if (bytes.toString('base64') !== value) {
      throw new ApiError(400, 'BAD_REQUEST', 'content must be standard base64.')
    }
    return bytes
  }

  /** createParents：逐级 `createEntry(..., 'directory')`，已存在（409）视为成功。 */
  private async createParentDirectories(root: StoredRoot, relativePath: string): Promise<void> {
    const parent = parentWirePath(relativePath)
    if (parent === '') return
    let current = ''
    for (const segment of parent.split('/')) {
      current = current === '' ? segment : `${current}/${segment}`
      try {
        await this.files.createEntry(root, current, 'directory')
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'PATH_ALREADY_EXISTS') throw error
      }
    }
  }

  /** 存在则返回 `{etag}`，缺失（404 PATH_NOT_FOUND）返回 undefined，其余错误原样抛。 */
  private async inspectExistingFile(root: StoredRoot, relativePath: string): Promise<{ etag: string } | undefined> {
    try {
      const descriptor = await this.files.inspectContent(root, relativePath)
      return { etag: descriptor.etag }
    } catch (error) {
      if (error instanceof ApiError && error.code === 'PATH_NOT_FOUND') return undefined
      throw error
    }
  }

  private reportError(error: unknown, fallbackMessage: string, requestType?: string): void {
    const requestTypeField = requestType === undefined ? {} : { requestType }
    if (error instanceof ApiError) {
      this.sendFrame({ kind: 'error', data: { code: error.code, message: error.message, statusCode: error.status, ...requestTypeField } })
    } else {
      this.sendFrame({ kind: 'error', data: { code: 'INTERNAL_ERROR', message: fallbackMessage, ...requestTypeField } })
    }
  }
}

/**
 * 宿主绝对路径判据（`file-list` 的兼容入口）：POSIX `/x`、Windows `C:\x` / `C:/x`、
 * UNC `\\host\share`。相对路径（含空串）一律返回 false，交给「rootId + 相对路径」分支。
 */
function isHostAbsolutePath(value: string): boolean {
  return value.startsWith('/') || value.startsWith('\\\\') || /^[A-Za-z]:[\\/]/.test(value)
}
