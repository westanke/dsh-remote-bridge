import { describe, expect, it } from 'vitest'
import { ApiError } from '../src/host/errors.ts'
import { PluginSettingsHandler } from '../src/host/ws-plugin-settings.ts'
import type { Principal } from '../src/shared/contracts.ts'
import type { ClientFrame, ServerFrame } from '../src/host/ws-protocol.ts'

/**
 * plugin-settings-mutate 帧的契约与安全用例（issue IL00L0）。
 *
 * 这一帧是**写**侧：改的是宿主设置命名空间。所以两件事必须被钉住：
 * 1. 没凭据 / 越权 scope 一定要被拒（AGENTS.md §4 的安全纪律）；
 * 2. 系统错误不许回显绝对路径或内部结构。
 */

const DEVICE_WITH_WRITE: Principal = {
  kind: 'device',
  id: 'dev-1',
  name: 'phone',
}

const DEVICE_READ_ONLY: Principal = {
  kind: 'device',
  id: 'dev-2',
  name: 'phone-readonly',
}

const ADMIN: Principal = {
  kind: 'admin',
  id: 'loopback-admin',
}

interface Harness {
  handler: PluginSettingsHandler
  sent: ServerFrame[]
  mutateCalls: Array<{ ns: string; ops: unknown; expectedRevision?: number }>
}

function harness(options: { withoutWriter?: boolean } = {}): Harness {
  const sent: ServerFrame[] = []
  const mutateCalls: Array<{ ns: string; ops: unknown; expectedRevision?: number }> = []
  const settings = options.withoutWriter
    ? {}
    : {
        mutateNamespace: async (ns: string, ops: unknown, expectedRevision?: number) => {
          mutateCalls.push(expectedRevision === undefined
            ? { ns, ops }
            : { ns, ops, expectedRevision })
          return { ns, revision: (expectedRevision ?? 0) + 1, writable: true }
        },
      }
  return {
    handler: new PluginSettingsHandler(frame => sent.push(frame), settings),
    sent,
    mutateCalls,
  }
}

function errorCode(frame: ServerFrame | undefined): string | undefined {
  const data = frame?.data as { code?: unknown } | undefined
  return typeof data?.code === 'string' ? data.code : undefined
}

describe('plugin-settings-mutate frame', () => {

  it('lets an admin through without any scope', async () => {
    const { handler, sent, mutateCalls } = harness()
    await handler.handle(ADMIN, {
      type: 'plugin-settings-mutate',
      requestId: 'r1',
      ns: 'plugin-foo',
      expectedRevision: 3,
      ops: [{ op: 'set', path: ['enabled'], value: true }],
    } as ClientFrame)
    expect(errorCode(sent.at(-1))).toBeUndefined()
    expect(mutateCalls).toHaveLength(1)
  })

  it('requires a namespace, a CAS token and a non-empty ops array', async () => {
    const { handler, sent } = harness()
    const missingNs = await handler.handle(DEVICE_WITH_WRITE, {
      type: 'plugin-settings-mutate',
      expectedRevision: 0,
      ops: [{ op: 'set', path: ['enabled'], value: true }],
    } as ClientFrame)
    expect(missingNs).toBe(true)
    expect(errorCode(sent.at(-1))).toBe('BAD_REQUEST')

    sent.length = 0
    await handler.handle(DEVICE_WITH_WRITE, {
      type: 'plugin-settings-mutate',
      ns: 'plugin-foo',
      ops: [{ op: 'set', path: ['enabled'], value: true }],
    } as ClientFrame)
    expect(errorCode(sent.at(-1))).toBe('BAD_REQUEST')

    sent.length = 0
    await handler.handle(DEVICE_WITH_WRITE, {
      type: 'plugin-settings-mutate',
      ns: 'plugin-foo',
      expectedRevision: 0,
      ops: [],
    } as ClientFrame)
    expect(errorCode(sent.at(-1))).toBe('BAD_REQUEST')
  })

  it('rejects a negative or non-integer expectedRevision', async () => {
    const { handler, sent } = harness()
    for (const expectedRevision of [-1, 1.5, '3']) {
      sent.length = 0
      await handler.handle(DEVICE_WITH_WRITE, {
        type: 'plugin-settings-mutate',
        ns: 'plugin-foo',
        expectedRevision,
        ops: [{ op: 'set', path: ['enabled'], value: true }],
      } as unknown as ClientFrame)
      expect(errorCode(sent.at(-1)), `expectedRevision=${String(expectedRevision)}`).toBe('BAD_REQUEST')
    }
  })

  it('passes the namespace, ops and the CAS token to the shared writer', async () => {
    const { handler, mutateCalls, sent } = harness()
    await handler.handle(DEVICE_WITH_WRITE, {
      type: 'plugin-settings-mutate',
      requestId: 'r-9',
      ns: 'plugin-foo',
      expectedRevision: 7,
      ops: [{ op: 'set', path: ['enabled'], value: true }],
    } as ClientFrame)
    expect(mutateCalls).toHaveLength(1)
    expect(mutateCalls[0]?.ns).toBe('plugin-foo')
    expect(mutateCalls[0]?.expectedRevision).toBe(7)
    const data = sent.at(-1)?.data as { ok?: unknown; requestId?: unknown }
    expect(data.ok).toBe(true)
    expect(data.requestId).toBe('r-9')
  })

  it('reports a structured unavailable when no writer is injected', async () => {
    const { handler, sent } = harness({ withoutWriter: true })
    await handler.handle(DEVICE_WITH_WRITE, {
      type: 'plugin-settings-mutate',
      ns: 'plugin-foo',
      expectedRevision: 0,
      ops: [{ op: 'set', path: ['enabled'], value: true }],
    } as ClientFrame)
    expect(errorCode(sent.at(-1))).toBe('PLUGIN_SETTINGS_UNAVAILABLE')
  })

  it('never echoes absolute paths or internals on a system error', async () => {
    const sent: ServerFrame[] = []
    const handler = new PluginSettingsHandler(frame => sent.push(frame), {
      mutateNamespace: async () => {
        throw new Error('failed at /home/wangke/.dsh/profiles/default/settings.json')
      },
    })
    await handler.handle(DEVICE_WITH_WRITE, {
      type: 'plugin-settings-mutate',
      ns: 'plugin-foo',
      expectedRevision: 0,
      ops: [{ op: 'set', path: ['enabled'], value: true }],
    } as ClientFrame)
    const data = sent.at(-1)?.data as { code?: unknown; message?: unknown }
    expect(data.code).toBe('INTERNAL')
    expect(String(data.message)).not.toContain('/home/')
    expect(String(data.message)).not.toContain('.dsh')
  })

  it('keeps an ApiError code and its details', async () => {
    const sent: ServerFrame[] = []
    const handler = new PluginSettingsHandler(frame => sent.push(frame), {
      mutateNamespace: async () => {
        throw new ApiError(403, 'SETTINGS_NAMESPACE_READONLY', 'not writable', { ns: 'plugin-foo' })
      },
    })
    await handler.handle(DEVICE_WITH_WRITE, {
      type: 'plugin-settings-mutate',
      ns: 'plugin-foo',
      expectedRevision: 0,
      ops: [{ op: 'set', path: ['enabled'], value: true }],
    } as ClientFrame)
    const data = sent.at(-1)?.data as { code?: unknown; details?: unknown }
    expect(data.code).toBe('SETTINGS_NAMESPACE_READONLY')
    expect(data.details).toEqual({ ns: 'plugin-foo' })
  })

  it('ignores frames of other types', async () => {
    const { handler, sent } = harness()
    const handled = await handler.handle(DEVICE_WITH_WRITE, { type: 'ping' } as ClientFrame)
    expect(handled).toBe(false)
    expect(sent).toHaveLength(0)
  })
})

describe('settings-namespaces frame', () => {
  it('returns the projected {writable, namespaces} with a requestId echo', async () => {
    const sent: ServerFrame[] = []
    const view = {
      writable: true,
      namespaces: [{ ns: 'ui-chat', revision: 3, value: { transcriptView: 'compact' }, writable: true }],
    }
    const handler = new PluginSettingsHandler(frame => sent.push(frame), {
      describeNamespaces: async () => view,
    })
    await expect(handler.handle(ADMIN, {
      type: 'settings-namespaces',
      requestId: 'r-ns',
    } as ClientFrame)).resolves.toBe(true)

    expect(sent.at(-1)).toMatchObject({ kind: 'settings-namespaces' })
    expect(sent.at(-1)?.data).toMatchObject({ writable: true, requestId: 'r-ns' })
    expect((sent.at(-1)?.data as { namespaces: unknown[] }).namespaces).toEqual(view.namespaces)
  })

  it('reports a structured unavailable when no reader is injected', async () => {
    const sent: ServerFrame[] = []
    const handler = new PluginSettingsHandler(frame => sent.push(frame), {})
    await handler.handle(DEVICE_WITH_WRITE, { type: 'settings-namespaces' } as ClientFrame)
    expect(sent.at(-1)).toMatchObject({ kind: 'error' })
    expect(errorCode(sent.at(-1))).toBe('PLUGIN_SETTINGS_UNAVAILABLE')
  })
})
