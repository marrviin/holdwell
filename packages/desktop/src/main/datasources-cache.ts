import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { TableInfoLite } from './datasources'
import { listTables } from './db-client'

/**
 * list_tables 结果缓存（主进程侧）。行数统计是秒级~分钟级的批量扫描（raw 库大表
 * 只有宽主键索引，COUNT(*) 要扫完整索引），不能每次进页面/重启应用都重数。
 *
 * 策略 stale-while-revalidate：
 * - 库文件签名（mtime/size/ino，含 -wal）未变 → 直接回缓存，不起 worker；
 * - 签名变了（如管道夜间写入）→ 先回旧缓存让界面秒开，后台重数，数完经 onUpdated 推送；
 * - 无缓存（首次）→ 正常等 worker 数完并写缓存。
 * 缓存落盘 userData，重启应用也能秒开。
 */

interface Signature {
  mtimeMs: number
  size: number
  ino: number
  walMtimeMs: number
  walSize: number
}

interface Entry {
  signature: Signature
  tables: TableInfoLite[]
  countedAt: string
}

let cacheFile = ''
let entries: Record<string, Entry> = {}
const refreshing = new Set<string>()

export function configureDatasourcesCache(opts: { cacheFile: string }): void {
  cacheFile = opts.cacheFile
  try {
    const parsed = JSON.parse(readFileSync(cacheFile, 'utf8')) as { entries?: Record<string, Entry> }
    entries = parsed.entries ?? {}
  } catch {
    entries = {} // 首次运行或文件损坏：当作无缓存
  }
}

/** 与 datasources.ts 的目录约定一致（那边跑在 worker，这里只取 stat 不开库） */
function dbSignature(name: string): Signature | null {
  const path = join(homedir(), '.holdwell', 'data', name + '.db')
  try {
    const st = statSync(path)
    let walMtimeMs = 0
    let walSize = 0
    try {
      const w = statSync(path + '-wal')
      walMtimeMs = w.mtimeMs
      walSize = w.size
    } catch {
      // 无 -wal（已 checkpoint 清理）
    }
    return { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, walMtimeMs, walSize }
  } catch {
    return null // 库文件不存在（可能被外部删除）
  }
}

function sameSignature(a: Signature, b: Signature): boolean {
  return (
    a.mtimeMs === b.mtimeMs &&
    a.size === b.size &&
    a.ino === b.ino &&
    a.walMtimeMs === b.walMtimeMs &&
    a.walSize === b.walSize
  )
}

function save(): void {
  if (!cacheFile) return
  const tmp = cacheFile + '.tmp'
  writeFileSync(tmp, JSON.stringify({ version: 1, entries }))
  renameSync(tmp, cacheFile)
}

function refresh(name: string, onUpdated?: (tables: TableInfoLite[]) => void): void {
  if (refreshing.has(name)) return
  refreshing.add(name)
  // 数之前取签名：数的过程中库被写入时，缓存签名与文件现状不符，下次打开会重数
  const signature = dbSignature(name)
  void listTables(name)
    .then((tables) => {
      if (signature) {
        entries[name] = { signature, tables, countedAt: new Date().toISOString() }
        save()
      }
      onUpdated?.(tables)
    })
    .catch(() => {
      // 数失败（库被删/锁超时）：保留旧缓存，下次打开再试
    })
    .finally(() => refreshing.delete(name))
}

export function listTablesCached(
  name: string,
  onUpdated?: (tables: TableInfoLite[]) => void,
): Promise<TableInfoLite[]> {
  const entry = entries[name]
  const signature = dbSignature(name)
  if (entry && signature && sameSignature(entry.signature, signature)) {
    return Promise.resolve(entry.tables)
  }
  if (entry) {
    refresh(name, onUpdated)
    return Promise.resolve(entry.tables)
  }
  // 首次：等真实计数（db-client 会去重并发相同请求），成功后写缓存
  return listTables(name).then((tables) => {
    if (signature) {
      entries[name] = { signature, tables, countedAt: new Date().toISOString() }
      save()
    }
    return tables
  })
}

/** 删库后清掉对应缓存条目 */
export function invalidateDatasourcesCache(name: string): void {
  delete entries[name]
  save()
}