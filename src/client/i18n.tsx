import { Languages } from 'lucide-react'
import { useCallback, useSyncExternalStore } from 'react'

export type WorkspaceLocale = 'zh-CN' | 'en'

const STORAGE_KEY = 'dsh-workspace-locale'

const zh = {
  appName: 'DSH 文件工作区',
  files: '文件',
  openWorkspace: '打开文件工作区',
  panelNav: '面板导航',
  workspaceTab: '工作区',
  switchLanguage: '切换到 English',
  workspaceAria: 'DSH 文件工作区',
  authorizedRoot: '授权根目录',
  noAuthorizedRoots: '暂无授权根目录',
  newFile: '新建文件',
  newFolder: '新建文件夹',
  upload: '上传',
  renameMove: '重命名或移动',
  moveTrash: '移入回收站',
  refresh: '刷新',
  workspaceSettings: '工作区设置',
  // The plugin's settings, as seen from the DSH settings page. Renamed from 「工作区设置」 in 2.0.5:
  // the panel holds pairing, device permissions and the app download — the file workspace is not in
  // it, so 「工作区」 named the wrong thing. `workspaceSettings` above stays for the standalone
  // `/dsh-workspace` page, which really is the file workspace.
  phoneSettings: '手机设置',
  phoneSettingsHint: '管理这台机器的手机访问：配对、权限、回收站与客户端下载。',
  appDownloadTitle: '下载客户端',
  appDownloadHint: '用手机扫码打开下载页；也可以直接点击地址，或手动输入。',
  appDownloadClientsHint: '手机客户端 dsh-Chat；它连的是这个桥。',
  appDownloadQrAlt: '{client} · {site} 下载页二维码',
  fileTree: '文件树',
  addRootHint: '请先在工作区设置中添加授权根目录。',
  root: '根目录',
  selectFile: '请选择文件',
  download: '下载',
  save: '保存',
  chooseFile: '请从文件树中选择普通文件。',
  binaryFile: '二进制文件',
  binaryDisabled: '不提供预览，请下载或替换该文件。',
  unsavedChanges: '有未保存的更改',
  ready: '就绪',
  metadataOnly: '链接和特殊文件仅显示元数据',
  loadingFile: '正在加载文件',
  binarySize: '{size} 二进制文件',
  utf8Size: '{size} UTF-8',
  loadFailed: '加载失败',
  saving: '正在保存',
  savedSize: '已保存 {size}',
  conflict: '保存冲突：请重新加载后再保存',
  saveFailed: '保存失败',
  renamed: '已重命名',
  created: '已创建',
  trashConfirm: '确定将“{path}”移入插件回收站吗？',
  movedTrash: '已移入回收站',
  uploaded: '已上传 {name}',
  loading: '正在加载…',
  renameEntry: '重命名条目',
  cancel: '取消',
  apply: '应用',
  close: '关闭',
  rootsTab: '根目录',
  remoteTab: '远程访问',
  tunnelTab: '公网服务',
  devicesTab: '设备与安装',
  auditTab: '审计',
  // 折叠卡片头部的描述行：每张卡片一句，取代旧的内联 <h3> 标题。
  rootsTabDesc: '授权手机访问这台机器上的哪些目录。新增、命名、移除都在这里。',
  remoteTabDesc: '绑定 IP 与端口、开关远程访问、生成配对码与配置文本。',
  tunnelTabDesc: '会合服务 + 两条公网通道：手机自动跟随地址，Cloudflare 与 iroh 各由你决定开不开。',
  devicesTabDesc: '已配对设备的权限与吊销，以及客户端下载入口。',
  devicesInstallTitle: '安装客户端',
  auditTabDesc: '最近的操作记录：谁、在什么时间、动了哪个路径。',
  // 「高级设置」组：里面每个分区在主列表都不显示，但功能照旧 —— 点开就能改。
  advancedGroupTitle: '高级设置',
  advancedGroupDesc: '平时用不到的几项，收在这里，功能与主列表一致。',
  imageTitle: '识图路径',
  imageSaved: '识图路径已保存',
  authorizedRoots: '授权根目录',
  absolutePath: '绝对目录路径',
  displayLabel: '显示名称',
  addRoot: '添加根目录',
  removeRoot: '移除根目录',
  // 内置根（插件自动登记的 DSH 工作区）：显示出来、可以访问，但不给删。
  builtinRootBadge: '默认',
  builtinRootHint: '默认目录 · 不可删除',
  builtinRootNotice: '新加的根目录默认不发给已配对的手机。需要的话，到「设备」里给对应手机勾上这个目录的访问权。',
  errorRootBuiltin: '这是 DSH 当前的工作目录，不能删除。你仍然可以在上面添加别的根目录。',
  // 七个权限码的人话。设备列表和权限勾选都用它，中文界面不再露出 chat.read 这种协议码。
  scopeChatRead: '读聊天',
  scopeChatWrite: '发聊天',
  scopeFilesRead: '读文件',
  scopeFilesWrite: '写文件',
  scopeFilesDelete: '删文件',
  scopeSettingsRead: '读设置',
  scopeSettingsWrite: '改设置',
  noScopes: '没有任何权限',
  // 远程访问那排勾选框：**选权限用**，不是展示。
  // 链路：勾权限 → 生成访问码 → APP 输入码 → 权限随设备落库。
  scopeGrantNotice: '勾选要授予的权限，然后点「启用并创建配对」。APP 输入配对码后，这些权限会跟着设备一起生效。',
  scopeGrantNoticeEmpty: '还没选任何权限。至少勾一项，否则生成的访问码不会带上任何权限。',
  scopeGrantNoticeExisting: '改这里只影响**新生成**的配对码。已在用的设备要改权限，请到「设备」里点对应手机的「权限」。',
  // 配置文本刻意**不**跟随上面勾选：它发出去是给别人扫的，服务端会给一组不含
  // files.delete / settings.write 的最小权限。这是有意的最小权限默认，得说清楚，
  // 否则用户会以为「我勾了删除怎么没生效」。
  remoteAccess: '远程访问',
  addRootBeforeRemote: '至少添加一个授权根目录后，才可以启用远程访问并创建配对码。',
  disableRemote: '关闭远程访问',
  enablePairing: '启用并创建配对',
  newPairingCode: '新建配对码',
  newConfigText: '生成连接短码',
  candidateScopeLabel: '地址范围',
  candidateScopeLan: '局域网',
  candidateScopeWan: '外网 + 虚拟网',
  candidateScopeTun: '隧道 + IPv6',
  candidateScopeAll: '全部地址',
  disableToEditListener: '请先关闭远程访问，再修改监听设置。',
  listenerMismatch: '实际监听 {actual}，与已配置的 {configured} 不一致 —— 通常是端口被占用后的回退。要改绑定地址或端口，先关闭远程访问再改插件配置。',
  // Cloudflare 隧道（公网连入兜底通道）
  tunnelTitle: 'Cloudflare 隧道（公网）',
  tunnelEnable: '启用 Cloudflare 隧道',
  tunnelEnableDesc: '勾选即启动 cloudflared 并生成配置；取消则停止。只有勾选的通道会被会合服务上报。',
  tunnelRunning: '隧道运行中',
  tunnelStopped: '隧道已停止',
  tunnelCreate: '开启云隧道',
  tunnelStop: '停止云隧道',
  tunnelEndpointLabel: '云隧道',
  tunnelGenConfigReady: '生成隧道配置文件',
  // `tunnelUrlPending` 的文案点名要用户点「用隧道地址生成配置」。那个按钮此前不存在，
  // 这里补上它的键，并让两处措辞**逐字一致** —— 否则用户会照着提示找一个不叫这名字的按钮。
  tunnelGenConfigByUrl: '用隧道地址生成配置',
  tunnelGenConfigOff: '隧道未开启',
  // iroh 隧道（实验性第二入口；与 Cloudflare 并列，不是替代）
  irohTitle: 'iroh 隧道（实验性）',
  irohEnable: '启用 iroh 隧道',
  irohEnableDesc: '打开后桥会启动 serve 进程，并在长配置码里附带 ticket；客户端需同样打开 iroh。',
  irohRunning: 'iroh 运行中',
  irohStopped: 'iroh 已停止',
  irohStart: '启动 iroh 并生成配置',
  irohStop: '停止 iroh',
  irohRelayMode: '中继（relay）',
  irohRelayAp: 'n0 亚太（推荐）',
  irohRelayCustom: '自建 relay',
  irohRelayOff: '不用 relay（仅同网段）',
  irohRelayUrl: '自建 relay 地址（必填，https://）',
  irohRelayUrlHint: '例如 https://relay.example.com — 必须是 https，且对端可达。',
  irohSave: '保存设置',
  irohTicket: '端点 ticket',
  irohErrorBinaryMissing: 'iroh-serve 不存在：把二进制造好并放到 {path}，或用环境变量 IROH_SERVE_BIN 指定。',
  irohErrorDownloadFailed: 'iroh-serve 下载失败：三条镜像都没取到可用文件（每条源的原因见下方详情）。',
  irohErrorExited: 'iroh-serve 退出了（code={code}, signal={signal}）。',
  irohErrorTicketTimeout: '等 ticket 超时，检查 serve 进程与 relay 连通性。',
  irohErrorRelayRequired: '自建 relay 必须填 https 地址。',
  irohErrorDisabled: 'iroh 隧道未启用：先打开开关。',
  irohErrorAlreadyRunning: 'iroh 已经在运行，先停止再启动。',
  irohSaved: 'iroh 设置已保存',
  irohStarted: 'iroh 隧道已启动',
  // 会合服务（Gitee 地址上报）
  rendezvousTitle: '会合服务（手机自动跟随地址）',
  rendezvousHint: '开启后把当前可达地址加密写到一个公开 Gitee 仓库；手机扫一次码，隧道换了域名也会自动跟上。仓库里只有密文，密钥只在二维码里。',
  rendezvousUnavailable: '还没有配置 Gitee OAuth 应用（client_id / client_secret），「登录 Gitee」不可用；可在高级里改用私人令牌。',
  rendezvousOauthLogin: '登录 Gitee',
  rendezvousRedirectHint: 'Gitee 应用里登记的回调地址（端口固定，不随 DSH 页面端口变）：',
  rendezvousOauthPending: '等待浏览器授权…',
  rendezvousOauthBlocked: '浏览器拦截了登录窗口，请允许弹窗后重试。',
  rendezvousAdvancedToken: '高级：改用私人令牌登录',
  rendezvousTokenLabel: 'Gitee 私人令牌（不需要 OAuth 应用）',
  rendezvousTokenLogin: '用令牌登录',
  rendezvousTokenHint: '在 Gitee「设置 → 私人令牌」生成，勾选 projects 与 user_info 权限即可。令牌只存在本机。',
  rendezvousPrivateRepo: '建私有仓库（手机端需要自己登录 Gitee 才能读）',
  sceneTitle: '远程连接',
  sceneSubtitle: '手机端通过桥接访问这台电脑',
  sceneOnline: '已在线',
  sceneOffline: '未开启',
  rendezvousOauthTitle: 'Gitee OAuth 应用',
  rendezvousOauthClientId: 'Client ID',
  rendezvousOauthSecret: 'Client Secret',
  rendezvousOauthRedirect: '登记的回调地址（redirect_uri）',
  rendezvousOauthSave: '保存 OAuth 应用',
  rendezvousOauthSaved: 'OAuth 应用已保存',
  rendezvousFixedRepo: '会合仓库固定为私有仓库 dsh-rendezvous，不提供改名（里有自动配对密钥）。',

  rendezvousAccount: 'Gitee 账号（邮箱）',
  rendezvousPassword: '密码（只用于换令牌，不保存）',
  rendezvousLogin: '登录',
  rendezvousLogout: '退出登录',
  rendezvousLoggedIn: '已登录：{login}',
  rendezvousQrHint: '用 dsh-Chat 导入上面的配置码：之后地址变了它自己跟上，不用再发短码。',
  rendezvousCodeLabel: '配置码（DSH1: 文本，客户端粘贴导入）',
  rendezvousCodeExpires: '有效期至 {time}',
  rendezvousCodeExpired: '配置码已过期，点「重新生成配置码」续期（已导入的设备不受影响）。',
  rendezvousRegenerateCode: '重新生成配置码',
  rendezvousEnable: '跟随上报',
  rendezvousDisable: '停止上报',
  rendezvousPublishNow: '立即上报',
  rendezvousNeverPublished: '还没上报过',
  rendezvousPublishedAt: '上次上报 {time}',
  rendezvousSeq: '序号 {seq}',
  rendezvousError: '会合服务出错：{message}',
  tunnelStartConfirm: '开启云隧道会把你设置页里的远程端口经 Cloudflare 暴露到公网，强密码（token）才能挡住乱连。确认开启吗？',
  configTextSecurity: '这行短码只含地址与一次性配对码（10 分钟、用一次就失效），不含设备令牌 —— 但拿到它的人可以在有效期内连上你的电脑，仍然只发给自己。',
  configTextHint: '整行粘进手机 App 的导入框即可：它会拆成候选地址表 + 配对码，自己探活择优（在家走局域网、在外面走隧道）。不用手抄地址。',
  configTextManual: '手工指定地址（可选）',
  configTextManualHint: '留空则由本机自动探测网卡；探测不到、或用的是虚拟网卡时，可在这里填写一个固定地址。',
  configTextManualPlaceholder: 'http://192.168.1.126:3090',
  configTextManualLabel: '手工地址',
  configTextDetected: '已探测到的地址',
  configTextNoEndpoints: '没有探测到可用的非回环 IPv4 地址。请在「手工指定地址」里填写一个地址后重新生成。',
  configTextDevice: '设备名称',
  configTextDeviceNote: '（手机连上来时以此名字登记，之后可在设备列表里改名或吊销）',

  configTextScopes: '配对成功后默认授予非破坏性权限（读写文件、读写会话、读取设置），不含删除文件与修改设置。',
  copy: '复制',
  copied: '已复制',
  copyManual: '无法自动复制：文本已选中，请按 Ctrl/Cmd+C 手动复制。',
  pairedDevices: '已配对设备',
  pluginsTab: '插件',
  pluginsTabDesc: '看装了哪些插件、启用或停用，以及检查更新。',
  pluginsHint: '这里列出这台机器 profile 里装的所有插件。官方插件随 DSH 运行时安装、不能停用；其余可以在这里开关，改完要重启 DSH 才生效。',
  pluginsEmpty: '这个 profile 里没有插件。',
  pluginsUnavailable: '读不到插件清单：{reason}',
  pluginsProblems: '{count} 项需要留意',
  pluginsCheckUpdates: '检查更新',
  pluginsChecking: '正在检查…',
  pluginsEnable: '启用',
  pluginsDisable: '停用',
  pluginsEnabled: '已启用',
  pluginsDisabled: '已停用',
  pluginsToggled: '{name} {state}。',
  pluginsRestartRequired: '改动已写进 profile 的 package.json（原文件已备份）。插件列表只在 DSH 启动时读一次，重启后生效。',
  pluginsStateLoaded: '已加载',
  pluginsStateRuntimeProvided: '运行时自带',
  pluginsStateInstalledNotLoaded: '已安装未启用',
  pluginsStateDeclaredMissing: '声明加载但缺失',
  pluginsUpdateAvailable: '可更新到 {version}',
  pluginsLatest: '已是最新',
  pluginsNoDescription: '这个包没写描述',
  pluginsErrorOfficial: '官方插件随 DSH 运行时安装，不能在这里停用。',
  pluginsErrorNameInvalid: '插件名不合法。',
  pluginsErrorProfileUnknown: '找不到当前 profile 的目录，无法修改插件列表。',
  pluginsErrorManifestUnreadable: '读不懂 profile 的 package.json，为安全起见没有改动它。',
  pluginsErrorNotInstalled: '这个插件没有装进 profile，先安装再启用。',
  restore: '恢复',
  deletePermanently: '永久删除',
  recentAudit: '最近的审计事件',
  event: '事件',
  revoked: '已撤销',
  permissions: '权限',
  revokeDevice: '撤销设备',
  listenerFailed: '监听地址切换失败',
  listenerTimedOut: '监听地址切换超时',
  listenerHostInvalid: '请输入有效的 IPv4 或 IPv6 数值地址。',
  listenerPortInvalid: '端口必须是 1 到 65535 之间的整数。',
  listenerAddressInUse: '该 IP 和端口已被占用，请更换后重试。',
  listenerAddressUnavailable: '无法绑定该 IP；请确认它属于本机网络接口。',
  listenerPermissionDenied: '无法使用该端口：它可能被系统策略保留，或当前进程没有监听权限。',
  connectTitle: '连接 DSH 文件工作区',
  connectDescription: '请输入通过一次性配对交换获取的设备令牌。',
  connect: '连接',
  settings: '设置',
  forgetToken: '忘记设备令牌',
  errorUnauthorized: '认证失败，请检查设备令牌。',
  errorForbidden: '当前设备没有执行此操作的权限。',
  errorRootDenied: '当前设备没有访问该根目录的权限。',
  errorPathInvalid: '文件路径无效或超出授权根目录。',
  errorEtag: '文件已被其他程序修改，请重新加载。',
  errorNotFound: '请求的文件或资源不存在。',
  errorConflict: '目标已存在或当前状态发生冲突。',
  errorRateLimited: '请求过于频繁，请稍后重试。',
  // 管理面拒绝（v2.5.1）。四种原因对用户的可操作含义完全不同，所以各给一句人话 ——
  // 都是一个「去本机操作」的变体，但说法必须对得上各自的成因，否则用户会去错地方。
  errorTunnelModeAdminDisabled: '云隧道正在运行，管理面已停用。请先在本机面板里停止隧道，或直接在本机 WebUI 操作。',
  errorAdminProxyForwarded: '管理面不接受经代理转发的请求。请在本机用 127.0.0.1 或 localhost 直接打开。',
  errorAdminHostNotLoopback: '管理面只在本机回环地址下可用。请用 127.0.0.1 或 localhost 打开本页。',
  errorAdminLoopbackRequired: '此操作只能在本机执行。',
  // —— 云隧道：服务端下发的阶段文案（UI-03，键名与 cloudflared.ts 的 labelKey 一一对应）——
  tunnelStageLocating: '正在定位本机 cloudflared…',
  tunnelStageBinaryFound: '已找到本机二进制，直接复用',
  tunnelStageDownloadGithub: '正在从 GitHub 下载 cloudflared…',
  tunnelStageDownloadDeb: '正在从官方 deb 仓库下载 cloudflared…',
  tunnelStageDownloadProgress: '正在下载 cloudflared… {mb}/{all} MB',
  tunnelStageDownloadUnverified: '镜像源没有可用的校验和，仍在下载但本次不做完整性校验…',
  tunnelStageUnpackDeb: '解包官方 deb 并提取二进制…',
  tunnelStageUnpackTgz: '解包 darwin tgz 并提取二进制…',
  tunnelStageWriteBinary: '写入二进制并赋予执行权限…',
  tunnelStageStarting: '正在启动 cloudflared 隧道…',
  // 隧道错误（errorKey 优先于 error 渲染；细节留在服务端日志，不进响应体）
  tunnelErrorAlreadyRunning: '隧道已经在运行中，请先停止。',
  tunnelErrorDownload: '下载 cloudflared 失败，请检查网络后重试；如需换源可设置 CLOUDFLARED_MIRROR。',
  tunnelErrorExited: 'cloudflared 已退出（code={code}，signal={signal}），未拿到隧道地址。',
  // 隧道按钮交互（本次手术的两位「主病号」）
  tunnelStopConfirm: '停止云隧道后，公网临时地址立即失效，正在经隧道连接的手机会断开。确定停止吗？',
  tunnelStartAndGenConfig: '开启隧道并生成短码',
  tunnelRestartAndGenConfig: '停止后重开隧道并生成短码',
  managementLockedWhileTunnel: '云隧道正在运行，管理面已安全锁定。除停止隧道外的配置暂时不可改，停止隧道后自动恢复。',
  tunnelConfigAuto: '隧道已开启，配置文本已自动生成',
  tunnelUrlPending: '隧道已启动，但暂时还没拿到公网地址，稍等片刻后点「用隧道地址生成配置」即可。',
  copyUrl: '复制地址',
  // 配对码倒计时与复制（UI-10）
  pairingExpiresAt: '配对码有效期约 {minutes} 分钟，请尽快在手机上输入。',
  copyPairing: '复制配对码',
  pairingCreated: '配对码已生成',
  configCreated: '配置文本已生成',
  // 危险操作确认（UI-06：原先一点即发的三处补齐确认）
  revokeConfirm: '吊销后这台手机的令牌立即失效，必须重新配对才能访问。确定吊销「{name}」吗？',
  // 一键清理「N 天没动过」的设备：口径是「最后使用时间」（令牌认证成功即刷新），
  // 从没认证过的设备按创建时间算 —— 否则配好就再没开过的那些会永远清不掉。
  pruneInactiveDays: '清理超过（天）未使用',
  pruneInactiveAction: '清理 {days} 天未使用设备',
  pruneInactiveBusy: '正在清理…',
  pruneInactiveConfirm: '将删除 {days} 天没有使用过的设备（它们需要重新配对才能访问）。最近用过的设备不受影响。继续吗？',
  pruneInactiveDone: '已清理 {count} 台设备',
  pruneInactiveNone: '没有需要清理的设备',
  removeRootConfirm: '移除根目录「{label}」不会删除磁盘上的文件，但所有手机将立刻失去对它的访问权。确定移除吗？',
  disableRemoteConfirm: '关闭远程访问后，所有手机连接立即断开，需要重新启用并配对。确定关闭吗？',
  // 操作成功反馈（UI-07：原先除识图保存外全部静默）
  rootAdded: '根目录已添加',
  rootRemoved: '根目录已移除',
  remoteDisabled: '远程访问已关闭',
  permissionsSaved: '权限已保存',
  deviceRevoked: '设备已吊销',
  tunnelStarted: '云隧道已开启',
  // 停止成功的通知复用状态键 tunnelStopped（「隧道已停止」），不再另立同义键。
  // 审计列表（UI-12）
  auditEmpty: '暂无审计事件',
  auditLoadMore: '加载更多',
  auditLoading: '正在加载…',
  // 设备行（UI-13）
  deviceLastSeen: '最后使用 {time}',
  deviceNeverSeen: '从未连接',
  deviceRename: '改名',
  deviceRenamePlaceholder: '给这台设备起个名字',
  deviceRenameHint: '手动改过的名字不会被自动覆盖',
  deviceNameSaved: '设备名已保存',
  deviceDetectedName: '自动识别',
  // 「授权全部路径」逐设备授权位（2026-12-04）
  deviceAllowAllPaths: '授权全部路径',
  deviceAllowAllPathsHint: '打开后这台设备不再按根目录过滤：整台机器的会话与文件都可见。只影响这一台，随时可关回去',
  deviceAllowAllPathsConfirm: '给「{name}」打开「授权全部路径」？打开后这台手机能看到整台机器上的所有会话与文件，不再受根目录白名单限制。',
  deviceAllowAllPathsOn: '全部路径',
  // 识图灯箱（UI-14）
  imageLoadFailed: '图片加载失败',
  prevImage: '上一张',
  nextImage: '下一张',
  author: '作者 Github@Hakunm',
  version: '当前版本',
} as const

export type MessageKey = keyof typeof zh
type Messages = Record<MessageKey, string>

const en: Messages = {
  appName: 'DSH Workspace',
  files: 'Files',
  openWorkspace: 'Open file workspace',
  panelNav: 'Panel sections',
  workspaceTab: 'Workspace',
  switchLanguage: 'Switch to 中文',
  workspaceAria: 'DSH file workspace',
  authorizedRoot: 'Authorized root',
  noAuthorizedRoots: 'No authorized roots',
  newFile: 'New file',
  newFolder: 'New folder',
  upload: 'Upload',
  renameMove: 'Rename or move',
  moveTrash: 'Move to trash',
  refresh: 'Refresh',
  workspaceSettings: 'Workspace settings',
  // See the Chinese comment: the panel is about phone access, not the file workspace.
  phoneSettings: 'Phone settings',
  phoneSettingsHint: 'Manage phone access to this machine: pairing, permissions and the app download.',
  appDownloadTitle: 'Download the app',
  appDownloadHint: 'Scan with your phone to open the download page, click an address, or type it in.',
  appDownloadClientsHint: 'The mobile client dsh-Chat — it connects to this bridge.',
  appDownloadQrAlt: 'QR code for the {client} {site} download page',
  fileTree: 'File tree',
  addRootHint: 'Add an authorized root from workspace settings.',
  root: 'Root',
  selectFile: 'Select a file',
  download: 'Download',
  save: 'Save',
  chooseFile: 'Choose a regular file from the tree.',
  binaryFile: 'Binary file',
  binaryDisabled: 'Preview is disabled. Download or replace the file instead.',
  unsavedChanges: 'Unsaved changes',
  ready: 'Ready',
  metadataOnly: 'Links and special files are metadata-only',
  loadingFile: 'Loading file',
  binarySize: '{size} binary file',
  utf8Size: '{size} UTF-8',
  loadFailed: 'Load failed',
  saving: 'Saving',
  savedSize: 'Saved {size}',
  conflict: 'Conflict: reload before saving',
  saveFailed: 'Save failed',
  renamed: 'Renamed',
  created: 'Created',
  trashConfirm: 'Move "{path}" to the plugin trash?',
  movedTrash: 'Moved to trash',
  uploaded: 'Uploaded {name}',
  loading: 'Loading…',
  renameEntry: 'Rename entry',
  cancel: 'Cancel',
  apply: 'Apply',
  close: 'Close',
  rootsTab: 'Roots',
  remoteTab: 'Remote',
  tunnelTab: 'Public services',
  devicesTab: 'Devices & install',
  auditTab: 'Audit',
  // Disclosure-card header descriptions, mirroring the zh block above.
  rootsTabDesc: 'Which directories on this machine phones may reach. Add, rename and remove them here.',
  remoteTabDesc: 'Bind address and port, switch remote access on or off, mint pairing codes and config texts.',
  tunnelTabDesc: 'Rendezvous plus two public channels: the phone follows your address, and you decide whether Cloudflare and iroh are on.',
  devicesTabDesc: 'Paired devices, their scopes and revocation — plus client download links.',
  devicesInstallTitle: 'Install the client',
  auditTabDesc: 'Recent activity: who, when, and which path was touched.',
  advancedGroupTitle: 'Advanced settings',
  advancedGroupDesc: 'The few sections nobody opens daily, kept here — every one of them works exactly as it would in the main list.',
  imageTitle: 'Image-reading path',
  imageSaved: 'Image path saved',
  authorizedRoots: 'Authorized roots',
  absolutePath: 'Absolute directory path',
  displayLabel: 'Display label',
  addRoot: 'Add root',
  removeRoot: 'Remove root',
  builtinRootBadge: 'Default',
  builtinRootHint: 'Default directory · cannot be removed',
  builtinRootNotice: 'New roots are not granted to already paired phones by default. To share one, open the Devices card and tick that directory for the phone in question.',
  errorRootBuiltin: 'This is the current DSH working directory, so it cannot be removed. You can still add other roots above.',
  scopeChatRead: 'Read chat',
  scopeChatWrite: 'Send chat',
  scopeFilesRead: 'Read files',
  scopeFilesWrite: 'Write files',
  scopeFilesDelete: 'Delete files',
  scopeSettingsRead: 'Read settings',
  scopeSettingsWrite: 'Change settings',
  noScopes: 'No permissions',
  scopeGrantNotice: 'Tick the permissions to grant, then press "Enable and pair". Once the app enters the pairing code, these scopes take effect with the device.',
  scopeGrantNoticeEmpty: 'No permission selected yet. Tick at least one, otherwise the pairing code will carry no scopes at all.',
  scopeGrantNoticeExisting: 'Changing this only affects new pairing codes. To change an already paired device, open Devices and use its Permissions button.',
  remoteAccess: 'Remote access',
  addRootBeforeRemote: 'Add at least one authorized root before enabling remote access or creating a pairing code.',
  disableRemote: 'Disable remote access',
  enablePairing: 'Enable and create pairing',
  newPairingCode: 'New pairing code',
  newConfigText: 'Generate connection code',
  candidateScopeLabel: 'Address range',
  candidateScopeLan: 'LAN',
  candidateScopeWan: 'WAN + private net',
  candidateScopeTun: 'Tunnel + IPv6',
  candidateScopeAll: 'Every address',
  disableToEditListener: 'Disable remote access before changing the listener settings.',
  listenerMismatch: 'Actually listening on {actual}, which differs from the configured {configured} — usually a fallback after the port was taken. To change the bind address or port, disable remote access first and edit the plugin config.',
  // Cloudflare tunnel (public reachability fallback)
  tunnelTitle: 'Cloudflare tunnel (public)',
  tunnelRunning: 'Tunnel running',
  tunnelStopped: 'Tunnel stopped',
  tunnelEnable: 'Enable Cloudflare tunnel',
  tunnelEnableDesc: 'Checking starts cloudflared and generates the config; unchecking stops it. Rendezvous only reports the channels you enabled.',
  tunnelCreate: 'Start tunnel',
  tunnelStop: 'Stop tunnel',
  tunnelEndpointLabel: 'Cloudflare tunnel',
  tunnelGenConfigReady: 'Generate config file from tunnel',
  tunnelGenConfigByUrl: 'Generate config with tunnel address',
  tunnelGenConfigOff: 'Tunnel not started',
  // iroh tunnel (experimental second entry; parallel to Cloudflare, not a replacement)
  irohTitle: 'iroh tunnel (experimental)',
  irohEnable: 'Enable iroh tunnel',
  irohEnableDesc: 'Starts the serve process and adds a ticket to the long config code. The client must enable iroh too.',
  irohRunning: 'iroh running',
  irohStopped: 'iroh stopped',
  irohStart: 'Start iroh and generate config',
  irohStop: 'Stop iroh',
  irohRelayMode: 'Relay',
  irohRelayAp: 'n0 Asia-Pacific (recommended)',
  irohRelayCustom: 'Self-hosted relay',
  irohRelayOff: 'No relay (same network only)',
  irohRelayUrl: 'Self-hosted relay URL (required, https://)',
  irohRelayUrlHint: 'e.g. https://relay.example.com — must be https and reachable.',
  irohSave: 'Save settings',
  irohTicket: 'Endpoint ticket',
  irohErrorBinaryMissing: 'iroh-serve not found: build the binary into {path} or set IROH_SERVE_BIN.',
  irohErrorDownloadFailed: 'iroh-serve download failed: none of the three mirrors delivered a usable file (per-mirror reasons below).',
  irohErrorExited: 'iroh-serve exited (code={code}, signal={signal}).',
  irohErrorTicketTimeout: 'Timed out waiting for a ticket; check the serve process and relay reachability.',
  irohErrorRelayRequired: 'A self-hosted relay requires an https URL.',
  irohErrorDisabled: 'iroh tunnel is disabled: enable the switch first.',
  irohErrorAlreadyRunning: 'iroh is already running; stop it first.',
  irohSaved: 'iroh settings saved',
  irohStarted: 'iroh tunnel started',
  // Rendezvous (Gitee address publishing)
  rendezvousTitle: 'Rendezvous (phone follows the address)',
  rendezvousHint: 'Publishes your reachable address, encrypted, to a public Gitee repo. Scan the QR once and the phone follows the tunnel when its domain changes. The repo holds ciphertext only; the key stays in the QR.',
  rendezvousUnavailable: 'No Gitee OAuth app configured (client_id / client_secret), so the Gitee sign-in button is unavailable; use a personal token under Advanced instead.',
  rendezvousOauthLogin: 'Sign in with Gitee',
  rendezvousRedirectHint: 'Register this callback in the Gitee OAuth app (fixed port, independent of the DSH page port):',
  rendezvousOauthPending: 'Waiting for the browser…',
  rendezvousOauthBlocked: 'The browser blocked the sign-in window. Allow pop-ups and try again.',
  rendezvousAdvancedToken: 'Advanced: sign in with a personal token',
  rendezvousTokenLabel: 'Gitee personal token (no OAuth app needed)',
  rendezvousTokenLogin: 'Sign in with token',
  rendezvousTokenHint: 'Create one under Gitee Settings → Personal tokens with the projects and user_info scopes. It stays on this machine.',
  rendezvousPrivateRepo: 'Create a private repo (the phone must sign in to Gitee to read it)',
  sceneTitle: 'Remote connection',
  sceneSubtitle: 'Phones reach this computer through the bridge',
  sceneOnline: 'Online',
  sceneOffline: 'Off',
  rendezvousOauthTitle: 'Gitee OAuth app',
  rendezvousOauthClientId: 'Client ID',
  rendezvousOauthSecret: 'Client Secret',
  rendezvousOauthRedirect: 'Registered redirect_uri',
  rendezvousOauthSave: 'Save OAuth app',
  rendezvousOauthSaved: 'OAuth app saved',
  rendezvousFixedRepo: 'The rendezvous repo is fixed to the private dsh-rendezvous repo (it holds the auto-pair key).',

  rendezvousAccount: 'Gitee account (email)',
  rendezvousPassword: 'Password (used once to get a token, never stored)',
  rendezvousLogin: 'Sign in',
  rendezvousLogout: 'Sign out',
  rendezvousLoggedIn: 'Signed in as {login}',
  rendezvousQrHint: 'Import this code in dsh-Chat: it follows address changes automatically, no more short codes.',
  rendezvousCodeLabel: 'Config code (DSH1: text, paste into the client)',
  rendezvousCodeExpires: 'Valid until {time}',
  rendezvousCodeExpired: 'Config code expired. Regenerate it to extend (already-imported devices keep working).',
  rendezvousRegenerateCode: 'Regenerate code',
  rendezvousEnable: 'Keep publishing',
  rendezvousDisable: 'Stop publishing',
  rendezvousPublishNow: 'Publish now',
  rendezvousNeverPublished: 'Never published',
  rendezvousPublishedAt: 'Last published {time}',
  rendezvousSeq: 'seq {seq}',
  rendezvousError: 'Rendezvous error: {message}',
  tunnelStartConfirm: 'Starting the tunnel exposes your remote port through Cloudflare to the public internet; only the device token (a strong password) keeps strangers out. Start anyway?',
  configTextSecurity: 'This line carries addresses plus a one-time pairing code (10 minutes, single use) and no device token — but whoever has it can connect to this computer while it lasts, so still send it only to yourself.',
  configTextHint: 'Paste the whole line into the phone app\'s import box: it splits the addresses from the pairing code and probes them, so it uses the LAN at home and the tunnel when you are out. No typing addresses by hand.',
  configTextManual: 'Manual address (optional)',
  configTextManualHint: 'Leave blank to auto-detect local interfaces; if none is detected, or you use a virtual NIC, enter a fixed address here.',
  configTextManualPlaceholder: 'http://192.168.1.126:3090',
  configTextManualLabel: 'Manual address',
  configTextDetected: 'Detected addresses',
  configTextNoEndpoints: 'No usable non-loopback IPv4 address was detected. Enter an address under "Manual address" and generate again.',
  configTextDevice: 'Device name',
  configTextDeviceNote: ' (registered under this name when the phone connects; rename or revoke it later in the device list)',

  configTextScopes: 'After pairing it grants non-destructive scopes (files read/write, chat read/write, settings read); no file deletion and no settings changes.',
  copy: 'Copy',
  copied: 'Copied',
  copyManual: 'Automatic copy failed: the text is selected, press Ctrl/Cmd+C to copy it manually.',
  pairedDevices: 'Paired devices',
  pluginsTab: 'Plugins',
  pluginsTabDesc: 'See what is installed, enable or disable it, and check for updates.',
  pluginsHint: 'Every plugin installed in this machine\'s profile is listed here. Official plugins ship with the DSH runtime and cannot be disabled; the rest can be toggled — changes take effect after DSH restarts.',
  pluginsEmpty: 'No plugins in this profile.',
  pluginsUnavailable: 'Cannot read the plugin inventory: {reason}',
  pluginsProblems: '{count} need attention',
  pluginsCheckUpdates: 'Check for updates',
  pluginsChecking: 'Checking…',
  pluginsEnable: 'Enable',
  pluginsDisable: 'Disable',
  pluginsEnabled: 'enabled',
  pluginsDisabled: 'disabled',
  pluginsToggled: '{name} {state}.',
  pluginsRestartRequired: 'The change was written to the profile package.json (the original is backed up). The plugin list is read once at DSH startup, so restart to apply it.',
  pluginsStateLoaded: 'Loaded',
  pluginsStateRuntimeProvided: 'Shipped with the runtime',
  pluginsStateInstalledNotLoaded: 'Installed, not loaded',
  pluginsStateDeclaredMissing: 'Declared but missing',
  pluginsUpdateAvailable: 'Update to {version}',
  pluginsLatest: 'Up to date',
  pluginsNoDescription: 'This package has no description',
  pluginsErrorOfficial: 'Official plugins ship with the DSH runtime and cannot be disabled here.',
  pluginsErrorNameInvalid: 'That plugin name is not valid.',
  pluginsErrorProfileUnknown: 'The profile directory could not be found, so the plugin list was left untouched.',
  pluginsErrorManifestUnreadable: 'The profile package.json could not be parsed, so it was left untouched.',
  pluginsErrorNotInstalled: 'That plugin is not installed in this profile — install it before enabling it.',
  restore: 'Restore',
  deletePermanently: 'Delete permanently',
  recentAudit: 'Recent audit events',
  event: 'Event',
  revoked: 'Revoked',
  permissions: 'Permissions',
  revokeDevice: 'Revoke device',
  listenerFailed: 'Listener change failed',
  listenerTimedOut: 'Listener change timed out',
  listenerHostInvalid: 'Enter a valid numeric IPv4 or IPv6 address.',
  listenerPortInvalid: 'Port must be an integer between 1 and 65535.',
  listenerAddressInUse: 'That IP and port are already in use. Choose another endpoint.',
  listenerAddressUnavailable: 'The IP cannot be bound. Make sure it belongs to a local network interface.',
  listenerPermissionDenied: 'The port cannot be used. It may be reserved by the system, or this process lacks permission to listen on it.',
  connectTitle: 'Connect to DSH workspace',
  connectDescription: 'Enter the device token returned by the one-time pairing exchange.',
  connect: 'Connect',
  settings: 'Settings',
  forgetToken: 'Forget device token',
  errorUnauthorized: 'Authentication failed. Check the device token.',
  errorForbidden: 'This device is not allowed to perform that operation.',
  errorRootDenied: 'This device is not allowed to access that root.',
  errorPathInvalid: 'The file path is invalid or outside the authorized root.',
  errorEtag: 'The file was modified elsewhere. Reload it before saving.',
  errorNotFound: 'The requested file or resource was not found.',
  errorConflict: 'The target already exists or its state has changed.',
  errorRateLimited: 'Too many requests. Try again shortly.',
  errorTunnelModeAdminDisabled: 'The Cloudflare tunnel is running, so management endpoints are disabled. Stop the tunnel in the local panel, or use the local WebUI.',
  errorAdminProxyForwarded: 'Management endpoints do not accept proxied requests. Open them locally via 127.0.0.1 or localhost.',
  errorAdminHostNotLoopback: 'Management endpoints are available only under a loopback address. Open this page via 127.0.0.1 or localhost.',
  errorAdminLoopbackRequired: 'This operation is available only from the local machine.',
  // —— Cloudflare tunnel: server-driven stage labels (UI-03; keys mirror labelKey in cloudflared.ts) ——
  tunnelStageLocating: 'Locating the local cloudflared binary…',
  tunnelStageBinaryFound: 'Local binary found, reusing it',
  tunnelStageDownloadGithub: 'Downloading cloudflared from GitHub…',
  tunnelStageDownloadDeb: 'Downloading cloudflared from the official deb repo…',
  tunnelStageDownloadProgress: 'Downloading cloudflared… {mb}/{all} MB',
  tunnelStageDownloadUnverified: 'No checksum is published for this mirror; downloading without an integrity check…',
  tunnelStageUnpackDeb: 'Unpacking the deb and extracting the binary…',
  tunnelStageUnpackTgz: 'Unpacking the darwin tgz and extracting the binary…',
  tunnelStageWriteBinary: 'Writing the binary and marking it executable…',
  tunnelStageStarting: 'Starting the cloudflared tunnel…',
  // Tunnel errors (errorKey wins over error; details stay in the server log, never in the response body)
  tunnelErrorAlreadyRunning: 'The tunnel is already running. Stop it first.',
  tunnelErrorDownload: 'Downloading cloudflared failed. Check the network and retry; set CLOUDFLARED_MIRROR to use another source.',
  tunnelErrorExited: 'cloudflared exited (code={code}, signal={signal}) before a tunnel address was obtained.',
  // Tunnel button interactions (the two patients of this surgery)
  tunnelStopConfirm: 'Stopping the tunnel invalidates the public address immediately and disconnects phones currently connected through it. Stop anyway?',
  tunnelStartAndGenConfig: 'Start tunnel & generate code',
  tunnelRestartAndGenConfig: 'Restart tunnel & generate code',
  managementLockedWhileTunnel: 'The Cloudflare tunnel is running, so the management surface is safely locked. Everything except stopping the tunnel is read-only until you stop it.',
  tunnelConfigAuto: 'Tunnel started; config text generated automatically',
  tunnelUrlPending: 'The tunnel is starting but its public address is not ready yet. Wait a moment, then press “Generate config with tunnel address”.',
  copyUrl: 'Copy address',
  // Pairing countdown and copy (UI-10)
  pairingExpiresAt: 'The pairing code is valid for about {minutes} minutes — enter it on the phone soon.',
  copyPairing: 'Copy code',
  pairingCreated: 'Pairing code generated',
  configCreated: 'Config text generated',
  // Danger confirmations (UI-06: three actions that used to fire on a single click)
  revokeConfirm: 'Revoking invalidates this phone’s token at once; it must pair again to regain access. Revoke “{name}”?',
  pruneInactiveDays: 'Unused for more than (days)',
  pruneInactiveAction: 'Prune devices unused for {days} days',
  pruneInactiveBusy: 'Pruning…',
  pruneInactiveConfirm: 'This deletes devices unused for {days} days (they must pair again to regain access). Recently used devices are untouched. Continue?',
  pruneInactiveDone: 'Pruned {count} device(s)',
  pruneInactiveNone: 'No devices to prune',
  removeRootConfirm: 'Removing “{label}” does not delete files on disk, but every phone immediately loses access to it. Remove it?',
  disableRemoteConfirm: 'Disabling remote access drops every phone connection right away; it must be re-enabled and re-paired. Disable it?',
  // Success feedback (UI-07: every action but the image-path save used to be silent)
  rootAdded: 'Root added',
  rootRemoved: 'Root removed',
  remoteDisabled: 'Remote access disabled',
  permissionsSaved: 'Permissions saved',
  deviceRevoked: 'Device revoked',
  tunnelStarted: 'Tunnel started',
  // Stop-success notice reuses the status key tunnelStopped; no second synonym key.
  // Audit list (UI-12)
  auditEmpty: 'No audit events yet',
  auditLoadMore: 'Load more',
  auditLoading: 'Loading…',
  // Device rows (UI-13)
  deviceLastSeen: 'Last seen {time}',
  deviceNeverSeen: 'Never connected',
  deviceRename: 'Rename',
  deviceRenamePlaceholder: 'Name this device',
  deviceRenameHint: 'A name you set is never overwritten automatically',
  deviceNameSaved: 'Device name saved',
  deviceDetectedName: 'Detected',
  // Per-device "all paths" authorization (2026-12-04)
  deviceAllowAllPaths: 'All paths',
  deviceAllowAllPathsHint: 'When on, this device is no longer filtered by roots: every session and file on the machine is visible. Only this device is affected, and it can be turned off again at any time',
  deviceAllowAllPathsConfirm: 'Give "{name}" access to all paths? The phone will then see every session and file on this machine, no longer limited to the root allowlist.',
  deviceAllowAllPathsOn: 'All paths',
  // Image handoff lightbox (UI-14)
  imageLoadFailed: 'Image failed to load',
  prevImage: 'Previous image',
  nextImage: 'Next image',
  author: 'Author Github@Hakunm',
  version: 'Current version',
}

const dictionaries: Record<WorkspaceLocale, Messages> = { 'zh-CN': zh, en }
const listeners = new Set<() => void>()
let currentLocale = readStoredLocale()

export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string

export function getWorkspaceLocale(): WorkspaceLocale {
  return currentLocale
}

export function setWorkspaceLocale(locale: WorkspaceLocale): void {
  if (locale === currentLocale) return
  currentLocale = locale
  try { globalThis.localStorage?.setItem(STORAGE_KEY, locale) } catch { /* Storage can be unavailable in embedded WebViews. */ }
  for (const listener of listeners) listener()
}

export function subscribeWorkspaceLocale(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * 取一条文案并填占位符。
 *
 * **缺键不抛异常**。原来这里是 `dictionaries[locale][key].replace(...)`：任何一个不存在的键
 * 都会抛 TypeError，而它在 React 渲染路径上 —— 结果不是那一行显示不出原文，而是**整个设置
 * 面板白屏**。缺一个描述行就把七张卡里的全部设置都搭进去，代价和收益完全不成比例。
 *
 * 降级成「回退到另一种语言 → 再回退成键名本身」：最坏情况是某一行露出 `rootsTabDesc`
 * 这样的字面量，一眼能看出该补哪条，而不是面对一个空白面板。
 */
export function translate(locale: WorkspaceLocale, key: MessageKey, values: Record<string, string | number> = {}): string {
  const fill = (template: string | undefined): string | undefined =>
    template?.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`))
  const primary = fill(dictionaries[locale][key])
  if (primary !== undefined) return primary
  const text = fill(dictionaries['zh-CN'][key]) ?? key
  // 控制台留痕：界面上露出键名已经是降级，真要修得从这里看。
  console.warn(`[dsh-remote-bridge] 缺少文案键 ${String(key)}（locale=${locale}），已降级显示键名`)
  return text
}

/**
 * 权限码 → 人话。
 *
 * 用户要求「中文状态下显示中文，英文显示英文」。文案刻意**用人话而不是协议码**：
 * `读文件` / `写文件` / `删文件` 自己就看得懂，而 `files.read` 要对照文档才知道指什么 ——
 * 出问题时用户把屏幕上的字念出来，比报一串码有用得多。
 *
 * 键名 `scope${码}`（`chat.read` → `scopeChatRead`）：与既有 `rootsTab` 一致的拼法。
 * 用**显式查表**而不是模板拼 —— 拼错会查不到键，而键查不到时 `translate` 会静默降级成
 * 露出键名（见上面），界面上会突然冒出一行 `scopeChatread`。白屏那次就是这么来的。
 */
const SCOPE_LABEL_KEYS: Record<string, MessageKey> = {
  'chat.read': 'scopeChatRead',
  'chat.write': 'scopeChatWrite',
  'files.read': 'scopeFilesRead',
  'files.write': 'scopeFilesWrite',
  'files.delete': 'scopeFilesDelete',
  'settings.read': 'scopeSettingsRead',
  'settings.write': 'scopeSettingsWrite',
}

export function scopeLabel(locale: WorkspaceLocale, scope: string): string {
  const key = SCOPE_LABEL_KEYS[scope]
  // 未知码（老库里可能有已废弃的权限）直接显示原值：宁可难看也不要空白或键名。
  if (key === undefined) return scope
  return translate(locale, key)
}

export function useWorkspaceI18n(): { locale: WorkspaceLocale; t: Translate; toggle(): void } {
  const locale = useSyncExternalStore<WorkspaceLocale>(subscribeWorkspaceLocale, getWorkspaceLocale, () => 'zh-CN')
  const t = useCallback<Translate>((key, values) => translate(locale, key, values), [locale])
  const toggle = useCallback(() => setWorkspaceLocale(locale === 'zh-CN' ? 'en' : 'zh-CN'), [locale])
  return { locale, t, toggle }
}

export function LanguageToggle(): JSX.Element {
  const { t, toggle } = useWorkspaceI18n()
  return <button className="daw-icon" type="button" title={t('switchLanguage')} aria-label={t('switchLanguage')} onClick={toggle}>
    <Languages size={16} />
  </button>
}

function readStoredLocale(): WorkspaceLocale {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === 'en' ? 'en' : 'zh-CN'
  } catch {
    return 'zh-CN'
  }
}
