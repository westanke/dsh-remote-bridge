/**
 * 主机侧「给客户端看的文字用哪种语言」的**唯一判据**。
 *
 * 为什么单独一个文件：同一件事（挑语种）在图片交接、客户端环境简报、以及后续任何
 * 面向客户端的文案里都要用。各写一份的下场是「一个认 `en-US`、一个只认 `en`」，
 * 用户在某个端上就永远看不到英文 —— 这类分叉在 dsh-Chat 一侧已经踩过（见 issue #34）。
 *
 * 判据是**发消息那个客户端的界面语言**，由 `Accept-Language` 带进来；拿不到就退回中文，
 * 那是这个功能既有的默认口径，判断不出来的时候不该突然换语言。
 *
 * 注意边界：这里只管**桥自己生成的文字**。内核产出的内容（会话标题、工具输出、
 * 模型回答）一律保持原文，不在这套判据的管辖范围内。
 */

export type HostLocale = 'zh' | 'en'

/**
 * 从 `Accept-Language` 里挑一个我们支持的语种；认不出来就是中文。
 *
 * 形如 `zh-CN,zh;q=0.9,en;q=0.8`：按出现顺序取第一个认识的，尊重客户端排的优先级。
 * 头里的 `q=` 权重**不参与**排序 —— 客户端已经按自己的偏好排过序，再按 q 重排反而
 * 可能和它的预期相反（浏览器与 App 都是按顺序写的）。
 */
export function localeOf(acceptLanguage: string | string[] | undefined): HostLocale {
  const value = Array.isArray(acceptLanguage) ? acceptLanguage[0] : acceptLanguage
  if (value === undefined) return 'zh'
  for (const tag of value.split(',')) {
    const language = (tag.split(';')[0] ?? '').trim().toLowerCase()
    if (language.startsWith('zh')) return 'zh'
    if (language.startsWith('en')) return 'en'
  }
  return 'zh'
}

/** 按语种取一句话；只给两三种语言时用它，别为一个字段写一整个 Words 表。 */
export function pick(locale: HostLocale, zh: string, en: string): string {
  return locale === 'en' ? en : zh
}
