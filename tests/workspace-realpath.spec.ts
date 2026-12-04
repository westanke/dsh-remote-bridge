import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { matchRoot, matchRootResolved } from '../src/host/root-resolver.ts'
import { matchRoot as matchRootReexported } from '../src/host/chat-contracts.ts'
import type { StoredRoot } from '../src/host/database.ts'

/**
 * 会话侧的授权根匹配（`matchRoot` / `matchRootResolved`）。
 *
 * 起因是 2026-11-27 CI 上 `workspaces` 帧返回空数组、fixture 对拍报「帧形状漂移」：
 * 授权根入库时（`roots.addRoot`）解析过符号链接，存的是**真实路径**；而内核给的
 * `workspace.path` / `session.cwd` 是它当初用的那个字符串，未必解析过。
 *
 * 两类机器上必然踩到：macOS 的 `/var/folders/…`（realpath 后是 `/private/var/…`）、
 * Windows 的 8.3 短名（`C:\Users\RUNNER~1\…`）。本机长名一致，所以只在 CI 现形。
 *
 * 这里用**目录符号链接**复现同一形状（Windows 上建 junction，不需要管理员权限）：
 * 根按真实路径入库，候选走别名路径 —— 旧的纯字符串比较必然失配。
 */

const base = mkdtempSync(join(tmpdir(), 'host-match-root-'))
const real = join(base, 'project')
const alias = join(base, 'alias')
mkdirSync(real)
try {
  symlinkSync(real, alias, process.platform === 'win32' ? 'junction' : 'dir')
} catch {
  // 没有建符号链接的权限（容器/受限账户）：这组用例的前提不成立，直接跳过断言。
}

afterAll(() => {
  rmSync(base, { recursive: true, force: true })
})

const root = (realPath: string): StoredRoot => ({ id: 'root-1', label: 'Project', realPath, createdAt: 0 })

describe('matchRootResolved', () => {
  it('候选是别名路径、根是真实路径时仍能匹配（纯字符串比较会漏）', async () => {
    const roots = [root(await realpath(real))]
    // 旧口径：一眼看得出为什么 CI 会红 —— 同一个目录，两条写法，比不到一起。
    expect(matchRoot(roots, alias)).toBeUndefined()
    const match = await matchRootResolved(roots, alias)
    expect(match?.root.id).toBe('root-1')
    expect(match?.relative).toBe('')
  })

  it('已在根内的子路径解析后仍然落在根内，相对路径不变', async () => {
    const roots = [root(await realpath(real))]
    const child = join(alias, 'sub')
    mkdirSync(join(real, 'sub'), { recursive: true })
    const match = await matchRootResolved(roots, child)
    expect(match?.root.id).toBe('root-1')
    expect(match?.relative).toBe('sub')
  })

  it('路径根本不存在时退回原串比较，不抛错', async () => {
    const roots = [root(await realpath(real))]
    const ghost = join(base, 'not-here', 'x.png')
    await expect(matchRootResolved(roots, ghost)).resolves.toBeUndefined()
    // 若原串本身就在根内（例如根内一个尚未创建的文件），退回后照样能匹配。
    const inside = join(real, 'not-yet.md')
    const match = await matchRootResolved(roots, inside)
    expect(match?.relative).toBe('not-yet.md')
  })

  /**
   * 这条是 2026-11-27 CI 真正红的那个形状：**末段还不存在，且整条路径都走别名**。
   *
   * 只做「realpath 失败就退回原串」是不够的 —— 退回原串等于拿未解析的写法去比已解析的根，
   * 于是同一个文件「存在时可见、尚未创建时不可见」。必须解析最深的已存在祖先。
   */
  it('末段尚不存在时，也要先把已存在的祖先解析出来再比', async () => {
    const roots = [root(await realpath(real))]
    const viaAlias = join(alias, 'draft', 'not-yet.webm')
    // 旧口径（realpath 失败即退回原串）在这里返回 undefined：退回的是 `alias/…` 这个
    // 未解析写法，根本身是 `real` 的真实路径，两者字符串比不到一起。
    expect(matchRoot(roots, viaAlias), '前提不成立：别名与真实路径写法相同，这条用例失去意义').toBeUndefined()
    const match = await matchRootResolved(roots, viaAlias)
    expect(match?.root.id).toBe('root-1')
    expect(match?.relative).toBe('draft/not-yet.webm')
  })

  it('根外的真实路径一律不匹配（realpath 不能把越界洗白）', async () => {
    const roots = [root(await realpath(real))]
    await expect(matchRootResolved(roots, base)).resolves.toBeUndefined()
  })
})

/**
 * 嵌套根：取**最长**匹配（2026-12-02 真机）。
 *
 * 现场：授权根里有一条 `D:\`（用户为了「整个 D 盘都能看」加的），它比任何具体根都短，
 * 却排在前面。旧实现「第一个匹配就返回」，于是 10 个工作区里 8 个都被判给了 `D:\` ——
 * 手机端会话抽屉只剩一个叫 `D:\` 的分组（客户端按 rootId 到 `/api/v1/roots` 取根名），
 * 而工作区列表里 `bak-file`、`dsh-Chat` 这些名字明明都在。
 *
 * `matchAuthorizedRoot`（文件路径侧）一直是取最长的，只有会话侧的 `matchRoot` 是第一个匹配，
 * 两条路对同一个路径给出不同 rootId —— 这个用例把两条路钉在同一个口径上。
 */
describe('嵌套根取最长匹配', () => {
  const outer = (realPath: string): StoredRoot => ({ id: 'root-outer', label: 'D:\\', realPath, createdAt: 0 })
  const inner = (realPath: string): StoredRoot => ({ id: 'root-inner', label: 'project', realPath, createdAt: 1 })

  it('宽根排在前面时，具体根仍然胜出', async () => {
    const wide = await realpath(base)
    const narrow = await realpath(real)
    // 宽根在前：旧口径会在这里返回 root-outer，正是真机上「全都归到 D:\」的原因。
    const roots = [outer(wide), inner(narrow)]
    const match = await matchRootResolved(roots, join(narrow, 'src', 'a.ts'))
    expect(match?.root.id).toBe('root-inner')
    expect(match?.relative).toBe('src/a.ts')
  })

  it('只命中宽根时仍然回宽根，相对路径从宽根算起', async () => {
    const wide = await realpath(base)
    const narrow = await realpath(real)
    const roots = [outer(wide), inner(narrow)]
    const match = await matchRootResolved(roots, join(wide, 'other', 'b.md'))
    expect(match?.root.id).toBe('root-outer')
    expect(match?.relative).toBe('other/b.md')
  })

  it('两条根长度相同时取先出现的那条（结果确定，不随遍历顺序漂）', async () => {
    const narrow = await realpath(real)
    const first = { ...inner(narrow), id: 'root-first' }
    const second = { ...inner(narrow), id: 'root-second' }
    const match = await matchRootResolved([first, second], join(narrow, 'x'))
    expect(match?.root.id).toBe('root-first')
  })
})

describe('chat-contracts 再导出', () => {
  it('chat-contracts.ts 仍能引到同一组函数（导入路径不变）', () => {
    expect(matchRootReexported).toBe(matchRoot)
  })
})
