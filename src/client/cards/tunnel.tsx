/**
 * 「公网服务」卡：会合服务 + Cloudflare Quick Tunnel + iroh —— 三条出门通道。
 *
 * ## 为什么从 `remote` 里拆出来
 *
 * 拆之前这张卡挤在「远程访问」卡的末尾，一共 123 行里它占 37 行，语义却是两件事：
 * 前者是「在本机开个口子」（绑 IP/端口 + 配对码），后者是「把机器搬到外网」。
 * 用户看到同一个卡里既绑端口又开隧道，会以为隧道是远程访问的一个开关 ——
 * 它不是，它是**独立的一条通道**，与「远程访问已启用」和「选择权限」并列。
 *
 * ## 状态为什么住在 `AdminPanel` 而不是这里
 *
 * 这张卡用到的 `tunnel` / `tunnelBusy` / `activity` / `createTunnel` / `stopTunnel`
 * 有一半要供主壳算 `managementLocked`（隧道运行 ⇒ 仅远程访问/根目录/设备等未豁免写操作 403；
 * 会合与三条隧道设置始终可操作），另一半还要被 `remote` 卡的「一键开隧道并出令牌」按钮消费。
 * 状态搬进这个文件，主壳就没有依据去禁用别的卡片了。所以它们经 `context.ts` 下发。
 *
 * ## 必须保住的一处判据
 *
 * 「开启」与「停止」都**不能**被 `roots.length === 0` 锁死。别的隧道运行时管理面
 * 判据 0 关门、`status`/`roots` 可能刷新失败为空；此时用户按指定再开一条 Cloudflare
 * 是正常诉求（issue IL46RQ）。服务端 `buildConfigText` 在 rootIds 缺省时用全部授权根，
 * UI 不强求 roots 不改变出码语义。
 */
import { useWorkspaceI18n } from '../i18n.tsx'
import { IrohSection } from './iroh.tsx'
import { DevBridgeSection } from './devbridge.tsx'
import { RendezvousSection } from './rendezvous.tsx'
import { useCards } from './context.ts'
import { ConfigTextPanel, CopyButton } from './shared.tsx'
import { SettingsCard, tabDescKey, tabLabelKey } from './shell.tsx'

export function TunnelCard(props: { open: boolean; onToggle(): void }): JSX.Element {
  const { t } = useWorkspaceI18n()
  const { tunnel, tunnelBusy, activity, copyText, createTunnel, stopTunnel, configText, generateConfigForUrl, configTextBusy, setError } = useCards()
  // 勾选状态 = 「用户选了开启」或「进程确实在跑」。后者兜住升级前的存量：
  // 旧版本起的隧道没有 enabled 偏好，只看 enabled 会显示成未勾选且没有停止入口。
  const cloudflareOn = tunnel?.running === true || tunnel?.enabled === true

  return <SettingsCard
    tab="tunnel"
    nameKey={tabLabelKey('tunnel')}
    descKey={tabDescKey('tunnel')}
    open={props.open}
    onToggle={props.onToggle}
  >
    {/* 顺序是用户定的：会合服务（总开关）→ Cloudflare 隧道 → iroh 隧道。
        会合服务排最前，因为它决定「这些地址要不要让手机自动跟上」；两条隧道是它上报的素材。 */}
    <RendezvousSection />
    {/* Cloudflare 隧道分区：公网连入的兜底通道。 */}
    <div className="daw-tunnel">
      <div className="daw-tunnel-head">
        <span><strong>{t('tunnelTitle')}</strong></span>
        <span className={`daw-pill${tunnel?.running ? ' on' : ''}`}>{tunnel?.running ? t('tunnelRunning') : t('tunnelStopped')}</span>
      </div>
      {tunnel?.errorKey !== undefined && <div className="daw-warning" role="alert">{t(tunnel.errorKey, tunnel.errorParams ?? {})}</div>}
      {tunnel?.errorKey === undefined && tunnel?.error !== undefined && <div className="daw-warning" role="alert">{tunnel.error}</div>}
      {/* 限流（拿到 Retry-After）后展示下次可重试的本地时间，到点桥会自动重试一次（issue IL479C）。 */}
      {tunnel?.nextRetryAt !== undefined && (
        <div className="daw-list-meta" style={{ marginTop: 6 }}>
          {t('tunnelNextRetry', { time: new Date(tunnel.nextRetryAt).toLocaleTimeString() })}
        </div>
      )}
      {tunnel?.url !== undefined && tunnel.url !== null && (
        <div className="daw-url-row">
          <div className="daw-tunnel-url">{tunnel.url}</div>
          <CopyButton text={tunnel.url} title={t('copyUrl')} copiedText={t('copied')} manualText={t('copyManual')} copyText={copyText} />
        </div>
      )}
      {/* 「是否开启」的勾选框：勾选即启动、取消即停止（用户口径「选择那个开启就默认要启动那个」）。
          勾选状态读服务端落盘的 enabled，不读本地草稿 —— 中途取消安全确认时它自己弹回未勾选。

          开启与停止都不能被 roots.length===0 锁死：别的隧道运行时管理面判据 0 关门、
          `/manage/status` 403（敏感端点，不豁免），roots 刷新为空；若此时 Cloudflare
          勾选框被禁用，用户就无法在已有隧道时按指定再开一条（issue IL46RQ）。
          服务端 `buildConfigText` 在 rootIds 缺省时用全部授权根，所以 UI 不强求 roots
          不会改变出码语义；豁免的只是判据 0，判据 1/2/3 照旧挡公网隧道流量。

          **为什么开启必须带 thenGenConfig**：配置码只能在 `cloudflare/create` 那一次请求里
          搭车生成（服务端在拿到地址后立即 buildConfigText）。隧道一旦跑起来，管理面判据 0
          （`TUNNEL_MODE_ADMIN_DISABLED`）会把 `/manage/config/text` 一律挡成 403 —— 也就是说
          「先开隧道、再想办法生成配置」这条路径**在服务端不存在**。 */}
      <label className="daw-check" style={{ marginTop: 10 }}>
        <input
          type="checkbox"
          checked={cloudflareOn}
          disabled={tunnelBusy}
          onChange={event => { if (event.target.checked) void createTunnel({ thenGenConfig: true }); else void stopTunnel() }}
        />
        {t('tunnelEnable')}
      </label>
      <div className="daw-list-meta">{t('tunnelEnableDesc')}</div>
      {activity !== undefined && (
        <div className="daw-tunnel-progress" style={{ marginTop: 10 }}>
          <div className="daw-progress-track">
            {/* percent=null：不确定进度，铺流动高光而不是假装恒定 30%（UI-08）。 */}
            <div
              className={`daw-progress-fill${activity.percent === null ? ' indeterminate' : ''}`}
              style={activity.percent === null ? undefined : { width: `${activity.percent}%` }}
            />
          </div>
          <div className="daw-list-meta" style={{ marginTop: 4 }}>
            {activity.labelKey === '' ? '' : t(activity.labelKey, activity.labelParams ?? {})}
          </div>
        </div>
      )}
    </div>
    {/*
      「用隧道地址生成配置」：慢机器上 `create` 可能在 12s 窗口内抓不到域名，此时服务端
      只回了 state、没有搭车返回 configText，而 `tunnelUrlPending` 的文案已经把用户指到了
      这个按钮上 —— 但它此前**在任何卡片里都不存在**（`generateConfigForUrl` 只在主壳定义、
      没有任何 UI 触发），于是「点了开启、却没拿到码」之后用户没有任何出路。

      注意它**只在隧道已运行且拿到地址时出现**：隧道没跑时没有 baseUrl 可用，而这个动作
      在隧道期间会打到管理面判据 0（403）—— 所以它是「卡在待出地址」这一态的唯一补救，
      而不是常规路径。
    */}
    {tunnel?.running === true && tunnel.url != null && (
      <button
        className="daw-command"
        style={{ marginTop: 10 }}
        disabled={configTextBusy}
        onClick={() => { void generateConfigForUrl(tunnel.url!, 'tunnelConfigAuto').catch(setError) }}
      >{t('tunnelGenConfigByUrl')}</button>
    )}
    {/* 配置文本在这里也渲染一次：用户是在**这张卡**点「开启云隧道」的，码生成后若只在
        remote 卡显示，而 remote 卡此刻是收起的，用户就会以为「点了没反应」。
        同一份 `configText` 经 context 下发，两处都是同一个值。 */}
    {configText !== undefined && <ConfigTextPanel result={configText} />}
    <IrohSection />
    <DevBridgeSection />
  </SettingsCard>
}
