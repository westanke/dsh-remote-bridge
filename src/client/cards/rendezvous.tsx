/**
 * 「会合服务」分区：把当前地址加密上报到 Gitee，手机扫码后自动跟随。
 *
 * 放在隧道卡里而不是单开一张卡：它的用户故事就是「隧道换了域名不想再发短码」，
 * 与隧道共用同一个心智位置。它也刻意**不**受 `managementLocked` 限制 ——
 * 隧道运行正是要上报公网地址的时刻，服务端已把整张卡片用到的路径（状态、保存 OAuth
 * 应用、登录、令牌登录、退出、开关、发布、重新生成码、OAuth start/callback）全部豁免
 * 判据 0；判据 1/2/3 照旧，真实隧道/反代流量仍被拒。
 */
import { useEffect, useState } from 'react'
import type { RendezvousStatus } from '../api.ts'
import { useWorkspaceI18n } from '../i18n.tsx'
import { useCards } from './context.ts'

export function RendezvousSection(): JSX.Element {
  const { t } = useWorkspaceI18n()
  const { api, setError } = useCards()
  const [status, setStatus] = useState<RendezvousStatus | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [oauthPending, setOauthPending] = useState(false)
  const [token, setToken] = useState('')
  const [tokenPlatform, setTokenPlatform] = useState<'gitee' | 'github' | 'atomgit'>('gitee')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [redirectUri, setRedirectUri] = useState('')

  useEffect(() => {
    let alive = true
    void api.rendezvousStatus().then(next => {
      if (!alive) return
      setStatus(next)
      setClientId(previous => previous === '' ? next.oauthClientId : previous)
      setRedirectUri(previous => previous === '' ? next.oauthRedirect : previous)
    }).catch(() => {})
    return () => { alive = false }
  }, [api])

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
    const opened = window.open(`${api.manageBase}/rendezvous/oauth/start`, '_blank')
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
      <div className="daw-list-meta" style={{ marginTop: 2 }}>{t('rendezvousFixedRepo')}</div>
      {/* 令牌登录置顶（用户 2026-12-16 定）：三平台都能用，OAuth 应用只 Gitee 用，退到下面。 */}
      <div style={{ marginTop: 10 }}>
        <div className="daw-list-meta"><strong>{t('rendezvousTokenLogin')}</strong></div>
        <label className="daw-field" style={{ marginTop: 6 }}><span>{t('rendezvousTokenPlatform')}</span>
          <select className="daw-input" value={tokenPlatform} onChange={event => setTokenPlatform(event.target.value as 'gitee' | 'github' | 'atomgit')}>
            <option value="gitee">Gitee</option>
            <option value="github">GitHub</option>
            <option value="atomgit">AtomGit</option>
          </select>
        </label>
        <label className="daw-field" style={{ marginTop: 6 }}><span>{t('rendezvousTokenLabel')}</span>
          <input className="daw-input" type="password" value={token} spellCheck={false} disabled={busy} onChange={event => setToken(event.target.value)} />
        </label>
        <div className="daw-list-meta" style={{ marginTop: 4 }}>
          {tokenPlatform === 'github' ? t('rendezvousTokenHintGithub') : tokenPlatform === 'atomgit' ? t('rendezvousTokenHintAtomgit') : t('rendezvousTokenHint')}
        </div>
        {tokenPlatform !== 'gitee' && <div className="daw-list-meta" style={{ marginTop: 4 }}>{t('rendezvousPlatformNote')}</div>}
        <button
          className="daw-command primary"
          style={{ marginTop: 8 }}
          disabled={busy || token.trim() === ''}
          onClick={() => run(() => api.rendezvousTokenLogin(token.trim(), tokenPlatform))}
        >{t('rendezvousTokenLogin')}</button>
      </div>
      <div style={{ marginTop: 14 }}>
        <div className="daw-list-meta"><strong>{t('rendezvousOauthTitle')}</strong></div>
        <label className="daw-field" style={{ marginTop: 6 }}><span>{t('rendezvousOauthClientId')}</span>
          <input className="daw-input" value={clientId} spellCheck={false} disabled={busy || oauthPending} onChange={event => setClientId(event.target.value)} />
        </label>
        <label className="daw-field" style={{ marginTop: 6 }}><span>{t('rendezvousOauthSecret')}</span>
          <input className="daw-input" type="password" value={clientSecret} spellCheck={false} disabled={busy || oauthPending} onChange={event => setClientSecret(event.target.value)} placeholder={status.oauthClientId === '' ? '' : '已保存，留空则不修改'} />
        </label>
        <label className="daw-field" style={{ marginTop: 6 }}><span>{t('rendezvousOauthRedirect')}</span>
          <input className="daw-input" value={redirectUri} spellCheck={false} disabled={busy || oauthPending} onChange={event => setRedirectUri(event.target.value)} />
        </label>
        <button
          className="daw-command"
          style={{ marginTop: 8 }}
          disabled={busy || oauthPending || clientId.trim() === '' || redirectUri.trim() === '' || (clientSecret.trim() === '' && status.oauthClientId === '')}
          onClick={() => run(() => api.rendezvousSaveOauthApp(clientId.trim(), clientSecret.trim(), redirectUri.trim()))}
        >{t('rendezvousOauthSave')}</button>
      </div>
      {status.oauthLogin && <button
        className="daw-command primary"
        style={{ marginTop: 12 }}
        disabled={busy || oauthPending}
        onClick={startOauth}
      >{oauthPending ? t('rendezvousOauthPending') : t('rendezvousOauthLogin')}</button>}
      {status.oauthLogin && status.oauthRedirect !== '' && <div className="daw-list-meta" style={{ marginTop: 6 }}>
        {t('rendezvousRedirectHint')}<br />
        <code style={{ userSelect: 'all', wordBreak: 'break-all' }}>{status.oauthRedirect}</code>
      </div>}
    </div>}

    {loggedIn && status !== undefined && <div style={{ marginTop: 10 }}>
      <div className="daw-list-meta">{t('rendezvousLoggedIn', { login: status.login })}{status.privateRepo ? ' · private' : ' · public'}</div>
      {status.rawUrl !== null && <div className="daw-url-row" style={{ marginTop: 6 }}><div className="daw-tunnel-url">{status.rawUrl}</div></div>}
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
