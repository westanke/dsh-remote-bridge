// 路由注册表：path → handler 一屏总览（issue #3）。
// 有序数组，first-match-wins；每个块内部的匹配顺序与其在原 dispatch 中的顺序一致。
// routes 只是文档性字面量（机读以 handler 内的分支为准），新增路由必须同步补一行。
// 3.0.x REST 退役：已删 deviceSelf / workspacesAndPresets / pluginRoutes /
// providerItemRoutes / sessionActions / uploadsApi / schedulesAndSpeech 七个块。
import type { ApiRouteCtx, RouteCtx } from './shared.ts'
import { sessionsApi } from './chat.ts'
import { manageCloudflare } from './cloudflare.ts'
import { manageIroh } from './iroh.ts'
import { manageStatus, manageDevicesAndAccess } from './devices.ts'
import { rootsApi, attachmentsAndImage, manageRoots, manageFiles } from './files.ts'
import { manageRendezvous } from './rendezvous.ts'
import { hostServiceProbe, providersAndNamespaces } from './settings.ts'

export interface ApiRouteBlock {
  name: string
  routes: readonly string[]
  handler: (ctx: ApiRouteCtx) => Promise<boolean>
}

export interface ManageRouteBlock {
  name: string
  routes: readonly string[]
  handler: (ctx: RouteCtx) => Promise<boolean>
}

export const API_ROUTE_BLOCKS: readonly ApiRouteBlock[] = [
  { name: 'hostServiceProbe', routes: ['/api/v1/debug/host-services'], handler: hostServiceProbe },
  { name: 'rootsApi', routes: ['/api/v1/roots', '/api/v1/roots/resolve', '/api/v1/trash'], handler: rootsApi },
  { name: 'providersAndNamespaces', routes: ['/api/v1/settings/namespaces'], handler: providersAndNamespaces },
  { name: 'sessionsApi', routes: ['/api/v1/chat/sessions/{sessionId}/messages'], handler: sessionsApi },
  { name: 'attachmentsAndImage', routes: ['/api/v1/image-handoff'], handler: attachmentsAndImage },
]

export const MANAGE_ROUTE_BLOCKS: readonly ManageRouteBlock[] = [
  { name: 'manageStatus', routes: ['/manage/status'], handler: manageStatus },
  { name: 'manageRoots', routes: ['/manage/roots'], handler: manageRoots },
  { name: 'manageDevicesAndAccess', routes: ['/manage/devices', '/manage/devices/prune', '/manage/pairings', '/manage/config/text', '/manage/remote/enable', '/manage/remote/disable', '/manage/remote/listener', '/manage/devices/{deviceId}/permissions'], handler: manageDevicesAndAccess },
  { name: 'manageFiles', routes: ['/manage/image'], handler: manageFiles },
  { name: 'manageCloudflare', routes: ['/manage/cloudflare/status', '/manage/cloudflare/activity', '/manage/cloudflare/create', '/manage/cloudflare/stop'], handler: manageCloudflare },
  { name: 'manageIroh', routes: ['/manage/iroh/status', '/manage/iroh/settings', '/manage/iroh/start', '/manage/iroh/stop'], handler: manageIroh },
  { name: 'manageRendezvous', routes: ['/manage/rendezvous/status', '/manage/rendezvous/oauth-app', '/manage/rendezvous/oauth/start', '/manage/rendezvous/oauth/callback', '/manage/rendezvous/login', '/manage/rendezvous/logout', '/manage/rendezvous/enable', '/manage/rendezvous/publish', '/manage/rendezvous/code', '/manage/rendezvous/token'], handler: manageRendezvous },
]
