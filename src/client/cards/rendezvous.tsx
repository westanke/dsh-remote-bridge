/**
 * 「会合服务」分区：把当前地址加密上报到 Gitee，手机扫码后自动跟随。
 *
 * 放在隧道卡里而不是单开一张卡：它的用户故事就是「隧道换了域名不想再发短码」，
 * 与隧道共用同一个心智位置。它也刻意**不**受 `managementLocked` 限制 ——
 * 隧道运行正是要上报公网地址的时刻，服务端已把 status/enable/publish 三条豁免
 * 判据 0（登录与退出不豁免，凭据面不在这条通道里开）。
 */
import { useEffect, useState } from 'react'
import QRCode from 'qrcode/lib/browser'
import type { RendezvousStatus } from '../api.ts'
import { useWorkspaceI18n } from '../i18n.tsx'
import { useCards } from './context.ts'

export function RendezvousSection(): JSX.Element {
  const { t } = useWorkspaceI18n()
  const { api, setError } = useCards()
  const [status, setStatus] = useState<RendezvousStatus | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [oauthPending, setOauthPending] = useState(false)
  const [repoName, setRepoName] = useState('')
  const [token, setToken] = useState('')
  const [privateRepo, setPrivateRepo] = useState(true)
  const [qrImage, setQrImage] = useState<string | undefined>(undefined)

  useEffect(() => {
    let alive = true
    void api.rendezvousStatus().then(next => { if (alive) setStatus(next) }).catch(() => {})
    return () => { alive = false }
  }, [api])

  useEffect(() => {
    const text = status?.code
    if (text === undefined || text === null) { setQrImage(undefined); return }
    let alive = true
    void QRCode.toDataURL(text, { margin: 1, width: 200 })
      .then(url => { if (alive) setQrImage(url) })
      .catch(() => { if (alive) setQrImage(undefined) })
    return () => { alive = false }
  }, [status?.code])

  // 浏览器授权是异步的：回调在另一个窗口完成，这里轮询到 login 出现为止。
  useEffect(() => {
    if (!oauthPending) return
    let alive = true
    let tries = 0
    const timer = setInterval(() => {
      tries += 1
      void api.rendezvousStatus().then(next => {
        if (!alive) return
        if (next.login !== '') { setStatus(next); setOauthPending(false) } else if (tries >= 75) { setOauthPending(false) }
      }).catch(() => { if (alive && tries >= 75) setOauthPending(false) })
    }, 2000)
    return () => { alive = false; clearInterval(timer) }
  }, [oauthPending, api])

  function run(action: () => Promise<RendezvousStatus>): void {
    setBusy(true)
    void action().then(next => { setStatus(next) }).catch(setError).finally(() => setBusy(false))
  }

  function startOauth(): void {
    const params = new URLSearchParams()
    if (repoName.trim() !== '') params.set('repo', repoName.trim())
    if (privateRepo) params.set('private', '1')
    const suffix = params.toString() === '' ? '' : `?${params.toString()}`
    const opened = window.open(`${api.manageBase}/rendezvous/oauth/start${suffix}`, '_blank')
    if (opened === null) { setError(t('rendezvousOauthBlocked')); return }
    setOauthPending(true)
  }

  const loggedIn = status !== undefined && status.login !== ''

  return <div className="daw-tunnel" style={{ marginTop: 14 }}>
    <div className="daw-tunnel-head">
      <span><strong>{t('rendezvousTitle')}</strong></span>
      {status !== undefined && <span className={`daw-pill${status.enabled ? ' on' : ''}`}>{status.enabled ? t('rendezvousEnable') : t('rendezvousDisable')}</span>}
    </div>
    <div className="daw-list-meta" style={{ marginTop: 4 }}>{t('rendezvousHint')}</div>
    {status !== undefined && !status.passwordLogin && <div className="daw-warning" role="alert" style={{ marginTop: 8 }}>{t('rendezvousUnavailable')}</div>}
    {status?.lastError !== undefined && status?.lastError !== null && <div className="daw-warning" role="alert" style={{ marginTop: 8 }}>{t('rendezvousError', { message: status.lastError })}</div>}

    {status?.available === true && !loggedIn && <div style={{ marginTop: 10 }}>
      <label className="daw-field"><span>{t('rendezvousRepoLabel')}</span>
        <input className="daw-input" value={repoName} spellCheck={false} disabled={busy || oauthPending} onChange={event => setRepoName(event.target.value)} />
      </label>
      <label className="daw-check" style={{ marginTop: 4 }}>
        <input type="checkbox" checked={privateRepo} disabled={busy || oauthPending} onChange={event => setPrivateRepo(event.target.checked)} /> {t('rendezvousPrivateRepo')}
      </label>
      {status.oauthLogin && <button
        className="daw-command primary"
        style={{ marginTop: 8 }}
        disabled={busy || oauthPending}
        onClick={startOauth}
      >{oauthPending ? t('rendezvousOauthPending') : t('rendezvousOauthLogin')}</button>}
      {status.oauthLogin && status.oauthRedirect !== undefined && <div className="daw-list-meta" style={{ marginTop: 6 }}>
        {t('rendezvousRedirectHint')}<br />
        <code style={{ userSelect: 'all', wordBreak: 'break-all' }}>{status.oauthRedirect}</code>
      </div>}
      <details style={{ marginTop: 10 }}>
        <summary className="daw-list-meta" style={{ cursor: 'pointer' }}>{t('rendezvousAdvancedToken')}</summary>
        <label className="daw-field" style={{ marginTop: 8 }}><span>{t('rendezvousTokenLabel')}</span>
          <input className="daw-input" type="password" value={token} spellCheck={false} disabled={busy} onChange={event => setToken(event.target.value)} />
        </label>
        <div className="daw-list-meta" style={{ marginTop: 4 }}>{t('rendezvousTokenHint')}</div>
        <button
          className="daw-command"
          style={{ marginTop: 8 }}
          disabled={busy || token.trim() === ''}
          onClick={() => run(() => api.rendezvousTokenLogin(token.trim(), repoName.trim() === '' ? undefined : repoName.trim(), privateRepo))}
        >{t('rendezvousTokenLogin')}</button>
      </details>
    </div>}

    {loggedIn && status !== undefined && <div style={{ marginTop: 10 }}>
      <div className="daw-list-meta">{t('rendezvousLoggedIn', { login: status.login })}{status.privateRepo ? ' · private' : ' · public'}</div>
      {status.rawUrl !== null && <div className="daw-url-row" style={{ marginTop: 6 }}><div className="daw-tunnel-url">{status.rawUrl}</div></div>}
      {status.code !== null && <div style={{ marginTop: 10 }}>
        <div className="daw-list-meta">{t('rendezvousCodeLabel')}</div>
        <textarea className="daw-input" readOnly rows={3} value={status.code} style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }} />
        <div className="daw-list-meta">{t('rendezvousCodeExpires', { time: new Date(status.codeExpiresAt).toLocaleString() })}</div>
      </div>}
      {status.codeExpired && <div className="daw-warning" role="alert" style={{ marginTop: 8 }}>{t('rendezvousCodeExpired')}</div>}
      {qrImage !== undefined && <div style={{ marginTop: 10, textAlign: 'center' }}>
        <img src={qrImage} alt={t('rendezvousTitle')} width={200} height={200} />
        <div className="daw-list-meta">{t('rendezvousQrHint')}</div>
      </div>}
      <div className="daw-list-meta" style={{ marginTop: 6 }}>
        {status.lastPublishedAt > 0 ? t('rendezvousPublishedAt', { time: new Date(status.lastPublishedAt).toLocaleString() }) : t('rendezvousNeverPublished')}
        {' · '}{t('rendezvousSeq', { seq: status.seq })}
      </div>
      <div className="daw-inline-command" style={{ marginTop: 8 }}>
        <button className="daw-command" disabled={busy} onClick={() => run(() => api.rendezvousSetEnabled(!status.enabled))}>{status.enabled ? t('rendezvousDisable') : t('rendezvousEnable')}</button>
        <button className="daw-command" disabled={busy} onClick={() => run(() => api.rendezvousPublish())}>{t('rendezvousPublishNow')}</button>
        <button className="daw-command" disabled={busy} onClick={() => run(() => api.rendezvousRegenerateCode())}>{t('rendezvousRegenerateCode')}</button>
        <button className="daw-command" disabled={busy} onClick={() => run(() => api.rendezvousLogout())}>{t('rendezvousLogout')}</button>
      </div>
    </div>}
  </div>
}
