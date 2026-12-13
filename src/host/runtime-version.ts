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

/**
 * 本版本要求的内核下界（与 `package.json` 的 `engines.dsh` 下界同一个值）。
 *
 * 为什么源码里还要再写一份：`engines.dsh` 由内核裁决，不满足时插件直接 INACTIVE，
 * 用户只看到「插件没生效」，看不到「因为你内核太旧」。这条常量只用于**日志引导**，
 * 不参与任何功能判定 —— 功能能不能用由能力位与可选服务决定。
 *
 * 注意必须小写 `rc`：semver 的预发布标识区分大小写，`0.3.0-RC.1` 不等于 `0.3.0-rc.1`。
 */
export const MIN_KERNEL_VERSION = '0.3.0-rc.1'

/** 本版本已经不适配、但用户可能还在用的最后一个桥版本（日志里直接给出可回退的版本）。 */
export const LAST_KERNEL_0_2_BRIDGE_VERSION = '2.28.0'

/**
 * semver 子集比较（够用于内核版本串：`major.minor.patch[-pre]`）。
 *
 * 不引 `semver` 依赖：桥的 dependencies 只有 `lucide-react` 与 `ws`，为一个日志引导
 * 加一条依赖不值得。预发布比较按 semver 规范：有预发布的**小于**同号正式版，
 * 预发布之间按标识逐段比（数字段按数值，其余按字典序）。
 */
export function compareKernelVersion(a: string, b: string): number {
  const parse = (value: string): { core: number[]; pre: string[] } => {
    const [core, pre] = value.split('-', 2)
    return {
      core: (core ?? '').split('.').map(part => Number.parseInt(part, 10) || 0),
      pre: pre === undefined || pre === '' ? [] : pre.split('.'),
    }
  }
  const left = parse(a)
  const right = parse(b)
  for (let i = 0; i < 3; i += 1) {
    const delta = (left.core[i] ?? 0) - (right.core[i] ?? 0)
    if (delta !== 0) return delta
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0
  if (left.pre.length === 0) return 1
  if (right.pre.length === 0) return -1
  const n = Math.max(left.pre.length, right.pre.length)
  for (let i = 0; i < n; i += 1) {
    const l = left.pre[i]
    const r = right.pre[i]
    if (l === undefined) return -1
    if (r === undefined) return 1
    const ln = Number.parseInt(l, 10)
    const rn = Number.parseInt(r, 10)
    const lNumeric = Number.isNaN(ln) === false && String(ln) === l
    const rNumeric = Number.isNaN(rn) === false && String(rn) === r
    if (lNumeric && rNumeric) {
      if (ln !== rn) return ln - rn
    } else if (lNumeric !== rNumeric) {
      return lNumeric ? -1 : 1
    } else if (l !== r) {
      return l < r ? -1 : 1
    }
  }
  return 0
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
