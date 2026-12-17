/**
 * `/ws/mobile` 文件写 / 回收站 / 工作区管理 / 子会话历史帧（2026-11-28）。
 *
 * 这批帧把原本 REST-only 的能力补成帧（能力位 file-write-v1 / file-trash-v1 /
 * workspace-manage-v1 / subagent-history-v1）。本文件钉的是**安全面 + 线协议**：
 *
 * - 成功路径：每个帧的应答字段与磁盘副作用（写进去的字节、改名后的文件、
 *   回收站条目、恢复后的位置）。
 * - 缺参：`MISSING_PARAMS`。
 * - 3.0.0 起取消设备权限体系：配对设备 scope 恒为全量、已登记根全部可达，
 *   旧「缺少 files.* / chat.* scope 被 403 拒绝」「未授权 rootId 被 404」
 *   的断言已改为放行；未知 rootId 依然是 404 `ROOT_NOT_FOUND`。
 * - 子会话不属于该 Lead → 404 `SUBAGENT_NOT_FOUND`（这是身份/归属判据，
 *   与设备权限无关，保留）。
 * - 路径逃逸：绝对路径 / `..` → 400 `PATH_INVALID`；根外绝对路径 →
 *   404 `PATH_OUTSIDE_ROOTS`；根内符号链接指向根外 →
 *   403 `LINK_TRAVERSAL_FORBIDDEN`（复用 FileService 的既有判据）。
 * - `expectedSha256` 不匹配 → 412 `SHA256_MISMATCH`（状态类错误，`retryable:false`）。
 * - 幂等/重复：重复删除 → 404 `PATH_NOT_FOUND`；重复恢复 → 404 `TRASH_NOT_FOUND`。
 *
 * 测试走真实 `RemoteApiServer` + 真实 `FileService` + 真配对令牌，只有内核 `api`
 * 是替身（文件/回收站这条路本来就不经过内核）。
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthService } from '../src/host/auth.ts'
import { DshChatAdapter } from '../src/host/chat-adapter.ts'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { WorkspaceEventBus } from '../src/host/event-bus.ts'
import { FileService } from '../src/host/file-service.ts'
import { ApiRouter } from '../src/host/router.ts'
import { RemoteApiServer } from '../src/host/server.ts'
import { DshSettingsAdapter } from '../src/host/settings-adapter.ts'
import { TestCleanup } from './test-cleanup.ts'

const cleanup = new TestCleanup()
const remotes: RemoteApiServer[] = []
let activeProject = process.cwd()

afterEach(async () => {
  for (const remote of remotes.splice(0)) await remote.stop()
  await cleanup.dispose()
})

interface Harness {
  database: WorkspaceDatabase
  root: { id: string; realPath: string }
  url: string
  /** 第二个授权根（越权/隔离用例用）。 */
  otherRoot: { id: string; realPath: string }
  /** 子代理历史替身收到的 `sessions.history` 负载（验 beforeSeq/maxMessages 透传）。 */
  historyCalls: Array<Record<string, unknown>>
}

/** 只实现这几条帧真正会打到内核的方法；其余缺席即是「不该被调用」。 */
function fakeApi(projectPath: string, historyCalls: Array<Record<string, unknown>>) {
  const workspaceItems = [
    { workspaceId: 'ws-1', path: projectPath, title: 'Project', sessionIds: ['sess-1'], createdAt: 1, updatedAt: 1 },
  ]
  return {
    sessions: {
      list: async (request: { rpcId: string }) => ({
        rpcId: request.rpcId,
        result: {
          ok: true,
          value: {
            items: [{ sessionId: 'sess-1', cwd: projectPath, updatedAt: 1, running: false, blank: true }],
          },
        },
      }),
      projections: async (request: { rpcId: string }) => ({
        rpcId: request.rpcId,
        result: {
          ok: true,
          value: {
            kind: 'sequenced',
            asOfSeq: 3,
            values: {
              agentTeam: { members: [{ id: 'lead' }], tasks: [] },
              subagentCatalog: [{ id: 'sub-1', mode: 'continuable' }],
            },
          },
        },
      }),
      history: async (request: { rpcId: string; payload: Record<string, unknown> }) => {
        historyCalls.push(request.payload)
        return {
          rpcId: request.rpcId,
          result: {
            ok: true,
            value: {
              events: [{ seq: 1, role: 'assistant', text: 'hello from subagent' }],
              hasMore: false,
              total: 1,
            },
          },
        }
      },
    },
    workspace: {
      list: async (request: { rpcId: string }) => ({
        rpcId: request.rpcId,
        result: { ok: true, value: { items: workspaceItems, archivedSessionIds: [], pinnedSessionIds: [] } },
      }),
      rename: async (request: { rpcId: string; payload: { workspaceId: string; title: string } }) => ({
        rpcId: request.rpcId,
        result: {
          ok: true,
          value: {
            workspace: { ...workspaceItems[0], title: request.payload.title, updatedAt: 2 },
          },
        },
      }),
      delete: async (request: { rpcId: string }) => ({
        rpcId: request.rpcId,
        result: { ok: true, value: {} },
      }),
    },
    events: {
      mux: async function* empty() {
        await new Promise<void>(() => {})
      },
      host: async function* empty() {
        await new Promise<void>(() => {})
      },
    },
  }
}

async function startHarness(): Promise<Harness> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'daw-wsf-'))
  cleanup.dir(base)
  const project = path.join(base, 'project')
  const other = path.join(base, 'other')
  await mkdir(project)
  await mkdir(other)
  activeProject = await realpath(project)
  const otherProject = await realpath(other)

  const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
  const root = await database.addRoot(project, 'Project')
  const otherRoot = await database.addRoot(otherProject, 'Other')
  const events = new WorkspaceEventBus()
  const auth = new AuthService(database)
  const files = new FileService(database, event => events.emit(event))
  const historyCalls: Array<Record<string, unknown>> = []
  const chat = new DshChatAdapter(fakeApi(activeProject, historyCalls) as never, database)
  const settings = new DshSettingsAdapter({} as never)
  let router!: ApiRouter
  const remote = new RemoteApiServer({
    port: 0,
    database,
    auth,
    chat,
    events,
    handle: (req, res) => router.handle(req, res),
  })
  // 与生产同一条配置口径：REST `PUT .../content` 与 `file-write` 帧共用一个上限。
  router = new ApiRouter({ database, auth, files, chat, settings, remote, maxUploadBytes: 1024 })
  remote.attachMobileHostServices({ settings, files, maxUploadBytes: 1024 })
  await remote.start()
  remotes.push(remote)
  return {
    database,
    root,
    otherRoot,
    url: `ws://127.0.0.1:${remote.status().port}/ws/mobile`,
    historyCalls,
  }
}

type ReceivedFrame = { kind?: string; data?: unknown }

/** 每次连接都带一条独立的配对令牌（授权根与作用域按用例给）。 */
async function connectAs(
  database: WorkspaceDatabase,
  rootIds: string[],
  scopes: string[],
  url: string,
): Promise<{ socket: WebSocket; frames: ReceivedFrame[] }> {
  const pairing = database.createPairing(rootIds, scopes as never)
  const credentials = database.exchangePairing(pairing.code, 'Mobile device')
  const socket = new WebSocket(url, 'dsh-mobile-v1', {
    headers: { Authorization: `Bearer ${credentials.token}` },
  })
  const frames: ReceivedFrame[] = []
  socket.on('message', data => { frames.push(JSON.parse(data.toString()) as ReceivedFrame) })
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  await awaitFrame(frames, -1, frame => frame.kind === 'hello', 'hello')
  return { socket, frames }
}

async function awaitFrame(
  frames: ReceivedFrame[],
  afterIndex: number,
  predicate: (frame: ReceivedFrame) => boolean,
  label: string,
): Promise<ReceivedFrame> {
  let from = afterIndex
  for (let attempt = 0; attempt < 500; attempt += 1) {
    for (let at = from + 1; at < frames.length; at += 1) {
      const frame = frames[at]
      if (frame !== undefined && predicate(frame)) return frame
    }
    from = frames.length - 1
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out waiting for ${label}; frames=${JSON.stringify(frames.slice(-4))}`)
}

/** 发一帧、等指定应答；先等到的若是 error 帧，直接把错误码抛出来。 */
async function request(
  socket: WebSocket,
  frames: ReceivedFrame[],
  payload: Record<string, unknown>,
  expectedKind: string,
): Promise<Record<string, unknown>> {
  const before = frames.length - 1
  socket.send(JSON.stringify(payload))
  const frame = await awaitFrame(
    frames,
    before,
    item => item.kind === expectedKind || item.kind === 'error',
    expectedKind,
  )
  if (frame.kind === 'error') {
    throw new Error(`${String(payload.type)} replied with error ${JSON.stringify(frame.data)}`)
  }
  return frame.data as Record<string, unknown>
}

/** 发一帧并断言它回 error 帧，返回 error 的 data（code/message/statusCode/retryable）。 */
async function expectError(
  socket: WebSocket,
  frames: ReceivedFrame[],
  payload: Record<string, unknown>,
  expectedKind?: string,
): Promise<{ code?: string; message?: string; statusCode?: number; retryable?: boolean; details?: unknown }> {
  const before = frames.length - 1
  socket.send(JSON.stringify(payload))
  const frame = await awaitFrame(
    frames,
    before,
    item => item.kind === 'error' || (expectedKind !== undefined && item.kind === expectedKind),
    `error for ${String(payload.type)}`,
  )
  expect(frame.kind).toBe('error')
  return frame.data as { code?: string; message?: string; statusCode?: number; retryable?: boolean }
}

const sha256Of = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex')
const b64 = (text: string | Buffer): string => Buffer.from(text).toString('base64')
const ALL_SCOPES = ['chat.read', 'chat.write', 'files.read', 'files.write', 'files.delete']

describe('/ws/mobile — file-write', () => {
  it('creates a file and reports size + sha256', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const content = 'hello frame'
    const reply = await request(socket, frames, {
      type: 'file-write',
      rootId: harness.root.id,
      path: 'notes/a.txt',
      content: b64(content),
      createParents: true,
    }, 'file-written')
    expect(reply.rootId).toBe(harness.root.id)
    expect(reply.path).toBe('notes/a.txt')
    expect(reply.size).toBe(Buffer.byteLength(content))
    expect(reply.sha256).toBe(sha256Of(content))
    expect(await readFile(path.join(harness.root.realPath, 'notes/a.txt'), 'utf8')).toBe(content)
    socket.close()
  })

  it('overwrites an existing file (the frame fills the REST If-Match itself)', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'old')
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const reply = await request(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: 'a.txt', content: b64('new'),
    }, 'file-written')
    expect(reply.size).toBe(3)
    expect(await readFile(path.join(harness.root.realPath, 'a.txt'), 'utf8')).toBe('new')
    socket.close()
  })

  it('accepts a matching expectedSha256', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'v1')
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const reply = await request(socket, frames, {
      type: 'file-write',
      rootId: harness.root.id,
      path: 'a.txt',
      content: b64('v2'),
      expectedSha256: sha256Of('v1'),
    }, 'file-written')
    expect(reply.sha256).toBe(sha256Of('v2'))
    socket.close()
  })

  it('rejects a stale expectedSha256 with 412 SHA256_MISMATCH and leaves the file alone', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'v2')
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const error = await expectError(socket, frames, {
      type: 'file-write',
      rootId: harness.root.id,
      path: 'a.txt',
      content: b64('clobber'),
      // 客户端手里还是 v1 的摘要 —— 磁盘已经是 v2。
      expectedSha256: sha256Of('v1'),
    })
    expect(error.code).toBe('SHA256_MISMATCH')
    expect(error.statusCode).toBe(412)
    // 状态类错误：同一个请求原样重发永远是同一个答案。
    expect(error.retryable).toBe(false)
    expect(await readFile(path.join(harness.root.realPath, 'a.txt'), 'utf8')).toBe('v2')
    socket.close()
  })

  it('rejects expectedSha256 for a missing file (no silent create)', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const error = await expectError(socket, frames, {
      type: 'file-write',
      rootId: harness.root.id,
      path: 'missing.txt',
      content: b64('x'),
      expectedSha256: sha256Of('x'),
    })
    expect(error.code).toBe('SHA256_MISMATCH')
    expect(existsSync(path.join(harness.root.realPath, 'missing.txt'))).toBe(false)
    socket.close()
  })

  it('rejects non-base64 content and malformed expectedSha256', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    expect((await expectError(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: 'a.txt', content: 'not base64!!',
    })).code).toBe('BAD_REQUEST')
    // 形状对但 padding 位置错的串也必须拒，不能让 Node 的宽松解码悄悄写出别的字节。
    expect((await expectError(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: 'a.txt', content: 'AB==',
    })).code).toBe('BAD_REQUEST')
    expect((await expectError(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: 'a.txt', content: b64('x'), expectedSha256: 'deadbeef',
    })).code).toBe('BAD_REQUEST')
    socket.close()
  })

  it('enforces the same byte cap as REST content writes', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const tooBig = Buffer.alloc(1025, 0x61)
    const error = await expectError(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: 'big.bin', content: b64(tooBig),
    })
    expect(error.code).toBe('PAYLOAD_TOO_LARGE')
    expect(error.statusCode).toBe(413)
    expect(existsSync(path.join(harness.root.realPath, 'big.bin'))).toBe(false)
    // 上限本身是包含边界：正好 1024 字节要能写进去。
    const ok = await request(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: 'ok.bin', content: b64(Buffer.alloc(1024, 0x62)),
    }, 'file-written')
    expect(ok.size).toBe(1024)
    socket.close()
  })

  it('needs path and content', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    expect((await expectError(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: 'a.txt',
    })).code).toBe('MISSING_PARAMS')
    expect((await expectError(socket, frames, {
      type: 'file-write', rootId: harness.root.id, content: b64('x'),
    })).code).toBe('MISSING_PARAMS')
    socket.close()
  })

  it('allows file-write for any paired device', async () => {
    const harness = await startHarness()
    // 3.0.0 起设备 scope 恒为全量，chat.read + files.read 已足够写文件。
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ['chat.read', 'files.read'], harness.url)
    const reply = await request(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: 'a.txt', content: b64('x'),
    }, 'file-written')
    expect(reply.path).toBe('a.txt')
    expect(await readFile(path.join(harness.root.realPath, 'a.txt'), 'utf8')).toBe('x')
    socket.close()
  })

  it('rejects absolute paths and ".." but allows writing to any registered root', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    // 路径逃逸断言保留：绝对路径与 .. 仍必须被拒。
    expect((await expectError(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: '/etc/passwd', content: b64('x'),
    })).code).toBe('PATH_INVALID')
    expect((await expectError(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: '../escape.txt', content: b64('x'),
    })).code).toBe('PATH_INVALID')
    // 取消授权目录后，另一已登记的根对所有设备都可达。
    const reply = await request(socket, frames, {
      type: 'file-write', rootId: harness.otherRoot.id, path: 'a.txt', content: b64('x'),
    }, 'file-written')
    expect(reply.path).toBe('a.txt')
    expect(existsSync(path.join(harness.otherRoot.realPath, 'a.txt'))).toBe(true)
    socket.close()
  })

  it('refuses to follow a symlink that leaves the root', async () => {
    const harness = await startHarness()
    const outside = await mkdtemp(path.join(os.tmpdir(), 'daw-wsf-out-'))
    cleanup.dir(outside)
    await symlink(outside, path.join(harness.root.realPath, 'link'))
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const error = await expectError(socket, frames, {
      type: 'file-write', rootId: harness.root.id, path: 'link/x.txt', content: b64('x'),
    })
    expect(error.code).toBe('LINK_TRAVERSAL_FORBIDDEN')
    expect(existsSync(path.join(outside, 'x.txt'))).toBe(false)
    socket.close()
  })
})

describe('/ws/mobile — file-rename / file-delete / trash', () => {
  it('renames within a root', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'body')
    await mkdir(path.join(harness.root.realPath, 'dir'))
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const reply = await request(socket, frames, {
      type: 'file-rename', rootId: harness.root.id, from: 'a.txt', to: 'dir/b.txt',
    }, 'file-renamed')
    expect(reply.from).toBe('a.txt')
    expect(reply.to).toBe('dir/b.txt')
    socket.close()
  })

  it('accepts absolute source and target paths inside the authorized root', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'body')
    await mkdir(path.join(harness.root.realPath, 'dir'))
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const reply = await request(socket, frames, {
      type: 'file-rename',
      rootId: harness.root.id,
      from: path.join(harness.root.realPath, 'a.txt'),
      to: path.join(harness.root.realPath, 'dir', 'b.txt'),
    }, 'file-renamed')
    expect(reply.from).toBe('a.txt')
    expect(reply.to).toBe('dir/b.txt')
    socket.close()
  })

  it('deletes by absolute path inside the authorized root', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'body')
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const reply = await request(socket, frames, {
      type: 'file-delete',
      rootId: harness.root.id,
      path: path.join(harness.root.realPath, 'a.txt'),
    }, 'file-deleted')
    expect(reply.path).toBe('a.txt')
    socket.close()
  })

  it('reports a rename conflict and a missing source with the REST codes', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'a')
    await writeFile(path.join(harness.root.realPath, 'b.txt'), 'b')
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    expect((await expectError(socket, frames, {
      type: 'file-rename', rootId: harness.root.id, from: 'a.txt', to: 'b.txt',
    })).code).toBe('PATH_ALREADY_EXISTS')
    expect((await expectError(socket, frames, {
      type: 'file-rename', rootId: harness.root.id, from: 'nope.txt', to: 'c.txt',
    })).code).toBe('PATH_NOT_FOUND')
    expect((await expectError(socket, frames, {
      type: 'file-rename', rootId: harness.root.id, from: 'a.txt',
    })).code).toBe('MISSING_PARAMS')
    socket.close()
  })

  it('moves a file to trash, lists it, and restores it', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'keep me')
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)

    const deleted = await request(socket, frames, {
      type: 'file-delete', rootId: harness.root.id, path: 'a.txt',
    }, 'file-deleted')
    expect(deleted.path).toBe('a.txt')
    expect(typeof deleted.trashId).toBe('string')
    expect(existsSync(path.join(harness.root.realPath, 'a.txt'))).toBe(false)

    const listed = await request(socket, frames, { type: 'trash-list' }, 'trash-list')
    const entries = listed.entries as Array<{ trashId: string; path: string; deletedAt: number; size: number }>
    expect(entries.map(entry => entry.path)).toEqual(['a.txt'])
    expect(entries[0]?.trashId).toBe(deleted.trashId)
    expect(entries[0]?.size).toBe(Buffer.byteLength('keep me'))
    expect(typeof entries[0]?.deletedAt).toBe('number')

    const restored = await request(socket, frames, {
      type: 'trash-restore', trashId: deleted.trashId,
    }, 'trash-restored')
    expect(restored.path).toBe('a.txt')
    expect(await readFile(path.join(harness.root.realPath, 'a.txt'), 'utf8')).toBe('keep me')
    // 恢复后不再出现在回收站列表里。
    const after = await request(socket, frames, { type: 'trash-list' }, 'trash-list')
    expect(after.entries).toEqual([])
    socket.close()
  })

  it('treats a repeated delete as PATH_NOT_FOUND and a repeated restore as TRASH_NOT_FOUND', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'x')
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const deleted = await request(socket, frames, { type: 'file-delete', rootId: harness.root.id, path: 'a.txt' }, 'file-deleted')
    expect((await expectError(socket, frames, {
      type: 'file-delete', rootId: harness.root.id, path: 'a.txt',
    })).code).toBe('PATH_NOT_FOUND')
    await request(socket, frames, { type: 'trash-restore', trashId: deleted.trashId }, 'trash-restored')
    // 同一条记录第二次恢复：与 REST 同码（记录已不在「未恢复」集合里）。
    expect((await expectError(socket, frames, {
      type: 'trash-restore', trashId: deleted.trashId,
    })).code).toBe('TRASH_NOT_FOUND')
    socket.close()
  })

  it('allows delete/restore for any paired device and shares trash across registered roots', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'x')
    await writeFile(path.join(harness.root.realPath, 'b.txt'), 'y')
    const writer = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const deleted = await request(writer.socket, writer.frames, {
      type: 'file-delete', rootId: harness.root.id, path: 'a.txt',
    }, 'file-deleted')

    // 3.0.0 起设备 scope 恒为全量，files.read 的设备也能删/恢复。
    const reader = await connectAs(harness.database, [harness.root.id], ['chat.read', 'files.read'], harness.url)
    const deletedByReader = await request(reader.socket, reader.frames, {
      type: 'file-delete', rootId: harness.root.id, path: 'b.txt',
    }, 'file-deleted')
    const restored = await request(reader.socket, reader.frames, {
      type: 'trash-restore', trashId: deletedByReader.trashId,
    }, 'trash-restored')
    expect(restored.path).toBe('b.txt')

    // 取消授权目录后，所有设备都能看到/恢复全部已登记根的回收站条目。
    const stranger = await connectAs(harness.database, [harness.otherRoot.id], ALL_SCOPES, harness.url)
    const listed = await request(stranger.socket, stranger.frames, { type: 'trash-list' }, 'trash-list')
    expect((listed.entries as Array<{ trashId: string }>).map(entry => entry.trashId)).toContain(deleted.trashId)
    const restoredByStranger = await request(stranger.socket, stranger.frames, {
      type: 'trash-restore', trashId: deleted.trashId,
    }, 'trash-restored')
    expect(restoredByStranger.path).toBe('a.txt')

    writer.socket.close()
    reader.socket.close()
    stranger.socket.close()
  })

  it('overwrite:true moves the occupying file to trash instead of failing', async () => {
    const harness = await startHarness()
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'old')
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const deleted = await request(socket, frames, { type: 'file-delete', rootId: harness.root.id, path: 'a.txt' }, 'file-deleted')
    await writeFile(path.join(harness.root.realPath, 'a.txt'), 'newer')
    expect((await expectError(socket, frames, {
      type: 'trash-restore', trashId: deleted.trashId,
    })).code).toBe('RESTORE_CONFLICT')
    const restored = await request(socket, frames, {
      type: 'trash-restore', trashId: deleted.trashId, overwrite: true,
    }, 'trash-restored')
    expect(restored.path).toBe('a.txt')
    expect(await readFile(path.join(harness.root.realPath, 'a.txt'), 'utf8')).toBe('old')
    // 占位的那一份没丢：它被移进了回收站。
    const listed = await request(socket, frames, { type: 'trash-list' }, 'trash-list')
    expect((listed.entries as Array<{ path: string }>).map(entry => entry.path)).toEqual(['a.txt'])
    socket.close()
  })

  it('validates trash-list limit', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    expect((await expectError(socket, frames, { type: 'trash-list', limit: -1 })).code).toBe('BAD_REQUEST')
    expect((await expectError(socket, frames, { type: 'trash-list', limit: 1.5 })).code).toBe('BAD_REQUEST')
    socket.close()
  })
})

describe('/ws/mobile — workspace-update / workspace-delete', () => {
  it('renames a workspace over WS', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const reply = await request(socket, frames, {
      type: 'workspace-update', workspaceId: 'ws-1', name: 'Renamed',
    }, 'workspace-updated')
    const workspace = reply.workspace as { id?: string; title?: string; path?: string }
    expect(workspace.id).toBe('ws-1')
    expect(workspace.title).toBe('Renamed')
    expect(workspace.path).toBe('')
    socket.close()
  })

  it('deletes a workspace over WS', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const reply = await request(socket, frames, { type: 'workspace-delete', workspaceId: 'ws-1' }, 'workspace-deleted')
    expect(reply.workspaceId).toBe('ws-1')
    socket.close()
  })

  it('reports missing params and unknown workspace, but allows mutations for any paired device', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    expect((await expectError(socket, frames, { type: 'workspace-update', workspaceId: 'ws-1' })).code).toBe('MISSING_PARAMS')
    expect((await expectError(socket, frames, { type: 'workspace-delete' })).code).toBe('MISSING_PARAMS')
    expect((await expectError(socket, frames, {
      type: 'workspace-update', workspaceId: 'ws-404', name: 'x',
    })).code).toBe('WORKSPACE_NOT_FOUND')
    expect((await expectError(socket, frames, { type: 'workspace-delete', workspaceId: 'ws-404' })).code).toBe('WORKSPACE_NOT_FOUND')

    // 3.0.0 起设备 scope 恒为全量，chat.read + files.read 也能改/删工作区。
    const readOnly = await connectAs(harness.database, [harness.root.id], ['chat.read', 'files.read'], harness.url)
    const updated = await request(readOnly.socket, readOnly.frames, {
      type: 'workspace-update', workspaceId: 'ws-1', name: 'x',
    }, 'workspace-updated')
    expect((updated.workspace as { title?: string }).title).toBe('x')
    const deleted = await request(readOnly.socket, readOnly.frames, {
      type: 'workspace-delete', workspaceId: 'ws-1',
    }, 'workspace-deleted')
    expect(deleted.workspaceId).toBe('ws-1')
    socket.close()
    readOnly.socket.close()
  })
})

describe('/ws/mobile — subagent-history', () => {
  it('pages a subagent history through the same adapter as REST', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const reply = await request(socket, frames, {
      type: 'subagent-history',
      leadSessionId: 'sess-1',
      subagentId: 'sub-1',
      beforeSeq: 9,
      maxMessages: 5,
    }, 'subagent-history')
    expect(reply.leadSessionId).toBe('sess-1')
    expect(reply.subagentId).toBe('sub-1')
    expect(reply.hasMore).toBe(false)
    expect((reply.events as unknown[]).length).toBe(1)
    // 页码透传：适配层把 beforeSeq / maxMessages 原样交给内核，并带上 parent 地址。
    expect(harness.historyCalls).toEqual([
      {
        sessionId: 'sub-1',
        parentSessionId: 'sess-1',
        subagentMode: 'continuable',
        beforeSeq: 9,
        maxMessages: 5,
      },
    ])
    socket.close()
  })

  it('refuses missing params, bad paging values and a foreign subagent', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    expect((await expectError(socket, frames, { type: 'subagent-history', leadSessionId: 'sess-1' })).code).toBe('MISSING_PARAMS')
    expect((await expectError(socket, frames, { type: 'subagent-history', subagentId: 'sub-1' })).code).toBe('MISSING_PARAMS')
    expect((await expectError(socket, frames, {
      type: 'subagent-history', leadSessionId: 'sess-1', subagentId: 'sub-1', beforeSeq: -1,
    })).code).toBe('NUMBER_INVALID')
    // 这个 sessionId 不在 Lead 的团队投影里 —— 不能拿它当「猜一个 id 读别人历史」的探针。
    expect((await expectError(socket, frames, {
      type: 'subagent-history', leadSessionId: 'sess-1', subagentId: 'someone-else',
    })).code).toBe('SUBAGENT_NOT_FOUND')
    // Lead 自己不可见（设备只授权了 otherRoot 之外的口径）→ requireSession 先 404。
    expect((await expectError(socket, frames, {
      type: 'subagent-history', leadSessionId: 'sess-404', subagentId: 'sub-1',
    })).code).toBe('SESSION_NOT_FOUND')
    socket.close()
  })

  it('allows subagent-history for any paired device', async () => {
    const harness = await startHarness()
    // 3.0.0 起设备 scope 恒为全量，只有 files.read 的设备也能读子代理历史。
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ['files.read'], harness.url)
    const reply = await request(socket, frames, {
      type: 'subagent-history', leadSessionId: 'sess-1', subagentId: 'sub-1',
    }, 'subagent-history')
    expect(reply.leadSessionId).toBe('sess-1')
    expect(reply.subagentId).toBe('sub-1')
    socket.close()
  })
})

describe('/ws/mobile — hello.frames', () => {
  it('advertises the handled client frames, sorted and deduped', async () => {
    const harness = await startHarness()
    const { frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const hello = await awaitFrame(frames, -1, frame => frame.kind === 'hello', 'hello')
    const advertised = (hello.data as { frames?: unknown }).frames
    expect(Array.isArray(advertised)).toBe(true)
    const list = advertised as string[]

    // 去重 + 字典序（客户端可以二分，也可以直接当稳定顺序比对）。
    expect(list.length).toBeGreaterThan(60)
    expect(new Set(list).size).toBe(list.length)
    expect(list).toEqual([...list].sort())
    // 2026-11-28 这批新帧必须在；dsh-mobile-v1 连接不含 dshrb 专属的 kernel-call 两帧。
    expect(list).toContain('file-write')
    expect(list).toContain('trash-restore')
    expect(list).toContain('workspace-update')
    expect(list).toContain('subagent-history')
    expect(list).not.toContain('kernel-call')
    expect(list).not.toContain('kernel-call-cancel')
  })
})

describe('/ws/mobile — file-list 路径语义（rootId + 相对路径为主，绝对路径兼容）', () => {
  async function seedSubdirectory(harness: Harness): Promise<void> {
    const docs = path.join(harness.root.realPath, 'docs')
    await mkdir(docs, { recursive: true })
    await writeFile(path.join(docs, 'note.txt'), 'hello')
    await writeFile(path.join(harness.root.realPath, 'top.txt'), 'top')
  }

  it('lists a subdirectory given rootId + relative path', async () => {
    const harness = await startHarness()
    await seedSubdirectory(harness)
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const data = await request(socket, frames, { type: 'file-list', rootId: harness.root.id, path: 'docs' }, 'file-list')
    expect(data.rootId).toBe(harness.root.id)
    expect(data.path).toBe('docs')
    expect((data.entries as Array<{ name: string }>).map(entry => entry.name)).toEqual(['note.txt'])
    socket.close()
  })

  it('lists under the first authorized root for a relative path without rootId', async () => {
    const harness = await startHarness()
    await seedSubdirectory(harness)
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    // 老客户端可能不带 rootId 直接给子目录名：落首个授权根，而不是当宿主绝对路径。
    const data = await request(socket, frames, { type: 'file-list', path: 'docs' }, 'file-list')
    expect(data.rootId).toBe(harness.root.id)
    expect(data.path).toBe('docs')
    expect((data.entries as Array<{ name: string }>).map(entry => entry.name)).toEqual(['note.txt'])
    socket.close()
  })

  it('rejects a relative .. escape with PATH_INVALID', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const error = await expectError(socket, frames, { type: 'file-list', rootId: harness.root.id, path: '../escape' })
    expect(error.code).toBe('PATH_INVALID')
    socket.close()
  })

  it('rejects an unknown rootId with ROOT_NOT_FOUND but allows every registered root', async () => {
    const harness = await startHarness()
    await mkdir(path.join(harness.otherRoot.realPath, 'docs'), { recursive: true })
    await writeFile(path.join(harness.otherRoot.realPath, 'docs/note.txt'), 'other')
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    expect((await expectError(socket, frames, {
      type: 'file-list', rootId: 'no-such-root', path: 'docs',
    })).code).toBe('ROOT_NOT_FOUND')

    // 取消授权目录后，另一已登记的根对所有设备都可达。
    const data = await request(socket, frames, { type: 'file-list', rootId: harness.otherRoot.id, path: 'docs' }, 'file-list')
    expect(data.rootId).toBe(harness.otherRoot.id)
    expect((data.entries as Array<{ name: string }>).map(entry => entry.name)).toEqual(['note.txt'])
    socket.close()
  })

  it('still accepts an absolute path inside the authorized root (compat)', async () => {
    const harness = await startHarness()
    await seedSubdirectory(harness)
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    const data = await request(
      socket,
      frames,
      { type: 'file-list', path: path.join(harness.root.realPath, 'docs') },
      'file-list',
    )
    expect(data.rootId).toBe(harness.root.id)
    expect(data.path).toBe('docs')
    expect((data.entries as Array<{ name: string }>).map(entry => entry.name)).toEqual(['note.txt'])
    socket.close()
  })

  it('rejects an absolute path outside every registered root with PATH_OUTSIDE_ROOTS', async () => {
    const harness = await startHarness()
    const { socket, frames } = await connectAs(harness.database, [harness.root.id], ALL_SCOPES, harness.url)
    // 必须是真正在所有已登记根之外的路径；otherRoot 在新模型下也是已登记根，
    // 拿它的子目录当「根外」会命中 PATH_NOT_FOUND 而不是 PATH_OUTSIDE_ROOTS。
    const outside = path.join(path.dirname(harness.root.realPath), 'outside')
    const error = await expectError(socket, frames, {
      type: 'file-list',
      path: outside,
    })
    expect(error.code).toBe('PATH_OUTSIDE_ROOTS')
    socket.close()
  })
})
