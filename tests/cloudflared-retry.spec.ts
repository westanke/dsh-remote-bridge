import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { CloudflaredTunnelManager, type StartQuickOptions } from '../src/host/cloudflared.ts'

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
  plans: Array<{ url?: string; code?: number | null; signal?: NodeJS.Signals | null; stderr?: string }>,
): { spawnFn: SpawnFn; spawns: FakeChild[] } {
  const spawns: FakeChild[] = []
  const spawnFn = ((_exe: string, _args: readonly string[], _opts: unknown) => {
    const plan = plans[spawns.length] ?? plans[plans.length - 1]!
    const child = fakeChild()
    spawns.push(child)
    // 用 microtask 模拟进程异步输出/退出，让监听器先挂上。
    queueMicrotask(() => {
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
