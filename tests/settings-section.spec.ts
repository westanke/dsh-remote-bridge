import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

import { apply } from '../src/client/index.tsx'
import { setWorkspaceLocale, translate } from '../src/client/i18n.tsx'

/**
 * 「📱 手机设置」在设置页里**只能登记一次**。
 *
 * 真机症状（2026-12-04）：整节出现两次 —— 同一份面板并排两份，设备卡与根目录卡各出现
 * 两套。原因是那一节曾经在语言切换时「先注销、再注册」一遍，好让宿主重读 `label`。
 * 宿主那边的旧条目没有跟着 dispose 一起消失时，槽位里就留下两条 id 相同的记录。
 *
 * 注销成不成功由宿主决定，我们既验证不了也补偿不了，所以正确的做法是**压根不重注册**：
 * `label` 交 thunk，宿主每次使用现取（DSH 客户端契约就是这么写的：thunk 而不是现取
 * 的字符串，切语言不用重新注册 —— 见 `tests/plugins-tab.spec.ts` 的同类断言）。
 *
 * 这个用例钉的是**注册次数**，与宿主 dispose 语义无关：无论宿主怎么实现注销，
 * 切语言都不该多出一次 `register()`。旧实现会数到 3，新实现恒为 1。
 */

interface Registration {
  name: string
  id?: string
  order?: number
  label?: () => string
}

/**
 * 只实现 `apply()` 用到的那些面，够用即可。
 *
 * 关键在 `registerCalls`：**宿主到底被叫了几次 `register()`**。
 * 只数「当前还活着的条目」是不够的 —— 一个**尽职**的宿主会把旧条目清掉（数量不变），
 * 一个**不尽职**的宿主会留下重复条目（数量变多）。真机症状来自后者，但我们无法验证
 * 宿主的注销语义，所以唯一能钉住的不变量是更上游的那条：**切语言不许再叫一次
 * `register()`**。这条与宿主实现无关。
 */
function fakeHost(): {
  ctx: Record<string, unknown>
  registrations: Registration[]
  registerCalls: Registration[]
  slotRegistrations: () => Registration[]
  slotRegisterCalls: () => Registration[]
} {
  const registrations: Registration[] = []
  const registerCalls: Registration[] = []
  const ctx = {
    // cordis effect：立刻执行，返回值当销毁函数（这里不需要销毁）。
    effect(register: () => (() => void) | void): () => void {
      const dispose = register()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    slots: {
      inject(_name: string, register: () => () => void): () => void {
        return register()
      },
      register(options: Registration, _component: unknown): () => void {
        registrations.push(options)
        registerCalls.push(options)
        return () => {
          const at = registrations.indexOf(options)
          if (at >= 0) registrations.splice(at, 1)
        }
      },
    },
    // 交接图集的节点注册：`apply` 里无条件调用一次。
    uiConversation: { events: { register(): void {} } },
  }
  return {
    ctx,
    registrations,
    registerCalls,
    slotRegistrations: () => registrations.filter(item => item.name === 'settings.section'),
    slotRegisterCalls: () => registerCalls.filter(item => item.name === 'settings.section'),
  }
}

/**
 * `installWorkspaceStyles()` 会碰 `document`，而 vitest 没配 jsdom。
 * 这一节测的是注册，不是样式，所以给个只回答「没有这个 style 标签」的最小壳。
 */
let previousDocument: unknown

beforeEach(() => {
  previousDocument = (globalThis as { document?: unknown }).document
  ;(globalThis as { document?: unknown }).document = {
    getElementById: (): null => null,
    createElement: (): Record<string, unknown> => ({ dataset: {} }),
    head: { appendChild: (): void => {} },
  }
})

afterEach(() => {
  ;(globalThis as { document?: unknown }).document = previousDocument
  setWorkspaceLocale('zh-CN')
})

describe('设置页里的「手机设置」一节', () => {
  it('只登记一次，且 id / order 稳定（宿主靠 id 去重，靠 order 排在手机访问之后）', () => {
    const host = fakeHost()
    apply(host.ctx as never)

    const section = host.slotRegistrations()
    expect(section).toHaveLength(1)
    expect(section[0]!.id).toBe('dsh-remote-bridge')
    expect(section[0]!.order).toBe(2)
  })

  it('标题跟着语言走，但**不重新注册**（重复登记就会整节出现两次）', () => {
    const host = fakeHost()
    apply(host.ctx as never)

    const [section] = host.slotRegistrations()
    expect(section).toBeDefined()
    expect(typeof section!.label).toBe('function')
    expect(section!.label!()).toBe(translate('zh-CN', 'phoneSettings'))

    setWorkspaceLocale('en')
    // 同一个 thunk 现取到英文 —— 这正是「不需要重注册」的依据。
    expect(section!.label!()).toBe(translate('en', 'phoneSettings'))

    setWorkspaceLocale('zh-CN')
    // 切了两次语言，宿主被叫 `register()` 的次数还是 1：旧实现（dispose + register）
    // 在这里会变成 3 —— 尽职的宿主看不出差别，不尽职的宿主就留下两条同 id 记录。
    expect(host.slotRegisterCalls()).toHaveLength(1)
    expect(host.slotRegistrations()).toHaveLength(1)
  })
})

/**
 * 设备行的草稿态必须**跟着服务端走**。
 *
 * 真机症状（2026-12-04）：勾选保存后再看还是未勾，要重启宿主才对上。
 * `DeviceRow` 原来用 `useState(props.device.…)` —— 只在挂载那一次读 props，而组件的
 * key 是 `device.id`，服务端换值不会重挂载 → 界面永远停在旧值。
 *
 * 这条用例读源码而不是渲染组件：vitest 没配 jsdom（渲染 React 组件要整套 DOM 壳），
 * 而这里要钉的是**结构形状**：必须有一段「非编辑态跟随 props」的同步逻辑，且它必须
 * **在编辑态跳过**（否则一轮轮询就能把用户正在改的勾选冲掉）。
 */
describe('设备行跟随服务端值', () => {
  const source = readFileSync(new URL('../src/client/cards/devices.tsx', import.meta.url), 'utf8')

  it('有一段 useEffect 在非编辑态把草稿态同步回服务端值', () => {
    const effect = /useEffect\(\(\) => \{([\s\S]*?)\}, \[props\.device, editing\]\)/.exec(source)
    expect(effect, 'devices.tsx 里找不到「跟随 props.device 同步草稿态」的 useEffect').not.toBeNull()
    const body = effect![1]!
    // 编辑态必须跳过：轮询会冲掉用户正在改的勾选。
    expect(body).toMatch(/if \(editing\) return/)
    // 三样草稿态都要跟回来：权限 scope、授权根、名字。
    expect(body).toMatch(/setScopes\(props\.device\.scopes\)/)
    expect(body).toMatch(/setRootIds\(props\.device\.rootIds\)/)
    expect(body).toMatch(/setName\(props\.device\.name\)/)
  })

  it('草稿态的初值仍然来自 props（首屏不能是空的）', () => {
    expect(source).toMatch(/useState<[^>]*>\(props\.device\.scopes\)/)
    expect(source).toMatch(/useState<[^>]*>\(props\.device\.rootIds\)/)
    expect(source).toMatch(/useState\(props\.device\.name\)/)
  })
})
