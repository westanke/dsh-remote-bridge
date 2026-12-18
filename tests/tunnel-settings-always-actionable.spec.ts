import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 用户口径（2026-12-18）：会合设置 + 三条隧道设置在任意开启组合下都必须可操作，
 * 不得出现「A 开着 B/C 点不动」「AB 开着 C 有问题」。服务端判据 0 已豁免这些端点，
 * 这里再把面板的禁用态钉死，防止以后有人顺手把「先停再改」的自锁加回来。
 */
const root = path.resolve(import.meta.dirname, '..')
function source(relativePath: string): string {
  // 坑位「源码文本机检不能依赖 LF 行尾」：先统一换行再匹配。
  return readFileSync(path.join(root, relativePath), 'utf8').replace(/\r\n/g, '\n')
}

describe('会合与三条隧道的设置在任意隧道组合下都可操作', () => {
  it('面板不因 managementLocked 或自身 running 灰掉隧道设置控件', () => {
    for (const rel of [
      'src/client/cards/iroh.tsx',
      'src/client/cards/devbridge.tsx',
      'src/client/cards/tunnel.tsx',
    ]) {
      const text = source(rel)
      expect(text, `${rel} 不得用 managementLocked 禁用控件`).not.toMatch(/disabled=\{[^}]*managementLocked/)
      expect(text, `${rel} 不得用 || running 自锁输入框`).not.toMatch(/disabled=\{[^}]*\|\|\s*running\s*[}|)]/)
    }
  })

  it('判据 0 豁免集覆盖三条隧道的 status/settings/start/stop 与会合全部端点', () => {
    const router = source('src/host/router.ts')
    const block = /TUNNEL_MODE_EXEMPT_PATHS = new Set\(\[([\s\S]*?)\]\)/.exec(router)?.[1] ?? ''
    expect(block.length).toBeGreaterThan(0)
    for (const route of [
      '/manage/cloudflare/status',
      '/manage/cloudflare/stop',
      '/manage/cloudflare/create',
      '/manage/iroh/status',
      '/manage/iroh/stop',
      '/manage/iroh/start',
      '/manage/iroh/settings',
      '/manage/devbridge/status',
      '/manage/devbridge/stop',
      '/manage/devbridge/start',
      '/manage/devbridge/settings',
      '/manage/rendezvous/status',
      '/manage/rendezvous/oauth-app',
      '/manage/rendezvous/login',
      '/manage/rendezvous/token',
      '/manage/rendezvous/enable',
      '/manage/rendezvous/code',
      '/manage/rendezvous/publish',
      '/manage/rendezvous/logout',
      '/manage/rendezvous/oauth/start',
      '/manage/rendezvous/oauth/callback',
    ]) {
      expect(block, `${route} 必须在判据 0 豁免集里`).toContain(`'${route}'`)
    }
    // 吐设备令牌的端点永远不能进豁免集。
    expect(block).not.toContain("'/manage/config/text'")
  })

  it('iroh 保存设置后仍在跑时会自动用新配置拉回 serve', () => {
    const text = source('src/host/routes/iroh.ts')
    // 用 pathname 判据做锚点：文件头注释里也写了这个路径，不能拿裸字符串匹配。
    const settingsBranch = /pathname === '\/manage\/iroh\/settings'[\s\S]*?\n  \}/.exec(text)?.[0] ?? ''
    expect(settingsBranch).toContain('wasRunning')
    expect(settingsBranch).toContain('.start(tunnelPort)')
  })
})
