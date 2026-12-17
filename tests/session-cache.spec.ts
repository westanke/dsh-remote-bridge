import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Principal } from '../src/shared/contracts.ts'
import type { ChatSessionView } from '../src/host/chat-contracts.ts'
import { cachedSessions, clearCaches } from '../src/host/chat/session-cache.ts'

/**
 * 会话列表缓存的**并发与失败**两条语义（2026-12-04 真机事故）。
 *
 * ## 为什么这两条要单独钉住
 *
 * 真机上出现过 `The host did not answer sessions.list within 20000ms`：内核侧的
 * `session/list` 是 O(会话数) 的全量枚举，而桥里有十几处入口会问「这会话可见吗」，
 * `requireSession()` 几乎每个 API 调用都经过它。于是三件事同时成立时才爆：
 *
 * 1. **没有单飞** → 同一份列表被打成十几路并发内核调用；
 * 2. **失败不留旧值** → 内核慢一拍，抽屉就整片「请求失败」；
 * 3. **热路径绕过缓存**（`requireSession` 没传 `cached: true`）→ 上面两条被放大到每个请求。
 *
 * 第 3 条在 `chat/access.ts` 里，由 `tests/chat-adapter.spec.ts` 的调用计数盯着；
 * 这里钉住第 1、2 条。**都不许「优化」回「失败就抛」**：列表可以旧，不能空。
 */

function principal(_rootIds: string[] = ['root-1'], id = 'device-1'): Principal {
  void _rootIds
  return { kind: 'device', id } as unknown as Principal
}

function view(id: string): ChatSessionView {
  return { id, rootId: 'root-1', cwd: 'work', cwdAbsolute: '/work', updatedAt: 1, running: false, blank: false }
}

beforeEach(() => {
  clearCaches()
  vi.useFakeTimers({ now: 1_000 })
})

afterEach(() => {
  vi.useRealTimers()
  clearCaches()
})

describe('cachedSessions', () => {
  it('serves a fresh entry inside the TTL without calling the loader', async () => {
    const load = vi.fn(async () => [view('s1')])
    expect((await cachedSessions(principal(), false, load)).map(item => item.id)).toEqual(['s1'])
    expect((await cachedSessions(principal(), false, load)).map(item => item.id)).toEqual(['s1'])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('lets only one of many concurrent misses reach the kernel', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    const load = vi.fn(async () => {
      await gate
      return [view('s1')]
    })
    const inFlight = Array.from({ length: 8 }, () => cachedSessions(principal(), false, load))
    release?.()
    const settled = await Promise.all(inFlight)
    expect(settled.every(item => item[0]?.id === 's1')).toBe(true)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('answers an expired entry instead of a failed reload, while the previous list is young enough', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const load = vi.fn(async () => [view('s1')])
    await cachedSessions(principal(), false, load)
    vi.setSystemTime(1_000 + 30_000)
    const afterExpiry = vi.fn(async () => { throw new Error('The host did not answer sessions.list within 20000ms.') })
    expect((await cachedSessions(principal(), false, afterExpiry)).map(item => item.id)).toEqual(['s1'])
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })

  it('rethrows once the previous list is too old to be worth showing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const load = vi.fn(async () => [view('s1')])
    await cachedSessions(principal(), false, load)
    vi.setSystemTime(1_000 + 11 * 60_000)
    const failing = vi.fn(async () => { throw new Error('kernel is down') })
    await expect(cachedSessions(principal(), false, failing)).rejects.toThrow('kernel is down')
    warn.mockRestore()
  })

  it('rethrows when there is nothing to fall back to (never invents an empty list)', async () => {
    const failing = vi.fn(async () => { throw new Error('kernel is down') })
    await expect(cachedSessions(principal(), false, failing)).rejects.toThrow('kernel is down')
  })

  it('keys entries per principal so one device never reads another device bucket', async () => {
    const a = vi.fn(async () => [view('a')])
    const b = vi.fn(async () => [view('b')])
    expect((await cachedSessions(principal(['root-1'], 'device-a'), false, a))[0]?.id).toBe('a')
    expect((await cachedSessions(principal(['root-1'], 'device-b'), false, b))[0]?.id).toBe('b')
    expect(a).toHaveBeenCalledOnce()
    expect(b).toHaveBeenCalledOnce()
  })
})

describe('hot paths reach the kernel through the cache', () => {
  /**
   * 这一组读**源码文本**，不是行为断言 —— 故意的。
   *
   * 那三处调用点在 `requireSession` / `pushSessionStatus` / 文件帧里，都是
   * 「拿一次会话视图」这种一句话的事，为它们各搭一套 adapter 夹具的成本远高于收益，
   * 而真正要防的退化只有一种：有人把 `{ cached: true }` 删掉（或新写一处不带缓存的
   * `listSessions(principal)`），于是每个 API 调用又去内核做一次 O(会话数) 的枚举。
   * 读文本能精确拦住这一种，且失败信息能直接指出是哪一行。
   */
  const read = (file: string): string =>
    readFileSync(new URL(`../src/host/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

  it('requireSession asks the cache instead of enumerating the kernel every call', () => {
    const source = read('chat/access.ts')
    const bare = source.match(/this\.listSessions\(principal\)/g) ?? []
    expect(bare).toEqual([])
    expect(source.match(/this\.listSessions\(principal, \{ cached: true \}\)/g) ?? []).toHaveLength(2)
  })

  it('the subscribe-time status push reads the cached pair of lists', () => {
    const source = read('ws-handler.ts')
    expect(source).toContain('this.chat.listSessions(principal, { archived: false, cached: true })')
    expect(source).toContain('this.chat.listSessions(principal, { archived: true, cached: true })')
  })

  it('resolving a session to its root reuses the cached list', () => {
    const source = read('ws-file-transfer.ts')
    expect(source).toContain('this.chat.listSessions(principal, { cached: true })')
  })
})
