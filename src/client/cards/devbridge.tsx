/**
 * DevBridge 隧道分区（第三个公网入口），嵌在「公网服务」卡里。
 *
 * 与 iroh 同形：它是 Cloudflare 旁边的第三条通道，不另开主卡（卡片数契约不变）。
 * 差异是凭据：面板收一次 API Key，落 0600 设置文件；未登录时桥用 Key 自动登录，
 * 之后状态帧只回脱敏串，完整 Key 不进日志、审计和会合载荷。
 */
import { useEffect, useState } from 'react'
import { useWorkspaceI18n } from '../i18n.tsx'
import type { DevBridgeSettings } from '../api.ts'
import { useCards } from './context.ts'

/** 华为云 DevBridge 场景的 API Key 管理页；面板直接给入口，省得用户翻文档。 */
const API_KEY_CONSOLE_URL = 'https://devstation.connect.huaweicloud.com/space/devbridge?tab=apikey'

export function DevBridgeSection(): JSX.Element {
  const { t } = useWorkspaceI18n()
  const {
    devbridge, devbridgeBusy, saveDevbridgeSettings, startDevbridge, stopDevbridge,
  } = useCards()
  const [enabled, setEnabled] = useState<boolean>(devbridge?.enabled ?? false)
  const [tunnelName, setTunnelName] = useState<string>(devbridge?.tunnelName ?? '')
  const [expiration, setExpiration] = useState<number>(devbridge?.expirationHours ?? 24)
  // 完整 Key 不从服务端回读（状态面只有脱敏串）；输入框提交成功后立刻清空。
  const [apiKey, setApiKey] = useState<string>('')

  useEffect(() => {
    if (devbridge === undefined) return
    setEnabled(devbridge.enabled)
    setTunnelName(devbridge.tunnelName)
    setExpiration(devbridge.expirationHours)
  }, [devbridge?.enabled, devbridge?.tunnelName, devbridge?.expirationHours])

  if (devbridge === undefined) return <></>
  const running = devbridge.running === true
  const hoursInvalid = !Number.isInteger(expiration) || expiration < 1 || expiration > 720

  const toggleEnabled = async (next: boolean): Promise<void> => {
    setEnabled(next)
    if (next) {
      if (!await saveDevbridgeSettings({ enabled: true })) { setEnabled(false); return }
      if (!running && !await startDevbridge()) {
        setEnabled(false)
        await saveDevbridgeSettings({ enabled: false })
      }
    } else {
      if (running) await stopDevbridge()
      if (!await saveDevbridgeSettings({ enabled: false })) setEnabled(true)
    }
  }

  const save = (): void => {
    void saveDevbridgeSettings({
      enabled,
      tunnelName: tunnelName.trim().slice(0, 80),
      expirationHours: hoursInvalid ? 24 : expiration,
      ...(apiKey.trim() === '' ? {} : { apiKey: apiKey.trim() }),
    }).then(ok => { if (ok) setApiKey('') })
  }

  return <div className="daw-tunnel" style={{ marginTop: 18 }}>
    <div className="daw-tunnel-head">
      <span><strong>{t('devbridgeTitle')}</strong></span>
      <span className={`daw-pill${running ? ' on' : ''}`}>{running ? t('devbridgeRunning') : t('devbridgeStopped')}</span>
    </div>
    {devbridge.errorKey !== undefined && <div className="daw-warning" role="alert">
      {t(devbridge.errorKey, devbridge.errorParams ?? {})}
    </div>}
    {devbridge.errorKey === undefined && devbridge.error !== undefined && <div className="daw-warning" role="alert">{devbridge.error}</div>}

    <label className="daw-check" style={{ marginTop: 8 }}>
      <input type="checkbox" checked={enabled} disabled={devbridgeBusy || hoursInvalid} onChange={event => { void toggleEnabled(event.target.checked) }} />
      {t('devbridgeEnable')}
    </label>
    <div className="daw-list-meta">{t('devbridgeEnableDesc')}</div>
    <div className="daw-list-meta" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{t('devbridgeLoginHint')}</div>

    <div className="daw-list-meta" style={{ marginTop: 8 }}>{t('devbridgeApiKey')}</div>
    <input
      className="daw-input"
      style={{ marginTop: 4, width: '100%' }}
      type="password"
      autoComplete="off"
      value={apiKey}
      placeholder={devbridge.apiKeyConfigured
        ? t('devbridgeApiKeyConfigured', { masked: devbridge.apiKeyMasked })
        : t('devbridgeApiKeyHint')}
      disabled={devbridgeBusy}
      onChange={event => setApiKey(event.target.value)}
    />
    <div className="daw-list-meta" style={{ marginTop: 4 }}>
      <a className="daw-qr-url" href={API_KEY_CONSOLE_URL} target="_blank" rel="noreferrer">
        {t('devbridgeApiKeyLink')}
      </a>
    </div>

    <div className="daw-list-meta" style={{ marginTop: 8 }}>{t('devbridgeTunnelName')}</div>
    <input
      className="daw-input"
      style={{ marginTop: 4, width: '100%' }}
      value={tunnelName}
      placeholder={t('devbridgeTunnelNameHint')}
      disabled={devbridgeBusy}
      onChange={event => setTunnelName(event.target.value)}
    />
    <div className="daw-list-meta" style={{ marginTop: 8 }}>{t('devbridgeExpiration')}</div>
    <input
      className="daw-input"
      style={{ marginTop: 4, width: 120 }}
      type="number"
      min={1}
      max={720}
      value={expiration}
      disabled={devbridgeBusy}
      onChange={event => setExpiration(Number(event.target.value))}
    />

    {devbridge.url !== null && <div className="daw-list-meta" style={{ marginTop: 8, wordBreak: 'break-all' }}>
      {t('devbridgeUrl')}: {devbridge.url}
    </div>}

    <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
      <button
        className="daw-command"
        disabled={devbridgeBusy || hoursInvalid}
        onClick={save}
      >{t('devbridgeSave')}</button>
      <button
        className="daw-command primary"
        disabled={devbridgeBusy || (running ? false : (!enabled || hoursInvalid))}
        onClick={() => { if (running) void stopDevbridge(); else void startDevbridge() }}
      >{running ? t('devbridgeStop') : t('devbridgeStart')}</button>
    </div>
  </div>
}
