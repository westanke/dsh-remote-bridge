import { useState } from 'react'
import { WorkspaceApi } from './api.ts'
import { HandoffTurnTail, handoffDefinition } from './handoff.tsx'
import { getWorkspaceLocale, translate, useWorkspaceI18n } from './i18n.tsx'
import { installWorkspaceStyles } from './styles.ts'
import { DEFAULT_PANEL_SECTION, PhoneSettingsBody, type PanelSection } from './workspace.tsx'

interface ClientContext {
  effect(register: () => (() => void) | void, label?: string): void
  slots: {
    inject(name: string, register: () => (() => void)): () => void
    register(options: Record<string, unknown>, component: (props: any) => JSX.Element | null): () => void
  }
  /** Conversation 节点注册表：把「图片交接消息」变成 Chat store 里的一个节点。 */
  uiConversation: {
    events: {
      register(definition: unknown): void
    }
  }
}

const DEFAULT_SECTION: PanelSection = DEFAULT_PANEL_SECTION
const api = new WorkspaceApi('/dsh-remote-bridge-api/api/v1', '/dsh-remote-bridge-api/manage', undefined, true)

export const inject = ['slots', 'uiConversation']

export function apply(ctx: ClientContext): void {
  installWorkspaceStyles()

  // 图片交接的图集：节点长在用户消息上，显示挂在 Turn 尾部。
  //
  // 两截都必须有：Definition 把「那条交接消息」变成 Chat store 里的一个节点（没有它，
  // Turn 尾读不到任何东西）；座位负责把图**画出来**。座位挑 Turn 尾而不是 Chat 节点，
  // 是因为后者会把这个 kind 收进过程分组、standard 模式下折叠 —— DOM 有、肉眼无。
  ctx.effect(() => {
    ctx.uiConversation.events.register(handoffDefinition)
    return ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
      name: 'conversation.chat.turnTail', id: 'dsh-remote-bridge-handoff', order: 40,
    }, HandoffTurnTail))
  }, 'dsh remote bridge handoff gallery')

  // 入口位置（2026-12-29 按用户指定调整到插件页「发现」位置）。
  //
  // `plugins.tab` 的排序按 `priority` 再按 `order`；官方「发现」(id=discover) 不设 order (=0)。
  // 本桥设 `order: -1`，使「手机设置」排在「发现」之前、与「我的 / 插件市场 / 发现 / 联邦网络」
  // 同处插件页 tab 栏（用户截图红圈指向「发现」这一行）。
  //
  // 与旧 `settings.section` 一样只注册一次、label 用 thunk 现取语言，避免重注册造成重复。
  ctx.effect(() => ctx.slots.inject('plugins.tab', () => ctx.slots.register({
    name: 'plugins.tab',
    id: 'dsh-remote-bridge',
    order: -1,
    label: () => translate(getWorkspaceLocale(), 'phoneSettings'),
  }, makePluginsSettingsTab(ctx))), 'dsh remote bridge plugins tab')
}

/**
 * 插件页「发现」位置的「手机设置」tab。
 *
 * **内联渲染整个面板**（导航栏 + 内容区），而不是放一个按钮去开模态框。
 *
 * 早先的版本是后者：一节说明加一个「打开手机设置面板」按钮，真正的设置藏在弹窗里。
 * 用户点进去只看到一句话，直接问「其他的可以设置的东西那去了」—— 入口看起来是空的，
 * 因为内容在下一层。设置页本身就是容器，没有理由再套一层；把弹窗嵌进设置页是设计错误。
 *
 * 用户的另一条要求也靠内联才落地：客户端下载不再藏在按钮后面，
 * 直接并进「设备与安装」一栏。
 */
function makePluginsSettingsTab(ctx: ClientContext): (props: any) => JSX.Element | null {
  return function PluginsSettingsTab(): JSX.Element {
    const { t } = useWorkspaceI18n()
    const [section, setSection] = useState<PanelSection>(DEFAULT_SECTION)
    return <div className="daw-plugins-tab">
      <p className="daw-list-meta">{t('phoneSettingsHint')}</p>
      <PhoneSettingsBody api={api} section={section} onSection={setSection} />
    </div>
  }
}
