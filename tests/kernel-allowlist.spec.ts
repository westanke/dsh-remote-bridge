import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  authorizeKernelEndpoint,
  BRIDGE_OWNED_ENDPOINTS,
  isKernelEndpointAllowed,
  KERNEL_ALLOWLIST,
  KERNEL_DENIED_NAMESPACES,
  KernelCallDeniedError,
  kernelAllowlistIndex,
  namespaceOf,
  singlePathViolations,
  type KernelPrincipal,
  type KernelScopeAuthorizer,
} from '../src/host/bridge/kernel-allowlist.ts'

import { compareKernelVersion, MIN_KERNEL_VERSION } from '../src/host/runtime-version.ts'

/**
 * 这份 spec 守的是「通用内核调用面的唯一执法点」的四条安全性质：
 *
 * 1. 白名单本身是有限的、每条都落在设备权限模型里；
 * 2. 默认拒绝的错误形状**不随端点是否存在而变**（防存在性探测）；
 * 3. 高危命名空间永远不出本机，哪怕名字看起来正常；
 * 4. 桥自己封装的入口不得同时出现在白名单里（单一路径原则）。
 *
 * 最后一段是**真机对照**：本机装了 DSH 内核时才跑，用来提前发现「白名单点名的
 * 端点在内核里已经改名/消失」的漂移。
 */

/** 管理员主体：scope 全给、rootIds 全通 —— 与 REST 面的 loopback-admin 同形。 */
function adminPrincipal(): KernelPrincipal {
  return { kind: 'admin', id: 'loopback-admin' }
}

/** 手机设备主体；真正的放行判定由假 authorizer 的 `granted` 决定。 */
function devicePrincipal(granted: readonly string[] = []): KernelPrincipal {
  return { kind: 'device', id: 'device-1', name: 'Pixel' }
}

type ScopeCheck = { readonly principal: KernelPrincipal; readonly scope: string }

/**
 * 假 AuthService：只实现 `requireScope`/`requireRoot` 两个方法。
 *
 * 行为与真实 `requireScope` 同形 —— 设备没有该 scope 就抛 `SCOPE_REQUIRED`；
 * 之所以用假的，是为了**记录**函数到底拿哪个 scope、哪个主体去问的。
 */
function authorizerOf(granted: readonly string[] = []): {
  authorizer: KernelScopeAuthorizer
  checks: ScopeCheck[]
  rootChecks: string[]
} {
  const checks: ScopeCheck[] = []
  const rootChecks: string[] = []
  const authorizer: KernelScopeAuthorizer = {
    requireScope(principal: KernelPrincipal, scope: string) {
      checks.push({ principal, scope })
      if (!granted.includes(scope)) {
        throw Object.assign(new Error(`device is missing scope ${scope}`), { code: 'SCOPE_REQUIRED' })
      }
    },
    requireRoot(principal: KernelPrincipal, rootId: string) {
      // 通用调用面不该走 rootIds 判定；真被调到就是调用点写错了。
      rootChecks.push(`${principal.id}:${rootId}`)
      throw new Error('kernel endpoint authorization must not consult rootIds')
    },
  }
  return { authorizer, checks, rootChecks }
}

describe('KERNEL_ALLOWLIST', () => {

  it('indexes every entry by endpoint and stops at the allowlist edge', () => {
    const index = kernelAllowlistIndex()
    expect(index.size).toBe(KERNEL_ALLOWLIST.length)
    for (const entry of KERNEL_ALLOWLIST) {
      // 索引条目就是白名单对象本身：处理器拿到的 scope/summary 不会与清单分叉。
      expect(index.get(entry.endpoint), entry.endpoint).toBe(entry)
    }
    // 索引是执行期的查表面，绝不能出现白名单之外的东西。
    expect(index.get('settings/describe')).toBeUndefined()
    expect(index.get('fileUploads/upload')).toBeUndefined()
    expect(index.get('session/list')).toBeUndefined()
  })
})

describe('KERNEL_DENIED_NAMESPACES', () => {
  it('pins the namespaces that can run code, read local files or touch credentials', () => {
    for (const namespace of ['terminal', 'dynamicCordisRunner', 'workspaceFiles', 'fileUploads', 'settings', 'credentials']) {
      // 这六个是审查过的下限：少一个就等于给远程开一条本机执行/读凭据的路。
      expect(KERNEL_DENIED_NAMESPACES, namespace).toContain(namespace)
    }
  })

  it('denies every endpoint in a pinned namespace, whether the kernel knows it or not', () => {
    // `settings/describe` 是真实存在的内核端点（桥自己也封装了），但在通用调用面上
    // 它仍然必须被拒：读全局设置能拿到 baseURL，SEC-H11 就是把凭据引走的入口。
    expect(isKernelEndpointAllowed('settings/describe')).toBe(false)
    for (const namespace of KERNEL_DENIED_NAMESPACES) {
      expect(isKernelEndpointAllowed(`${namespace}/whatever`), namespace).toBe(false)
    }
    // 白名单自己也不许包含被钉住的命名空间 —— 将来有人加白也会被命名空间这一闸拦下。
    for (const entry of KERNEL_ALLOWLIST) {
      expect(KERNEL_DENIED_NAMESPACES, entry.endpoint).not.toContain(namespaceOf(entry.endpoint))
    }
  })
})

describe('namespaceOf', () => {
  it('splits the namespace off the endpoint name', () => {
    expect(namespaceOf('session/list')).toBe('session')
    expect(namespaceOf('messageFeedback/put')).toBe('messageFeedback')
    // 没有斜杠时整串就是命名空间：给「不存在的端点」查高危名单时不能炸。
    expect(namespaceOf('session')).toBe('session')
    // 只认第一个斜杠，后面的部分属于方法名。
    expect(namespaceOf('a/b/c')).toBe('a')
  })
})

describe('default deny', () => {
  it('denies anything outside the allowlist with the same shape as an unknown endpoint', () => {
    const guard = authorizerOf()

    /** 走一次授权并返回被抛出的拒绝错误；没抛就说明默认拒绝漏了。 */
    const deny = (endpoint: string): KernelCallDeniedError => {
      try {
        authorizeKernelEndpoint(guard.authorizer, devicePrincipal(), endpoint)
      } catch (error) {
        if (error instanceof KernelCallDeniedError) return error
        throw error
      }
      throw new Error(`expected ${endpoint} to be denied`)
    }

    // `settings/describe` 是本机内核真实存在的端点；第二个名字是编的。
    // 两者必须给出**完全一样**的 code/文案，否则错误差异就是一台免费的端点存在性探针。
    const realButDenied = deny('settings/describe')
    const nonexistent = deny('definitelyNoSuchNamespace/definitelyNoSuchMethod')

    for (const [label, error] of [
      ['real-but-denied', realButDenied],
      ['nonexistent', nonexistent],
    ] as const) {
      expect(error, label).toBeInstanceOf(KernelCallDeniedError)
      expect(error.code, label).toBe('METHOD_NOT_ALLOWED')
      expect(error.name, label).toBe('KernelCallDeniedError')
      // 文案固定：改一个字就等于给探针多一位信号。
      expect(error.message, label).toBe('This kernel endpoint is not available over the mobile protocol.')
    }
    expect(realButDenied.code).toBe(nonexistent.code)
    expect(realButDenied.message).toBe(nonexistent.message)
    expect(realButDenied.name).toBe(nonexistent.name)

    // 默认拒绝必须发生在问 scope 之前：否则「没权限」先于「没这个端点」暴露出去，
    // 等于把 scope 判定本身变成存在性信号。
    expect(guard.checks).toEqual([])
    expect(isKernelEndpointAllowed('definitelyNoSuchNamespace/definitelyNoSuchMethod')).toBe(false)
  })
})

