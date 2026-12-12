import { describe, expect, it } from 'vitest'
import { localeOf, pick } from '../src/host/i18n.ts'
import { handoffLocaleOf } from '../src/host/bridge/attachments.ts'

/**
 * 主机侧语种判据（`src/host/i18n.ts`）：`Accept-Language` → `zh` / `en`。
 *
 * 与 `tests/i18n.spec.ts`（WebUI 的 `client/i18n.tsx`）不是一回事：
 * 那份管面板界面文案，这份管**桥生成的文字**（图片交接、客户端环境简报）。
 * 这里钉三件事：按顺序取首个认识的、`q=` 不重排、认不出来是中文。
 */

describe('localeOf', () => {
  it('takes the first recognised tag, in the order the client wrote it', () => {
    expect(localeOf('en-US,zh-CN;q=0.9')).toBe('en')
    expect(localeOf('zh-CN,zh;q=0.9,en;q=0.8')).toBe('zh')
  })

  it('ignores q weights (the client already ordered the list)', () => {
    // q=0.1 的英文写在前面也是英文 —— 重排会与客户端预期相反。
    expect(localeOf('en;q=0.1, zh;q=0.9')).toBe('en')
  })

  it('falls back to zh for unknown, empty or missing headers', () => {
    expect(localeOf(undefined)).toBe('zh')
    expect(localeOf('')).toBe('zh')
    expect(localeOf('fr-FR,de;q=0.8')).toBe('zh')
    expect(localeOf('*')).toBe('zh')
  })

  it('accepts the array form Node uses for repeated headers', () => {
    expect(localeOf(['en-GB', 'zh'])).toBe('en')
  })

  it('is the same judge used by image handoff', () => {
    // 一处判据两处复用：分叉会让某个端永远看不到英文（issue #34）。
    expect(handoffLocaleOf('en-US')).toBe(localeOf('en-US'))
    expect(handoffLocaleOf('zh-CN')).toBe('zh')
  })
})

describe('pick', () => {
  it('selects by locale', () => {
    expect(pick('zh', '中文', 'English')).toBe('中文')
    expect(pick('en', '中文', 'English')).toBe('English')
  })
})
