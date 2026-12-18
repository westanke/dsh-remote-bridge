import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import {
  CloudflaredTunnelManager,
  parseRetryAfterSec,
  type StartQuickOptions,
} from '../src/host/cloudflared.ts'

/**
 * IL2W5T：Quick Tunnel 在拿到地址前偶发退出（1015 限流 / invalid UUID 等）。
 * startQuick 曾只 spawn 一次就报 tunnelErrorExited；这里锁死新的重试口径：
 * 最多 3 次、递增退避 1s→2s、单次 15s 超时、stop() 可中断、全失败才落错误。
 *
 * 用注入的 spawnFn/sleepFn seam，不碰真实进程、不真等退避，零网络零定时器依赖。
 */

type SpawnFn = NonNullable<StartQuickOptions['spawnFn']>

interface FakeChild extends EventEmitter {
  stdout: EventEmitter
  stderr: EventEmitter
  killed: boolean
  kill: (signal?: string) => boolean
}

/** 造一个可控的假 cloudflared 子进程。 */
function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.killed = false
  child.kill = (signal?: string): boolean => {
    child.killed = true
    child.emit('exit', null, signal ?? 'SIGTERM')
    return true
  }
  return child
}

/** 每次 spawn 的脚本：要么直接退出（失败），要么 stdout 吐地址（成功）。 */
function scriptedSpawn(
  plans: Array<{
    url?: string
    code?: number | null
    signal?: NodeJS.Signals | null
    stderr?: string
    stdout?: string
  }>,
): { spawnFn: SpawnFn; spawns: FakeChild[] } {
  const spawns: FakeChild[] = []
  const spawnFn = ((_exe: string, _args: readonly string[], _opts: unknown) => {
    const plan = plans[spawns.length] ?? plans[plans.length - 1]!
    const child = fakeChild()
    spawns.push(child)
    // 用 microtask 模拟进程异步输出/退出，让监听器先挂上。
    queueMicrotask(() => {
      if (plan.stdout) child.stdout.emit('data', Buffer.from(plan.stdout))
      if (plan.stderr) child.stderr.emit('data', Buffer.from(plan.stderr))
      if (plan.url) {
        child.stdout.emit('data', Buffer.from(`INFO tunnel URL: ${plan.url}`))
      } else {
        child.emit('exit', plan.code ?? 1, plan.signal ?? null)
      }
    })
    return child as unknown as ChildProcess
  }) as SpawnFn
  return { spawnFn, spawns }
}

function noSleep(): (ms: number, signal?: AbortSignal) => Promise<void> {
  return () => Promise.resolve()
}

/**
 * issue #IL479C：可控的 nowFn/scheduleFn。排期只记录回调，用真实但 unref 的
 * 占位定时器当句柄（clearTimeout 才能正常工作），测试里手动触发回调快进到点，
 * 绝不真等 1234 秒。
 */
function fakeClock(start = 1_700_000_000_000) {
  const nowRef = { value: start }
  const pending: Array<{ fn: () => void; ms: number; handle: ReturnType<typeof setTimeout>; dueAt: number }> = []
  const scheduleFn = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const handle = setTimeout(() => {}, 1e9)
    handle.unref?.()
    pending.push({ fn, ms, handle, dueAt: nowRef.value + ms })
    return handle
  }
  const nowFn = (): number => nowRef.value
  const fire = (index = 0): void => {
    const entry = pending[index]
    if (!entry) throw new Error(`no scheduled retry at index ${index}`)
    nowRef.value = Math.max(nowRef.value, entry.dueAt)
    entry.fn()
  }
  return { nowRef, pending, scheduleFn, nowFn, fire }
}

const URL = 'https://retry-test-abc.trycloudflare.com'

describe('IL2W5T：Quick Tunnel 启动失败重试', () => {
  it('首次 spawn 即拿到地址 —— 一次成功，无错误', async () => {
    const mgr = new CloudflaredTunnelManager()
    const { spawnFn, spawns } = scriptedSpawn([{ url: URL }])
    const state = await mgr.startQuick('/fake/cloudflared', 3090, { spawnFn, sleepFn: noSleep() })
    expect(spawns).toHaveLength(1)
    expect(state.url).toBe(URL)
    expect(state.running).toBe(true)
    expect(state.errorKey).toBeUndefined()
    expect(mgr.activityState.stage).toBe('idle')
  })

  it('前两次退出、第三次成功 —— 重试到拿到地址，不落错误', async () => {
    const mgr = new CloudflaredTunnelManager()
    const { spawnFn, spawns } = scriptedSpawn([
      { code: 1 },
      { code: 1, signal: 'SIGTERM' },
      { url: URL },
    ])
    const state = await mgr.startQuick('/fake/cloudflared', 3090, { spawnFn, sleepFn: noSleep() })
    expect(spawns).toHaveLength(3)
    expect(state.url).toBe(URL)
    expect(state.errorKey).toBeUndefined()
  })

  it('三次全失败 —— 至多 3 次，落结构化 tunnelErrorExited（末次 code/signal 作为参数）', async () => {
    const mgr = new CloudflaredTunnelManager()
    const { spawnFn, spawns } = scriptedSpawn([{ code: 1 }, { code: 1 }, { code: 1, signal: 'SIGABRT' }])
    const state = await mgr.startQuick('/fake/cloudflared', 3090, { spawnFn, sleepFn: noSleep() })
    expect(spawns).toHaveLength(3)
    expect(state.url).toBeNull()
    expect(state.running).toBe(false)
    expect(state.errorKey).toBe('tunnelErrorExited')
    expect(state.errorParams).toEqual({ code: '1', signal: 'SIGABRT' })
    expect(mgr.activityState.stage).toBe('idle')
  })

  it('退避按 1s→2s 递增注入 sleepFn', async () => {
    const mgr = new CloudflaredTunnelManager()
    const { spawnFn } = scriptedSpawn([{ code: 1 }, { code: 1 }, { code: 1 }])
    const sleeps: number[] = []
    await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn,
      sleepFn: (ms) => { sleeps.push(ms); return Promise.resolve() },
    })
    expect(sleeps).toEqual([1000, 2000])
  })

  it('429 限流：三次全被限流，落 tunnelErrorRateLimited 而非笼统的 exited', async () => {
    const mgr = new CloudflaredTunnelManager()
    const { spawnFn, spawns } = scriptedSpawn([
      { code: 1, stderr: 'quick tunnel provisioning failed with status 429' },
      { code: 1, stderr: 'quick tunnel provisioning failed with status 429' },
      { code: 1, stderr: 'ARGO TUNNEL error: 1015 TOO_MANY_REQUESTS' },
    ])
    const state = await mgr.startQuick('/fake/cloudflared', 3090, { spawnFn, sleepFn: noSleep() })
    expect(spawns).toHaveLength(3)
    expect(state.errorKey).toBe('tunnelErrorRateLimited')
  })

  it('429 限流退避比普通失败更长（5s/10s，不撞限流窗口）', async () => {
    const mgr = new CloudflaredTunnelManager()
    const { spawnFn } = scriptedSpawn([
      { code: 1, stderr: 'status 429' },
      { code: 1, stderr: 'status 429' },
      { code: 1, stderr: 'status 429' },
    ])
    const sleeps: number[] = []
    await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn,
      sleepFn: (ms) => { sleeps.push(ms); return Promise.resolve() },
    })
    // 限流退避取 RATE_LIMIT_BACKOFF[0/1]，与普通的 [1000, 2000] 明显不同。
    expect(sleeps).toEqual([5000, 10000])
    // 没有 Retry-After 就维持旧行为：不预约自动重试、不暴露 nextRetryAt。
    expect(mgr.publicState.nextRetryAt).toBeUndefined()
  })

  it('stop() 中断重试：退避中的 startQuick 提前结算，不再 spawn', async () => {
    const mgr = new CloudflaredTunnelManager()
    const { spawnFn, spawns } = scriptedSpawn([{ code: 1 }, { code: 1 }, { code: 1 }])
    let resolveSleep: (() => void) | undefined
    const gate = new Promise<void>((r) => { resolveSleep = r })
    const first = mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn,
      sleepFn: () => gate,
    })
    // 等第一次失败进入退避（sleep 已被调用、拿到 signal）。
    await new Promise((r) => setTimeout(r, 0))
    mgr.stop()
    resolveSleep?.()
    await first
    expect(spawns).toHaveLength(1) // 没有第二次 spawn
    expect(mgr.publicState.errorKey).toBeUndefined() // stop 不落错误
  })
})

describe('issue #IL479C：Retry-After 解析（两种格式，大小写不敏感）', () => {
  it('认 HTTP 风格 `Retry-After: <秒>`', () => {
    expect(parseRetryAfterSec('HTTP 429\nRetry-After: 1234')).toBe(1234)
    expect(parseRetryAfterSec('retry-after: 7')).toBe(7)
  })

  it('认结构化日志风格 `retry_after[=: ]<秒>`', () => {
    expect(parseRetryAfterSec('retry_after=1234')).toBe(1234)
    expect(parseRetryAfterSec('RETRY_AFTER: 88')).toBe(88)
    expect(parseRetryAfterSec('retry_after 42')).toBe(42)
  })

  it('匹配不到返回 undefined；0 秒是合法值', () => {
    expect(parseRetryAfterSec('status 429')).toBeUndefined()
    expect(parseRetryAfterSec('Retry-After: abc')).toBeUndefined()
    expect(parseRetryAfterSec('Retry-After: 0')).toBe(0)
  })
})

describe('issue #IL479C：带 Retry-After 的限流预约一次自动重试', () => {
  it('429 + Retry-After：只 spawn 一次、落 nextRetryAt/errorParams、排一次定时器', async () => {
    const mgr = new CloudflaredTunnelManager()
    const clock = fakeClock()
    const { spawnFn, spawns } = scriptedSpawn([
      { code: 1, stderr: 'quick tunnel provisioning failed with status 429\nRetry-After: 1234' },
    ])
    const state = await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn, sleepFn: noSleep(), nowFn: clock.nowFn, scheduleFn: clock.scheduleFn,
    })
    // 立即跳出 3 次循环，不再做 5s/10s 无效重试。
    expect(spawns).toHaveLength(1)
    expect(state.errorKey).toBe('tunnelErrorRateLimited')
    expect(state.errorParams).toEqual({ retryAfterSec: 1234 })
    expect(state.nextRetryAt).toBe(clock.nowRef.value + 1234_000)
    expect(clock.pending).toHaveLength(1)
    expect(clock.pending[0]!.ms).toBe(1234_000)
    // 等待期间没有进程在跑 —— 管理面判据 0 不能被预约状态误开。
    expect(state.running).toBe(false)
    expect(mgr.tunnelActive).toBe(false)
  })

  it('Retry-After 出现在 stdout、限流词在 stderr 也能识别', async () => {
    const mgr = new CloudflaredTunnelManager()
    const clock = fakeClock()
    const { spawnFn, spawns } = scriptedSpawn([
      { code: 1, stdout: 'Retry-After: 30', stderr: 'status 429' },
    ])
    const state = await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn, sleepFn: noSleep(), nowFn: clock.nowFn, scheduleFn: clock.scheduleFn,
    })
    expect(spawns).toHaveLength(1)
    expect(state.errorParams).toEqual({ retryAfterSec: 30 })
    expect(clock.pending).toHaveLength(1)
  })

  it('1015 + retry_after=... 也走同样的预约路径', async () => {
    const mgr = new CloudflaredTunnelManager()
    const clock = fakeClock()
    const { spawnFn } = scriptedSpawn([{ code: 1, stderr: 'ARGO TUNNEL error 1015 TOO_MANY_REQUESTS retry_after=45' }])
    const state = await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn, sleepFn: noSleep(), nowFn: clock.nowFn, scheduleFn: clock.scheduleFn,
    })
    expect(state.errorKey).toBe('tunnelErrorRateLimited')
    expect(state.errorParams).toEqual({ retryAfterSec: 45 })
    expect(clock.pending).toHaveLength(1)
  })

  it('限流词与 Retry-After 被 chunk 切开也不会漏判', async () => {
    const mgr = new CloudflaredTunnelManager()
    const clock = fakeClock()
    const child = fakeChild()
    let spawnCount = 0
    const spawnFn = (() => {
      spawnCount += 1
      queueMicrotask(() => {
        child.stderr.emit('data', Buffer.from('status 4'))
        child.stderr.emit('data', Buffer.from('29\nRetry-Af'))
        child.stderr.emit('data', Buffer.from('ter: 90'))
        child.emit('exit', 1, null)
      })
      return child as unknown as ChildProcess
    }) as SpawnFn
    const state = await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn, sleepFn: noSleep(), nowFn: clock.nowFn, scheduleFn: clock.scheduleFn,
    })
    expect(spawnCount).toBe(1)
    expect(state.errorParams).toEqual({ retryAfterSec: 90 })
  })

  it('到点自动重试仍限流：刷新 nextRetryAt，但不再排下一次定时器', async () => {
    const mgr = new CloudflaredTunnelManager()
    const clock = fakeClock()
    const { spawnFn, spawns } = scriptedSpawn([
      { code: 1, stderr: 'status 429 Retry-After: 60' },
      { code: 1, stderr: 'status 429 Retry-After: 120' },
    ])
    const first = await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn, sleepFn: noSleep(), nowFn: clock.nowFn, scheduleFn: clock.scheduleFn,
    })
    expect(first.nextRetryAt).toBe(clock.nowRef.value + 60_000)
    expect(clock.pending).toHaveLength(1)

    const stages: string[] = []
    mgr.onStatus(() => stages.push(mgr.activityState.stage))
    clock.fire(0) // 快进到点并触发自动重试
    await vi.waitFor(() => expect(spawns).toHaveLength(2))
    await vi.waitFor(() => expect(mgr.publicState.errorParams).toEqual({ retryAfterSec: 120 }))

    const second = mgr.publicState
    expect(second.errorKey).toBe('tunnelErrorRateLimited')
    expect(second.nextRetryAt).toBe(clock.nowRef.value + 120_000)
    expect(clock.pending).toHaveLength(1) // 没有第二次定时器：交回用户
    expect(stages).toContain('starting') // 触发时发 emit + activity 阶段刷新
    expect(mgr.tunnelActive).toBe(false)
  })

  it('到点自动重试成功：清掉 nextRetryAt 与错误，落 URL', async () => {
    const mgr = new CloudflaredTunnelManager()
    const clock = fakeClock()
    const { spawnFn, spawns } = scriptedSpawn([
      { code: 1, stderr: 'status 429 Retry-After: 5' },
      { url: URL },
    ])
    const first = await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn, sleepFn: noSleep(), nowFn: clock.nowFn, scheduleFn: clock.scheduleFn,
    })
    expect(first.nextRetryAt).toBeDefined()
    clock.fire(0)
    await vi.waitFor(() => expect(spawns).toHaveLength(2))
    await vi.waitFor(() => expect(mgr.publicState.url).toBe(URL))

    const state = mgr.publicState
    expect(state.errorKey).toBeUndefined()
    expect(state.nextRetryAt).toBeUndefined()
    expect(state.running).toBe(true)
    expect(mgr.tunnelActive).toBe(true)
  })

  it('stop() 清掉 nextRetryAt 与定时器，陈旧回调不再 spawn', async () => {
    const mgr = new CloudflaredTunnelManager()
    const clock = fakeClock()
    const { spawnFn, spawns } = scriptedSpawn([
      { code: 1, stderr: 'status 429 Retry-After: 1234' },
    ])
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout')
    try {
      await mgr.startQuick('/fake/cloudflared', 3090, {
        spawnFn, sleepFn: noSleep(), nowFn: clock.nowFn, scheduleFn: clock.scheduleFn,
      })
      expect(mgr.publicState.nextRetryAt).toBeDefined()
      expect(clock.pending).toHaveLength(1)

      mgr.stop()

      expect(mgr.publicState.nextRetryAt).toBeUndefined()
      expect(clearSpy).toHaveBeenCalledWith(clock.pending[0]!.handle)
      // 即便外部硬触发那个陈旧回调，也不该再 spawn（用户点了停止/取消勾选）。
      clock.fire(0)
      expect(spawns).toHaveLength(1)
    } finally {
      clearSpy.mockRestore()
    }
  })

  it('dispose() 与 stop() 等价：同样清掉预约状态', async () => {
    const mgr = new CloudflaredTunnelManager()
    const clock = fakeClock()
    const { spawnFn, spawns } = scriptedSpawn([
      { code: 1, stderr: 'status 429 Retry-After: 30' },
    ])
    await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn, sleepFn: noSleep(), nowFn: clock.nowFn, scheduleFn: clock.scheduleFn,
    })
    mgr.dispose()
    clock.fire(0)
    expect(spawns).toHaveLength(1)
    expect(mgr.publicState.nextRetryAt).toBeUndefined()
  })

  it('只有 Retry-After 没有 429/1015：不认定限流，仍走普通 3 次 1s→2s', async () => {
    const mgr = new CloudflaredTunnelManager()
    const clock = fakeClock()
    const { spawnFn, spawns } = scriptedSpawn([
      { code: 1, stderr: 'Retry-After: 60' },
      { code: 1, stderr: 'Retry-After: 60' },
      { code: 1, stderr: 'Retry-After: 60' },
    ])
    const sleeps: number[] = []
    const state = await mgr.startQuick('/fake/cloudflared', 3090, {
      spawnFn,
      sleepFn: (ms) => { sleeps.push(ms); return Promise.resolve() },
      nowFn: clock.nowFn,
      scheduleFn: clock.scheduleFn,
    })
    expect(spawns).toHaveLength(3)
    expect(state.errorKey).toBe('tunnelErrorExited')
    expect(sleeps).toEqual([1000, 2000])
    expect(clock.pending).toHaveLength(0)
    expect(state.nextRetryAt).toBeUndefined()
  })
})
