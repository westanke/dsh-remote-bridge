/**
 * iroh 隧道分区（实验性第二 provider），嵌在「公网服务」卡里。
 *
 * ## 为什么不是第 6 张卡
 *
 * 用户的原话是「保留现有的连接所有功能，iroh 增加一个是否启用的开关」。也就是说 iroh
 * 是 Cloudflare 隧道**旁边的一条通道**，不是另一个功能面；再开一张卡会让「手机设置」
 * 变成 6+2 张，而两条隧道共享同一批语义（公网入口 / 判据 0 / 配置码）。
 *
 * ## 为什么中继设置要落盘、且自建地址必填
 *
 * relay 走哪直接决定「流量经过谁」，必须让用户看得见、改得了、改完立刻生效：
 * 保存时服务端会重启 serve（旧的还挂在旧 relay 上，不重启就是假生效）。
 * `custom` 模式地址必填且要 https —— 服务端同样校验（`parseIrohSettings`），
 * 两边一致，不是只靠前端拦。
 */
import { useEffect, useState } from 'react'
import { useWorkspaceI18n } from '../i18n.tsx'
import type { IrohSettings } from '../api.ts'
import { useCards } from './context.ts'
import { CopyButton } from './shared.tsx'

export function IrohSection(): JSX.Element {
  const { t } = useWorkspaceI18n()
  const { iroh, irohBusy, saveIrohSettings, startIroh, stopIroh, copyText, managementLocked } = useCards()
  // 草稿态只在这里：它不需要跨卡共享（判据见 context.ts 顶部）。
  const [relayMode, setRelayMode] = useState<IrohSettings['relayMode']>(iroh?.relayMode ?? 'ap')
  const [relayUrl, setRelayUrl] = useState<string>(iroh?.relayUrl ?? '')
  const [enabled, setEnabled] = useState<boolean>(iroh?.enabled ?? false)

  // 服务端状态回来后同步草稿（第一次拉取 + 保存后回投）。用户正在编辑时会被覆盖 ——
  // 这与面板其它卡的纪律一致：状态只有一个真相来源，草稿只在未提交的控件上。
  useEffect(() => {
    if (iroh === undefined) return
    setRelayMode(iroh.relayMode)
    setRelayUrl(iroh.relayUrl ?? '')
    setEnabled(iroh.enabled)
  }, [iroh?.relayMode, iroh?.relayUrl, iroh?.enabled])

  if (iroh === undefined) return <></>
  const running = iroh.running === true
  const customInvalid = relayMode === 'custom' && !/^https:\/\/\S+$/i.test(relayUrl.trim())
  // 勾选即启动、取消即停止（用户口径「选择那个开启就默认要启动那个」）。
  // iroh 的 settings/start 已与其他隧道并列豁免判据 0，cloudflared 在跑时也能启停 iroh，
  // 不会再把勾选弹回；取消勾选时先停 serve 再落盘，保持「先停后改」的次序。
  const toggleEnabled = async (next: boolean): Promise<void> => {
    setEnabled(next)
    if (next) {
      const saved = await saveIrohSettings({ enabled: true })
      if (!saved) { setEnabled(false); return }
      // 存量场景：serve 已经在跑但没有 enabled 偏好，只补偏好、不再 start
      // （start 会回 already running，把勾选又弹回去）。
      if (!running && !await startIroh()) {
        setEnabled(false)
        await saveIrohSettings({ enabled: false })
      }
    } else {
      if (running) await stopIroh()
      if (!await saveIrohSettings({ enabled: false })) setEnabled(true)
    }
  }

  return <div className="daw-tunnel" style={{ marginTop: 18 }}>
    <div className="daw-tunnel-head">
      <span><strong>{t('irohTitle')}</strong></span>
      <span className={`daw-pill${running ? ' on' : ''}`}>{running ? t('irohRunning') : t('irohStopped')}</span>
    </div>
    {iroh.errorKey !== undefined && <div className="daw-warning" role="alert">
      {t(iroh.errorKey, iroh.errorParams ?? {})}
      {/* 服务端聚合了「每条源分别怎么失败」，模板只能给一句人话 —— 详情必须留下来，
          否则面板会把「三条源都 302」吞成一句「本地不存在」（issue IL1X2U）。 */}
      {iroh.errorKey === 'irohErrorDownloadFailed' && iroh.error !== undefined && <div style={{ marginTop: 6, whiteSpace: 'pre-wrap', opacity: 0.85 }}>{iroh.error}</div>}
    </div>}
    {iroh.errorKey === undefined && iroh.error !== undefined && <div className="daw-warning" role="alert">{iroh.error}</div>}

    <label className="daw-check" style={{ marginTop: 8 }}>
      <input type="checkbox" checked={enabled} disabled={irohBusy || customInvalid} onChange={event => { void toggleEnabled(event.target.checked) }} />
      {t('irohEnable')}
    </label>
    <div className="daw-list-meta">{t('irohEnableDesc')}</div>

    <div className="daw-list-meta" style={{ marginTop: 8 }}>{t('irohRelayMode')}</div>
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 4 }}>
      {(['ap', 'custom', 'off'] as const).map(mode => (
        <label className="daw-check" key={mode}>
          <input type="radio" name="iroh-relay-mode" checked={relayMode === mode} disabled={irohBusy} onChange={() => setRelayMode(mode)} />
          {mode === 'ap' ? t('irohRelayAp') : mode === 'custom' ? t('irohRelayCustom') : t('irohRelayOff')}
        </label>
      ))}
    </div>
    {relayMode === 'custom' && <>
      <div className="daw-list-meta" style={{ marginTop: 8 }}>{t('irohRelayUrl')}</div>
      <input
        className="daw-input"
        style={{ marginTop: 4, width: '100%' }}
        value={relayUrl}
        placeholder={t('irohRelayUrlHint')}
        disabled={irohBusy}
        onChange={event => setRelayUrl(event.target.value)}
      />
    </>}

    <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
      {/* 保存 relay 改动会重启 serve，所以 iroh 正在跑时禁用按钮、要求「先停再改」——
          这是 UX 次序，不是判据 0 的 403（settings 已豁免，cloudflared 在跑也能保存）。 */}
      <button
        className="daw-command"
        disabled={irohBusy || customInvalid || (running && managementLocked)}
        onClick={() => { void saveIrohSettings({ enabled, relayMode, ...(relayMode === 'custom' ? { relayUrl: relayUrl.trim() } : {}) }) }}
      >{t('irohSave')}</button>
      <button
        className="daw-command primary"
        disabled={irohBusy || (running ? false : (!enabled || customInvalid))}
        onClick={() => { if (running) void stopIroh(); else void startIroh() }}
      >{running ? t('irohStop') : t('irohStart')}</button>
    </div>

    {iroh.ticket !== null && (
      <div className="daw-url-row" style={{ marginTop: 10 }}>
        <div className="daw-tunnel-url" style={{ wordBreak: 'break-all' }}>{iroh.ticket}</div>
        <CopyButton text={iroh.ticket} title={t('copyUrl')} copiedText={t('copied')} manualText={t('copyManual')} copyText={copyText} />
      </div>
    )}
  </div>
}
