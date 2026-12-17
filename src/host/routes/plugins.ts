// 插件清单与开关 REST 路由块 —— 3.0.x 起随 REST 退役删除。
//
// GET/PATCH /api/v1/settings/plugins 已移除：插件清单/安装/启停/更新统一走
// /ws/mobile 的 plugin-* 帧（能力位 plugin-management-v1 / plugin-updates-v1），
// 通用配置读写走 dshrb-v1 的 kernel-call 帧。此文件保留仅为目录结构与锚点稳定。
