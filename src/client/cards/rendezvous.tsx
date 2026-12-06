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
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [repoName, setRepoName] = useState('')
  const [token, setToken] = useState('')
  const [privateRepo, setPrivateRepo] = useState(false)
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

  function run(action: () => Promise<RendezvousStatus>): void {
    setBusy(true)
    void action().then(next => { setStatus(next); setPassword('') }).catch(setError).finally(() => setBusy(false))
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
      {status.passwordLogin && <label className="daw-field"><span>{t('rendezvousAccount')}</span>
        <input className="daw-input" value={username} autoComplete="username" spellCheck={false} disabled={busy} onChange={event => setUsername(event.target.value)} />
      </label>}
      {status.passwordLogin && <label className="daw-field"><span>{t('rendezvousPassword')}</span>
        <input className="daw-input" type="password" value={password} autoComplete="current-password" disabled={busy} onChange={event => setPassword(event.target.value)} />
      </label>}
      <label className="daw-field"><span>{t('rendezvousRepoLabel')}</span>
        <input className="daw-input" value={repoName} spellCheck={false} disabled={busy} onChange={event => setRepoName(event.target.value)} />
      </label>
      <label className="daw-check" style={{ marginTop: 4 }}>
        <input type="checkbox" checked={privateRepo} disabled={busy} onChange={event => setPrivateRepo(event.target.checked)} /> {t('rendezvousPrivateRepo')}
      </label>
      {status.passwordLogin && <button
        className="daw-command primary"
        disabled={busy || username.trim() === '' || password === ''}
        onClick={() => run(() => api.rendezvousLogin(username.trim(), password, repoName.trim() === '' ? undefined : repoName.trim(), privateRepo))}
      >{t('rendezvousLogin')}</button>}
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
