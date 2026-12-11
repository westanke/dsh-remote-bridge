/**
 * `dshRuntimeVersion` 单测：从入口路径的 node_modules 解析内核版本。
 *
 * 为什么要有它：`host` 帧的 dshVersion 曾把桥版本冒充内核版本（语义错误，客户端拿它
 * 预填插件豁免必然被内核拒）。这个探针的解析规则有回退链，回退错了会静默给出错误版本，
 * 所以每条分支都要有断言。
 */
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { dshRuntimeVersion } from '../src/host/runtime-version.ts'

const temps: string[] = []

afterEach(async () => {
  const { rm } = await import('node:fs/promises')
  await Promise.all(temps.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function fixture(entryName: string, packages: Record<string, string>): Promise<string> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'daw-runtime-version-'))
  temps.push(base)
  const entry = path.join(base, entryName)
  await writeFile(entry, '#!/usr/bin/env node\n')
  for (const [spec, version] of Object.entries(packages)) {
    const dir = path.join(base, 'node_modules', spec)
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: spec, version }))
  }
  return entry
}

describe('dshRuntimeVersion', () => {
  it('从入口路径的 node_modules 解析出内核版本', async () => {
    const entry = await fixture('bin.js', {
      '@deepseek-ai/dsh-app-boot': '0.2.2-rc.5',
      '@deepseek-ai/dsh': '0.2.2-rc.5',
    })
    expect(dshRuntimeVersion(entry)).toBe('0.2.2-rc.5')
  })

  it('入口目录下没有这些包时返回 null，不回落任何桥侧版本', async () => {
    const entry = await fixture('bin.js', {})
    expect(dshRuntimeVersion(entry)).toBeNull()
  })

  it('入口路径不存在时也返回 null（嵌入式/测试启动）', () => {
    expect(dshRuntimeVersion('/nonexistent/dsh/bin.js')).toBeNull()
    expect(dshRuntimeVersion('')).toBeNull()
  })

  it('两个候选包都在时优先取 app-boot（内核 getDshRuntimeVersion 读的就是它）', async () => {
    const entry = await fixture('bin.js', {
      '@deepseek-ai/dsh-app-boot': '1.2.3',
      '@deepseek-ai/dsh': '9.9.9',
    })
    expect(dshRuntimeVersion(entry)).toBe('1.2.3')
  })
})
