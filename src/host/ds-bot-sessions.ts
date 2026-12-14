/**
 * DS Bot 内部会话索引（issue IL2S3S）。
 *
 * DS Bot 的 Bot / 群聊 / 成员都建在普通 DSH 会话上，而这些会话落在团队工作区里，
 * 会被桥的普通 `sessions` 帧、事件广播与 HITL 列表当成用户会话暴露出来。
 * 这里从 DS Bot 的 raw `state` 里聚合它自己的 sessionId，供普通会话面统一隐藏。
 *
 * 索引只在桥已经确认 DS Bot 可用后刷新；DS Bot 缺席或状态读取失败时保留上一次结果
 * （短暂失败不应让内部会话突然冒出来），只有明确卸载才 `clear()`。
 */
import type { HostRemoteHandle } from './ws-host-services.ts'

const DS_BOT_SERVICE = 'dsBot'
const MAX_REFRESH_TTL_MS = 60_000
const REFRESH_TIMEOUT_MS = 4_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function collectSessionIds(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectSessionIds(item, out)
    return
  }
  if (!isRecord(value)) return
  for (const [key, child] of Object.entries(value)) {
    if (key === 'sessionId' && typeof child === 'string' && child !== '') {
      out.add(child)
      continue
    }
    if ((key === 'memberSessions' || key === 'sessionIds') && Array.isArray(child)) {
      for (const item of child) {
        if (typeof item === 'string' && item !== '') out.add(item)
      }
      continue
    }
    collectSessionIds(child, out)
  }
}

export class DsBotSessionIndex {
  private ids = new Set<string>()
  private lastAttemptAt = 0
  private inflight: Promise<void> | undefined
  private available = false

  constructor(
    private readonly getRemote: () => HostRemoteHandle | undefined,
    private readonly ttlMs = MAX_REFRESH_TTL_MS,
  ) {}

  /** 当前已知的 DS Bot 内部会话 id（只读快照）。 */
  snapshot(): ReadonlySet<string> {
    return this.ids
  }

  /** 记录一份 DS Bot raw state（调用方保证这是未经可见性裁剪的完整状态）。 */
  record(state: unknown): void {
    if (!isRecord(state)) return
    const next = new Set<string>()
    collectSessionIds(state, next)
    this.ids = next
    this.lastAttemptAt = Date.now()
  }

  /** DS Bot 被卸载 / 不可用：清空隐藏集合，避免继续误伤普通会话。 */
  clear(): void {
    this.ids = new Set()
    this.lastAttemptAt = Date.now()
  }

  /** 探测结果回调：可用时带上刚读到的 state；不可用时清空索引。 */
  applyAvailability(available: boolean, state?: unknown): void {
    if (!available) {
      this.available = false
      this.clear()
      return
    }
    // 从不可用切回可用时立刻允许下一次列表去读 state，不等 TTL。
    if (!this.available) this.lastAttemptAt = 0
    this.available = true
    if (state !== undefined) this.record(state)
  }

  /** 在 TTL 内直接返回；过期后单飞刷新一次（失败不抛、不覆盖旧索引）。 */
  async ensureFresh(): Promise<void> {
    if (Date.now() - this.lastAttemptAt < this.ttlMs) return
    if (this.inflight !== undefined) return this.inflight
    const remote = this.getRemote()
    if (remote === undefined) {
      this.lastAttemptAt = Date.now()
      return
    }
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), REFRESH_TIMEOUT_MS)
    timer.unref?.()
    let task: Promise<void> | undefined
    task = (async () => {
      try {
        const result = await remote.invoke(
          DS_BOT_SERVICE,
          'call',
          { endpoint: 'state', payload: { avatars: 'ref' } },
          abort.signal,
        )
        if (isRecord(result) && result.ok === true && isRecord(result.value)) {
          this.record(result.value)
        }
      } catch {
        // 失败保留旧索引，下次 TTL 后再试。
      } finally {
        this.lastAttemptAt = Date.now()
        clearTimeout(timer)
        if (this.inflight === task) this.inflight = undefined
      }
    })()
    this.inflight = task
    return task
  }
}
