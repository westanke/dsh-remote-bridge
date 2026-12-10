import { describe, expect, it } from 'vitest'
import { CloudflaredTunnelManager } from '../src/host/cloudflared.ts'

/**
 * 「是否开启」是用户偏好，不是进程状态：进程没起时勾选框也要能记住上次的选择。
 * 管理器只负责读写注入的存储，不碰数据库（宿主把 DB 适配器传进来）。
 */
describe('Cloudflare 隧道开启偏好', () => {
  it('未注入存储时按关闭处理', () => {
    const manager = new CloudflaredTunnelManager()
    expect(manager.enabled).toBe(false)
    expect(manager.publicState.enabled).toBe(false)
  })

  it('setEnabled 落盘并立刻反映在 publicState', () => {
    let stored = false
    const manager = new CloudflaredTunnelManager({
      read: () => stored,
      write: (enabled) => { stored = enabled },
    })
    expect(manager.publicState.enabled).toBe(false)
    manager.setEnabled(true)
    expect(stored).toBe(true)
    expect(manager.publicState.enabled).toBe(true)
    manager.setEnabled(false)
    expect(stored).toBe(false)
    expect(manager.publicState.enabled).toBe(false)
  })

  it('stop() 只停进程，不替用户改偏好（由路由在停止时显式清掉）', () => {
    let stored = true
    const manager = new CloudflaredTunnelManager({
      read: () => stored,
      write: (enabled) => { stored = enabled },
    })
    manager.stop()
    expect(stored).toBe(true)
    expect(manager.publicState.running).toBe(false)
  })
})
