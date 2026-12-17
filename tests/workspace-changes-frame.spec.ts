import { mkdtemp, mkdir, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthService } from '../src/host/auth.ts'
import { DshChatAdapter } from '../src/host/chat-adapter.ts'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { WorkspaceEventBus } from '../src/host/event-bus.ts'
import { RemoteApiServer } from '../src/host/server.ts'
import type {
  WorkspaceChangesService,
  WorkspaceChangesSummary,
  WorkspaceFileDiff,
} from '../src/host/ws-workspace-changes.ts'
import { TestCleanup } from './test-cleanup.ts'

const cleanup = new TestCleanup()
const remotes: RemoteApiServer[] = []
let activeProject = process.cwd()

afterEach(async () => {
  for (const remote of remotes.splice(0)) await remote.stop()
  await cleanup.dispose()
})

function summary(overrides: Partial<WorkspaceChangesSummary> = {}): WorkspaceChangesSummary {
  return {
    turn: 3,
    cwd: activeProject,
    total: 2,
    added: 5,
    deleted: 1,
    files: [
      { path: 'src/a.ts', display: 'src/a.ts', added: 4, deleted: 0 },
      { path: 'logo.png', display: 'logo.png', added: 0, deleted: 0, binary: true },
    ],
    ...overrides,
  }
}

function textDiff(): WorkspaceFileDiff {
  return {
    kind: 'text',
    path: 'src/a.ts',
    display: 'src/a.ts',
    before: 'a\nb\n',
    after: 'a\nc\n',
    coarse: false,
    hunks: [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ['-b', '+c'] }],
  }
}

interface FakeChanges extends WorkspaceChangesService {
  summaryCalls: Array<{ sessionId: string; seq: number }>
  diffCalls: Array<{ sessionId: string; seq: number; index: number }>
}

function fakeChanges(options: { summary?: WorkspaceChangesSummary | undefined; diff?: WorkspaceFileDiff | undefined } = {}): FakeChanges {
  const summaryCalls: FakeChanges['summaryCalls'] = []
  const diffCalls: FakeChanges['diffCalls'] = []
  return {
    summaryCalls,
    diffCalls,
    summary(sessionId, seq) {
      summaryCalls.push({ sessionId, seq })
      return 'summary' in options ? options.summary : summary()
    },
    async diff(sessionId, seq, index) {
      diffCalls.push({ sessionId, seq, index })
      return 'diff' in options ? options.diff : textDiff()
    },
  }
}

function fakeApi(): unknown {
  return {
    sessions: {
      list: async (request: { rpcId: string }) => ({
        rpcId: request.rpcId,
        result: { ok: true, value: { items: [{ sessionId: 'sess-1', cwd: activeProject }] } },
      }),
    },
  }
}

async function startHarness(changes: WorkspaceChangesService | undefined) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'daw-wschanges-'))
  cleanup.dir(base)
  const project = path.join(base, 'project')
  await mkdir(project)
  activeProject = await realpath(project)
  const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
  const root = await database.addRoot(project, 'Project')
  const events = new WorkspaceEventBus()
  const auth = new AuthService(database)
  const chat = new DshChatAdapter(fakeApi() as never, database)
  const remote = new RemoteApiServer({
    port: 0,
    database,
    auth,
    chat,
    events,
    handle: async (_req, res) => {
      res.statusCode = 404
      res.end()
    },
    capabilities: {},
  })
  remote.attachMobileHostServices({
    settings: {} as never,
    files: {} as never,
    ...(changes === undefined ? {} : { workspaceChanges: changes }),
  })
  await remote.start()
  remotes.push(remote)
  return {
    database,
    root,
    url: `ws://127.0.0.1:${remote.status().port}/ws/mobile`,
  }
}

interface ReceivedFrame {
  kind?: string
  data?: Record<string, unknown>
}

async function connect(
  harness: Awaited<ReturnType<typeof startHarness>>,
  scopes: string[] = ['chat.read', 'chat.write'],
): Promise<{ socket: WebSocket; frames: ReceivedFrame[] }> {
  const pairing = harness.database.createPairing([harness.root.id], scopes as never)
  const credentials = harness.database.exchangePairing(pairing.code, 'Mobile device')
  const socket = new WebSocket(harness.url, 'dsh-mobile-v1', {
    headers: { Authorization: `Bearer ${credentials.token}` },
  })
  const frames: ReceivedFrame[] = []
  socket.on('message', data => {
    frames.push(JSON.parse(data.toString()) as ReceivedFrame)
  })
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  await waitFor(frames, frame => frame.kind === 'hello', 'hello')
  return { socket, frames }
}

function send(socket: WebSocket, frame: Record<string, unknown>): void {
  socket.send(JSON.stringify(frame))
}

async function waitFor(
  frames: ReceivedFrame[],
  predicate: (frame: ReceivedFrame) => boolean,
  label: string,
  timeoutMs = 3_000,
): Promise<ReceivedFrame> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = frames.find(predicate)
    if (found !== undefined) return found
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out waiting for ${label}; frames=${JSON.stringify(frames)}`)
}

describe('workspace-changes WS frames', () => {
  it('returns the change summary for workspace-changes-summary', async () => {
    const harness = await startHarness(fakeChanges())
    const { socket, frames } = await connect(harness)

    send(socket, { type: 'workspace-changes-summary', requestId: 'req-1', sessionId: 'sess-1', seq: 7 })
    const frame = await waitFor(frames, item => item.kind === 'workspace-changes-summary', 'workspace-changes-summary')

    expect(frame.data).toMatchObject({
      requestId: 'req-1',
      sessionId: 'sess-1',
      seq: 7,
      summary: {
        turn: 3,
        total: 2,
        added: 5,
        deleted: 1,
        files: [
          { path: 'src/a.ts', display: 'src/a.ts', added: 4, deleted: 0 },
          { path: 'logo.png', display: 'logo.png', added: 0, deleted: 0, binary: true },
        ],
      },
    })
    // 协议明示不返回 cwd 与快照 ID。
    expect((frame.data?.summary as Record<string, unknown>).cwd).toBeUndefined()
    expect((frame.data?.summary as Record<string, unknown>).snapshot).toBeUndefined()
  })

  it('returns the file diff for workspace-changes-diff', async () => {
    const changes = fakeChanges()
    const harness = await startHarness(changes)
    const { socket, frames } = await connect(harness)

    send(socket, { type: 'workspace-changes-diff', requestId: 'req-2', sessionId: 'sess-1', seq: 7, index: 0 })
    const frame = await waitFor(frames, item => item.kind === 'workspace-changes-diff', 'workspace-changes-diff')

    expect(frame.data).toMatchObject({
      requestId: 'req-2',
      sessionId: 'sess-1',
      seq: 7,
      index: 0,
      diff: { kind: 'text', path: 'src/a.ts', hunks: [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ['-b', '+c'] }] },
    })
    expect(changes.diffCalls).toEqual([{ sessionId: 'sess-1', seq: 7, index: 0 }])
  })

  it('answers workspace-changes-unavailable when the kernel service is absent', async () => {
    const harness = await startHarness(undefined)
    const { socket, frames } = await connect(harness)

    send(socket, { type: 'workspace-changes-summary', requestId: 'req-3', sessionId: 'sess-1', seq: 0 })
    const frame = await waitFor(frames, item => item.kind === 'error', 'error')

    expect(frame.data).toMatchObject({ code: 'workspace-changes-unavailable', requestId: 'req-3' })
  })

  it('answers workspace-changes-missing when the summary does not exist', async () => {
    const harness = await startHarness(fakeChanges({ summary: undefined }))
    const { socket, frames } = await connect(harness)

    send(socket, { type: 'workspace-changes-summary', requestId: 'req-4', sessionId: 'sess-1', seq: 0 })
    const frame = await waitFor(frames, item => item.kind === 'error', 'error')

    expect(frame.data).toMatchObject({ code: 'workspace-changes-missing' })
  })

  it('rejects a malformed request with bad-request', async () => {
    const harness = await startHarness(fakeChanges())
    const { socket, frames } = await connect(harness)

    send(socket, { type: 'workspace-changes-summary', requestId: '', sessionId: 'sess-1', seq: 0 })
    const frame = await waitFor(frames, item => item.kind === 'error', 'error')

    expect(frame.data).toMatchObject({ code: 'bad-request' })
  })

  it('allows a paired device regardless of its former scopes', async () => {
    const harness = await startHarness(fakeChanges())
    const { socket, frames } = await connect(harness, ['chat.write'])

    // 3.0.0 起设备 scope 恒为全量，不再按 chat.read 拒绝。
    send(socket, { type: 'workspace-changes-summary', requestId: 'req-5', sessionId: 'sess-1', seq: 0 })
    const frame = await waitFor(frames, item => item.kind === 'workspace-changes-summary', 'workspace-changes-summary')

    expect(frame.data).toMatchObject({ requestId: 'req-5', sessionId: 'sess-1' })
  })

  it('hides a session the device cannot see', async () => {
    const harness = await startHarness(fakeChanges())
    const { socket, frames } = await connect(harness)

    send(socket, { type: 'workspace-changes-summary', requestId: 'req-6', sessionId: 'other-session', seq: 0 })
    const frame = await waitFor(frames, item => item.kind === 'error', 'error')

    expect(frame.data).toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })

  it('never leaks an absolute host path in the summary', async () => {
    const harness = await startHarness(fakeChanges())
    const { socket, frames } = await connect(harness)

    send(socket, { type: 'workspace-changes-summary', requestId: 'req-7', sessionId: 'sess-1', seq: 0 })
    const frame = await waitFor(frames, item => item.kind === 'workspace-changes-summary', 'workspace-changes-summary')

    expect(JSON.stringify(frame.data)).not.toContain(activeProject)
  })
})
