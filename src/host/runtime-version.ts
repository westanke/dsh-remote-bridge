/**
 * DSH 内核运行时版本探测。
 *
 * 用途：`host` 帧的 `dshVersion` 是**内核**字段（客户端拿它预填插件版本豁免/兼容性提示）。
 * 2026-12-11 之前它被填成桥自己的 `PLUGIN_VERSION`（`ws-host.ts` 旧实现），语义是错的——
 * 桥版本与内核版本不是一回事，客户端据此提交豁免必然被内核以 `RUNTIME_VERSION_MISMATCH` 拒。
 *
 * 为什么不用正规写法：桥不能 import `@deepseek-ai/*` 运行时包（`dsh-0.2-bridge.ts` 的纪律，
 * 见 COMPATIBILITY.md），而内核也没有把版本挂进可注入服务。唯一可用的结构事实是
 * 「运行中的 dsh 进程入口路径」：从 `process.argv[1]`（dsh CLI 的 bin.js）按 Node 模块解析
 * 到 `@deepseek-ai/dsh-app-boot/package.json`，内核 `getDshRuntimeVersion()` 读的就是这一份。
 *
 * 解析不到时返回 null（调用方回空串表示“未知”），**绝不**回落到桥版本——下游宁可不知道，
 * 也不能拿一个语义错误的数字去预填。
 */
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'

// @patch
// id: kernel-runtime-version-probe
// for: DSH 内核不暴露运行时版本（无可注入服务），`host` 帧的 dshVersion 需要真实内核版本
// why: 桥不能 import `@deepseek-ai/*`，只能从运行中 dsh 进程的入口路径反查包版本
// until: 内核在可注入服务或 `host` 回包中提供版本字段
// test: tests/runtime-version.spec.ts 的「从入口路径的 node_modules 解析出内核版本」

type RequireLike = (spec: string) => unknown

const CANDIDATES = ['@deepseek-ai/dsh-app-boot/package.json', '@deepseek-ai/dsh/package.json'] as const

/**
 * 读取内核版本；`entry` 默认取当前进程入口（dsh CLI 的 bin.js）。
 * 单测传临时目录里的假入口，避免依赖真实安装布局。
 */
export function dshRuntimeVersion(entry: string | undefined = process.argv[1]): string | null {
  if (!entry) return null
  let requireFn: RequireLike | null = null
  for (const base of [safeRealpath(entry), entry]) {
    try {
      requireFn = createRequire(base) as RequireLike
      break
    } catch {
      // 入口路径不是可解析位置（测试夹具/嵌入式启动）时换下一个候选。
    }
  }
  if (!requireFn) return null
  for (const spec of CANDIDATES) {
    try {
      const pkg = requireFn(spec) as { version?: unknown } | undefined
      if (pkg && typeof pkg.version === 'string' && pkg.version.length > 0) return pkg.version
    } catch {
      // 该布局下没有这个包，继续下一个候选。
    }
  }
  return null
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
