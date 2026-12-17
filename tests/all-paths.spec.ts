/**
 * 「授权全部路径」（`src/host/all-paths.ts`）的回归用例。
 *
 * 3.0.0 起取消设备权限体系（用户要求）：`allowAllPathsFor()` 恒为 true，
 * `rootsForPrincipal()` 返回全部已登记根，设备 scopes 恒为全量。所有已配对设备等价，
 * 不再有「逐设备授权位」或跨设备隔离。这一份钉住的是：
 *
 * 1. **所有设备都能看到全部已登记根**：不再按设备的 rootIds 过滤；
 * 2. **所有设备等价**：根外路径对任何设备都返回 `PATH_OUTSIDE_ROOTS`（`rootsForPrincipal()`
 *    只返回已登记根，不含合成盘符根），不再有「某台设备独占外部路径」的差别；
 * 3. **解析与授权分离**：`rootsForResolution()` 仍包含合成根（按会话 id 缓存、与设备无关）。
 *
 * 仍然保留的路径逃逸断言（如 `..` 穿越合成根）与权限模型无关，必须继续拒绝。
 *
 * 用假的 `res` 直接调路由函数，不起 HTTP 服务器 —— 这一层要验的是**判据**，
 * 传输层（回环管理员门禁）由 `admin-loopback-escalation.spec.ts` 覆盖。
 */
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { TestCleanup } from './test-cleanup.ts'
import {
  allPathsRoots,
  allowAllPathsFor,
  isAllPathsRootId,
  rootsForPrincipal,
  rootsForResolution,
  syntheticRootFor,
} from '../src/host/all-paths.ts'
import { AuthService } from '../src/host/auth.ts'
import { WorkspaceDatabase } from '../src/host/database.ts'
import { FileService } from '../src/host/file-service.ts'
import { ApiError } from '../src/host/errors.ts'
import { manageDevicesAndAccess } from '../src/host/routes/devices.ts'
import { authorizedRoots, manageRoots, requireRoot, rootsApi } from '../src/host/routes/files.ts'
import { type ApiRouteCtx } from '../src/host/routes/shared.ts'
import { type DevicePrincipal, DEVICE_SCOPES } from '../src/shared/contracts.ts'

const cleanup = new TestCleanup()

afterEach(async () => {
  await cleanup.dispose()
})

interface FakeResponse {
  status: number
  body: string
  headers: Record<string, string>
  /** 流式响应读完（`pipe` 触发 `end` 之后）才 resolve；非流式用例不用等它。 */
  done: Promise<void>
}

/**
 * 只实现路由用到的那几个方法，够断言状态码与 body。
 *
 * 必须是**真的可写流**：`dispatchContent` 读文件那条路是
 * `files.streamContent(descriptor).pipe(res)`（`src/host/routes/files.ts`），
 * 一个只有 `end()` 的普通对象会炸在 `dest.on is not a function`。
 * 写完的字节攒在 `chunks` 里，`end()` 时拼成 `out.body`。
 */
function fakeRes(): { res: unknown; out: FakeResponse } {
  const chunks: Buffer[] = []
  let markDone = (): void => {}
  const out: FakeResponse = {
    status: 0,
    body: '',
    headers: {},
    done: new Promise<void>(resolve => { markDone = resolve }),
  }
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(Buffer.from(chunk))
      done()
    },
    final(done) {
      out.body = Buffer.concat(chunks).toString('utf8')
      markDone()
      done()
    },
  })
  const streamEnd = sink.end.bind(sink) as (...args: unknown[]) => unknown
  const res = Object.assign(sink, {
    setHeader: (name: string, value: string) => { out.headers[name.toLowerCase()] = value },
    writeHead: (status: number, headers?: Record<string, string>) => {
      out.status = status
      for (const [name, value] of Object.entries(headers ?? {})) out.headers[name.toLowerCase()] = value
      return res
    },
    end: (chunk?: unknown) => {
      if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      return streamEnd()
    },
  })
  return { res, out }
}

/** 造一个设备主体。`allowAllPaths` 在这里显式给出 —— 判据只认 principal，不查库。 */
function devicePrincipal(options: {
  id: string
  rootIds: string[]
  allowAllPaths?: boolean
}): DevicePrincipal {
  return {
    kind: 'device',
    id: options.id,
    name: `Phone ${options.id}`,
    scopes: new Set(DEVICE_SCOPES),
    rootIds: new Set(options.rootIds),
    allowAllPaths: options.allowAllPaths === true,
  }
}

async function harness() {
  const base = await mkdtemp(path.join(os.tmpdir(), 'daw-allpaths-'))
  cleanup.dir(base)
  const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
  const files = new FileService(database, () => undefined)
  const auth = new AuthService(database)
  /** 授权根：只有 base/root 这一棵，根外的 base/outside 默认碰不到。 */
  const rootDir = path.join(base, 'root')
  const outsideDir = path.join(base, 'outside')
  await mkdir(rootDir)
  await mkdir(outsideDir)
  await writeFile(path.join(rootDir, 'inside.txt'), 'inside')
  await writeFile(path.join(outsideDir, 'outside.txt'), 'outside')
  const root = await database.addRoot(rootDir, 'Root')
  const options = { database, auth, files, maxUploadBytes: 1024 * 1024 }
  /** 造一份路由上下文：假 `res` 会跟着返回，断言时直接读 `out`。`body` 走异步迭代器，与 `readBytes` 的读法一致。 */
  const callWith = (principal: DevicePrincipal, pathname: string, method = 'GET', body?: unknown) => {
    const { res, out } = fakeRes()
    const text = body === undefined ? '' : JSON.stringify(body)
    const req = body === undefined
      ? { method, headers: {} }
      : {
          method,
          headers: { 'content-length': String(Buffer.byteLength(text)) },
          async *[Symbol.asyncIterator]() {
            yield Buffer.from(text)
          },
        }
    const ctx = {
      options,
      bff: {} as never,
      req,
      res,
      url: new URL(`http://127.0.0.1${pathname}`),
      method,
      pathname: new URL(`http://127.0.0.1${pathname}`).pathname,
      requestId: 'req-1',
      principal,
    } as unknown as ApiRouteCtx
    return { ctx, out }
  }
  /** 库里真配对出来的一台设备（给管理面 PATCH 用；判据用例用 `devicePrincipal()` 手造）。 */
  const pairDevice = (name: string) => database.exchangePairing(
    database.createPairing([root.id], ['chat.read', 'files.read']).code,
    name,
  ).device
  const granted = devicePrincipal({ id: 'device-granted', rootIds: [root.id], allowAllPaths: true })
  const plain = devicePrincipal({ id: 'device-plain', rootIds: [root.id] })
  return {
    base, database, files, options, root, rootDir, outsideDir,
    granted, plain, pairDevice, callWith,
  }
}

function resolveQuery(target: string): string {
  return `/api/v1/roots/resolve?path=${encodeURIComponent(target)}`
}

describe('all-paths authorization for every paired device', () => {
  it('is on for every device: all devices see all registered roots and synthetic roots exist for resolution', async () => {
    const h = await harness()
    expect(allowAllPathsFor(h.plain)).toBe(true)
    // 授权面：所有设备都看得见全部已登记根，不再按 rootIds 过滤。
    expect(rootsForPrincipal(h.database, h.plain).map(root => root.id)).toEqual([h.root.id])
    // 解析面：合成根恒在（解析与授权分离的不变式）。
    expect(rootsForResolution(h.database).map(root => root.id)).toContain(h.root.id)
    expect(allPathsRoots().length).toBeGreaterThan(0)
    expect(allPathsRoots().every(root => isAllPathsRootId(root.id))).toBe(true)
    for (const synthetic of allPathsRoots()) {
      expect(path.isAbsolute(synthetic.realPath)).toBe(true)
    }
  })

  it('rejects an outside path for every device equally', async () => {
    const h = await harness()
    const target = resolveQuery(path.join(h.outsideDir, 'outside.txt'))
    // 3.0.0 起所有设备等价：根外路径不在任何已登记根内，一律拒绝。
    for (const device of [h.granted, h.plain]) {
      const { ctx } = h.callWith(device, target)
      await expect(rootsApi(ctx)).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOTS' })
    }
  })

  it('serves a registered root to every device, with no per-device bit', async () => {
    const h = await harness()
    const target = resolveQuery(path.join(h.rootDir, 'inside.txt'))

    for (const device of [h.granted, h.plain]) {
      // 同一台桥、同一个已登记根下的路径 —— 所有设备都能解析。
      const { ctx, out } = h.callWith(device, target)
      await rootsApi(ctx)
      expect(out.status).toBe(200)
      const body = JSON.parse(out.body) as { rootId: string; path: string }
      expect(body.rootId).toBe(h.root.id)

      // 解析出来的 rootId + 相对路径必须真能取到字节。
      const { ctx: contentCtx, out: contentOut } = h.callWith(
        device,
        `/api/v1/roots/${encodeURIComponent(body.rootId)}/content?path=${encodeURIComponent(body.path)}`,
      )
      await rootsApi(contentCtx)
      await contentOut.done
      expect(contentOut.status).toBe(200)
      expect(contentOut.body).toBe('inside')
    }
  })

  it('still refuses .. escapes through a synthetic root', async () => {
    const h = await harness()
    const rootId = encodeURIComponent(allPathsRoots()[0]!.id)
    const { ctx } = h.callWith(h.granted, `/api/v1/roots/${rootId}/content?path=../../etc/passwd`)
    await expect(rootsApi(ctx)).rejects.toMatchObject({ status: 400, code: 'PATH_INVALID' })
  })

  it('lets every device see a root it was never granted', async () => {
    const h = await harness()
    const stranger = devicePrincipal({ id: 'device-stranger', rootIds: ['some-other-root'] })
    const target = h.rootDir
    const { ctx, out } = h.callWith(stranger, resolveQuery(target))
    await rootsApi(ctx)
    expect(out.status).toBe(200)
    // 设备根授权被忽略，所有已登记根都可见（最长匹配命中 h.root）。
    expect(authorizedRoots(ctx, stranger).map(root => root.id)).toContain(h.root.id)
    expect(requireRoot(ctx, stranger, h.root.id).id).toBe(h.root.id)
  })

  it('flips the bit through PATCH /manage/devices/:id and audits device.allow_all_paths', async () => {
    const h = await harness()
    const device = h.pairDevice('Phone')
    expect(device.allowAllPaths).toBe(false)

    // 只给 allowAllPaths：不必先把整套根授权读出来再原样写回。
    const on = h.callWith(h.granted, `/manage/devices/${device.id}`, 'PATCH', { allowAllPaths: true })
    expect(await manageDevicesAndAccess(on.ctx as never)).toBe(true)
    expect(on.out.status).toBe(200)
    expect((JSON.parse(on.out.body) as { allowAllPaths: boolean }).allowAllPaths).toBe(true)
    expect(h.database.listDevices().find(item => item.id === device.id)?.allowAllPaths).toBe(true)
    expect(h.database.listDevices().find(item => item.id === device.id)?.rootIds).toEqual([h.root.id])
    expect(h.database.listAudit(50).some(row => row.action === 'device.allow_all_paths')).toBe(true)

    // 关回去：同一个入口，审计再落一条（收权也是事件）。
    const off = h.callWith(h.granted, `/manage/devices/${device.id}`, 'PATCH', { allowAllPaths: false })
    await manageDevicesAndAccess(off.ctx as never)
    expect((JSON.parse(off.out.body) as { allowAllPaths: boolean }).allowAllPaths).toBe(false)

    // 类型必须真的校验：字符串会被拒，而不是被 Sqlite 当 1 收下。
    const bad = h.callWith(h.granted, `/manage/devices/${device.id}`, 'PATCH', { allowAllPaths: 'yes' })
    await expect(manageDevicesAndAccess(bad.ctx as never)).rejects.toBeInstanceOf(ApiError)
  })

  it('keeps the bit when a scope update omits it, and /manage/all-paths is gone', async () => {
    const h = await harness()
    const device = h.pairDevice('Phone')
    h.database.setDeviceAllowAllPaths(device.id, true)

    // 只改 scope/根：缺省的 allowAllPaths 必须保持原值（不能顺手带回默认）。
    const update = h.callWith(h.granted, `/manage/devices/${device.id}`, 'PATCH', {
      scopes: ['chat.read'],
      rootIds: [h.root.id],
    })
    await manageDevicesAndAccess(update.ctx as never)
    expect(h.database.listDevices().find(item => item.id === device.id)?.allowAllPaths).toBe(true)

    // host 级端点已删除：文件路由不再认这条路径（不匹配 → 交给下一个族 → 最终 404）。
    const gone = h.callWith(h.granted, '/manage/all-paths')
    expect(await manageRoots(gone.ctx)).toBe(false)
    const gonePut = h.callWith(h.granted, '/manage/all-paths', 'PUT', { enabled: true })
    expect(await manageRoots(gonePut.ctx)).toBe(false)
  })

  it('reports the bit on the device view so the panel can render it', async () => {
    const h = await harness()
    const device = h.pairDevice('Phone')
    const view = h.database.listDevices().find(item => item.id === device.id)
    expect(view?.allowAllPaths).toBe(false)
    const enabled = h.database.setDeviceAllowAllPaths(device.id, true)
    expect(enabled.allowAllPaths).toBe(true)
    expect(syntheticRootFor(allPathsRoots()[0]!.id)?.realPath).toBe(allPathsRoots()[0]!.realPath)
  })
})
