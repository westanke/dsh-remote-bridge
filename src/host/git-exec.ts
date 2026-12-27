/**
 * 移动端 Git 域的**唯一进程入口**（LOCAL-01）。
 *
 * 与 `WNLUO/dsh-mobile-plugin` 的 `lib/git/exec.js` 同口径，但保持本仓的安全纪律：
 * - 可执行文件写死 `git`，只接受封闭参数数组，**永不**经过 shell；
 * - `GIT_TERMINAL_PROMPT=0` / `GIT_ASKPASS=''` 挡住凭据提示（WS 请求没有 stdin）；
 * - `LC_ALL=C` / `GIT_PAGER=cat` / `GIT_OPTIONAL_LOCKS=0` 稳定机器输出；
 * - 按仓库根串行排队：并发两次写会撞 `.git/index.lock`，读也排队以免读到半截索引；
 * - 非零退出不是异常，统一 resolve 成 `{ code, stdout, stderr, error }`，由调用方
 *   翻成语义错误码；只有 git 缺失 / 超时 / 输出超限才落 `error`。
 *
 * 错误文案在离开本模块时会被脱敏，绝不把宿主绝对路径回给手机。
 */
import { execFile } from 'node:child_process'

export interface GitExecResult {
  readonly code: number
  readonly error: 'GIT_UNAVAILABLE' | 'TIMEOUT' | 'TOO_LARGE' | null
  readonly stdout: string
  readonly stderr: string
  readonly truncated: boolean
}

export interface GitExecOptions {
  readonly timeoutMs?: number
  readonly maxBytes?: number
}

const BASE_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_PAGER: 'cat',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_ASKPASS: '',
  LC_ALL: 'C',
  LANG: 'C',
}

const DEFAULT_TIMEOUT_MS = 8000
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024

/** 仓库根 → 串行队列的尾巴（永远是一个已收敛的 Promise）。 */
const chains = new Map<string, Promise<void>>()

/** 在某个仓库的独占队列里执行一段任务；队列尾吞掉失败，一次失败不带走后续任务。 */
export async function withRepoLock<T>(root: string, task: () => Promise<T>): Promise<T> {
  const previous = chains.get(root) ?? Promise.resolve()
  const next = previous.then(task, task)
  chains.set(root, next.then(() => undefined, () => undefined))
  return next
}

/** 执行一次 git，永不抛异常（参数类型错误除外）。 */
export function runGit(root: string, args: readonly string[], options: GitExecOptions = {}): Promise<GitExecResult> {
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBuffer = options.maxBytes ?? DEFAULT_MAX_BYTES
  return new Promise((resolve) => {
    execFile('git', [...args], {
      cwd: root,
      env: BASE_ENV,
      timeout,
      maxBuffer,
      encoding: 'utf8',
      windowsHide: true,
    }, (error, stdout, stderr) => {
      const out = typeof stdout === 'string' ? stdout : ''
      const err = typeof stderr === 'string' ? stderr : ''
      if (error === null) {
        resolve({ code: 0, error: null, stdout: out, stderr: err, truncated: false })
        return
      }
      const nodeError = error as NodeJS.ErrnoException & { killed?: boolean }
      if (nodeError.code === 'ENOENT') {
        resolve({ code: -1, error: 'GIT_UNAVAILABLE', stdout: out, stderr: err, truncated: false })
        return
      }
      if (nodeError.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        resolve({ code: -1, error: 'TOO_LARGE', stdout: out, stderr: err, truncated: true })
        return
      }
      if (nodeError.killed === true) {
        resolve({ code: -1, error: 'TIMEOUT', stdout: out, stderr: err, truncated: false })
        return
      }
      const code = typeof nodeError.code === 'number' ? nodeError.code : -2
      resolve({ code, error: null, stdout: out, stderr: err, truncated: false })
    })
  })
}
