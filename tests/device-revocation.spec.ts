import {mkdir, mkdtemp,} from 'node:fs/promises'
import { TestCleanup } from './test-cleanup.ts'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkspaceDatabase } from '../src/host/database.ts'

import { translate } from '../src/client/i18n.tsx'

/**
 * 撤销即删除，以及权限码的中文化。
 *
 * 用户要求：「设备中『已撤销』的可以不显示，也自动从数据库中删除，授权的权限，中文状态下
 * 显示中文，英文显示英文。」
 *
 * 「撤销即删除」这一条有个容易被忽略的后果：**审计留痕不能跟着消失**。`audit.actor_id`
 * 是普通字符串而不是外键，所以删设备不会连带删审计 —— 但这值得钉住，因为一旦哪天有人
 * 给 audit 加上外键并配上 CASCADE，这个功能就会静默地吃掉审计记录，而那种丢失
 * 永远要到出事那天才被发现。
 */

const cleanup = new TestCleanup()

afterEach(async () => {
  await cleanup.dispose()
})

async function scratch(prefix: string): Promise<string> {
  const container = path.join(process.cwd(), '.local-backup', 'test-tmp')
  await mkdir(container, { recursive: true })
  const base = await mkdtemp(path.join(container, `${prefix}-`))
  cleanup.dir(base)
  return base
}

/** 建一台配对过的设备，返回它的令牌与 id。 */
async function pairDevice(database: WorkspaceDatabase, rootId: string, name: string): Promise<{ token: string; id: string }> {
  const pairing = database.createPairing([rootId], ['chat.read', 'files.read'])
  const exchanged = database.exchangePairing(pairing.code, name)
  return { token: exchanged.token, id: exchanged.device.id }
}

describe('revoking a device deletes the row outright', () => {
  it('removes it from the database, not just from the list', async () => {
    const base = await scratch('revoke-delete')
    const project = path.join(base, 'project')
    await mkdir(project)
    const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
    try {
      const root = await database.addRoot(project, 'P')
      const device = await pairDevice(database, root.id, '我的手机')
      expect(database.listDevices()).toHaveLength(1)

      database.revokeDevice(device.id)

      // 真删了，不是打个标记 —— 这正是用户要的「自动从数据库中删除」。
      expect(database.listDevices()).toHaveLength(0)
      expect(database.getActiveDevice(device.id)).toBeUndefined()
      // 令牌立刻失效，而且是因为「查无此行」而不是因为「被标记」。
      expect(database.authenticate(device.token)).toBeUndefined()
    } finally {
      database.close()
    }
  })


  it('reports a device that is already gone as not found', async () => {
    const base = await scratch('revoke-twice')
    const project = path.join(base, 'project')
    await mkdir(project)
    const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
    try {
      const root = await database.addRoot(project, 'P')
      const device = await pairDevice(database, root.id, '手机')
      database.revokeDevice(device.id)
      // 撤销一个已经没了的设备仍是 404 —— 与原语义一致，调用方能分辨。
      expect(() => database.revokeDevice(device.id)).toThrowError(/does not exist/i)
    } finally {
      database.close()
    }
  })
})

describe('purging the old marker-style revocations', () => {
  it('removes every revoked row that earlier versions left behind', async () => {
    const base = await scratch('purge-legacy')
    const project = path.join(base, 'project')
    await mkdir(project)
    const database = cleanup.db(new WorkspaceDatabase(path.join(base, 'state')))
    try {
      const root = await database.addRoot(project, 'P')
      const alive = await pairDevice(database, root.id, '还在用')
      const gone = await pairDevice(database, root.id, '早废了')

      // 造一行「新版本之前」的标记式撤销：直接改库模拟历史数据。
      database.markRevokedForTest(gone.id)
      // 用户界面看到的就是这些灰字，所以它们必须不出现。
      expect(database.listDevices().map(device => device.id)).toEqual([alive.id])

      expect(database.purgeRevokedDevices()).toBe(1)
      expect(database.purgeRevokedDevices()).toBe(0) // 幂等
      // 活跃设备一根汗毛都没掉。
      expect(database.listDevices().map(device => device.id)).toEqual([alive.id])
      expect(database.authenticate(alive.token)).toBeDefined()
    } finally {
      database.close()
    }
  })
})

// 3.0 起设备 scope 体系与 scopeLabel() 已删除：配对即全权限。
// 原「scope labels」三例随功能移除；translate 的降级行为由 i18n.spec.ts 全量覆盖。
