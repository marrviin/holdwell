import { mkdirSync, readdirSync, renameSync, statSync } from 'node:fs'
import { appendFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/**
 * 数据源管理：加载 ~/.holdwell/data/ 下的 SQLite 数据库（与 ashare 数据管道共用该目录，
 * 只浏览不写入管道库）。不要改回 userData/databases——Chromium 启动时会把该目录
 * 当作遗留 WebSQL 存储清理掉（实测整个目录连文件一起消失）。
 *
 * 本文件只跑在 worker 线程里（db-worker.ts）：DatabaseSync 是同步 API，大表 COUNT(*)
 * 秒级起步，放主进程会冻结整个应用。主进程经 db-client.ts 调用，不要直接 import 这里。
 * 同理禁止 import electron——worker 线程里没有 app。
 */

const DB_EXT = '.db'

export interface DbInfo {
  name: string
  sizeBytes: number
  tableCount: number
  createdAt: string
}

export interface TableInfoLite {
  name: string
  rowCount: number
}

export interface ColumnInfo {
  name: string
  type: string
  notnull: boolean
  pk: boolean
  /** 默认值表达式原文（如 datetime('now')），无默认值为 null */
  dflt: string | null
}

export interface TableDetail {
  columns: ColumnInfo[]
  indexes: { name: string; unique: boolean; columns: string[] }[]
  /** 显式外键约束（PRAGMA foreign_key_list） */
  foreignKeys: { table: string; from: string; to: string }[]
  ddl: string
  rowCount: number
}

export interface TablePage {
  columns: string[]
  /** 与 columns 一一对应的 SQLite 列类型（INT/TEXT/...） */
  types: string[]
  rows: Record<string, unknown>[]
  total: number
  offset: number
  limit: number
}

function databasesDir(): string {
  const dir = join(homedir(), '.holdwell', 'data')
  mkdirSync(dir, { recursive: true })
  return dir
}

function resolveDbPath(name: string): string {
  if (!/^[\w-]{1,64}$/.test(name)) {
    throw new Error('数据库名只能包含字母、数字、下划线和中划线，长度 1-64')
  }
  return join(databasesDir(), name + DB_EXT)
}

function quoteIdent(id: string): string {
  return '"' + id.replace(/"/g, '""') + '"'
}

/** 打开（必要时创建）数据库；用完必须 close。
 * timeout 是 busy_timeout：node:sqlite 默认 0，遇锁立刻抛 "database is locked"。
 * 本应用高频开合连接 + 多 worker 并发，WAL checkpoint/shm 初始化窗口必然撞锁，
 * 必须给等待时间（实测默认值下 400 次并发操作锁错误 27 次，5s 超时后归零）。 */
function openDb(path: string, readOnly = false): DatabaseSync {
  return new DatabaseSync(path, { readOnly, timeout: 5000 })
}

/** 从库内读出全部用户表名（作为标识符白名单） */
function tableWhitelist(db: DatabaseSync): Set<string> {
  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    )
    .all() as { name: string }[]
  return new Set(rows.map((r) => r['name']))
}

/** 校验并返回真实存在的表名（防注入：不在白名单即拒绝） */
function validateTable(db: DatabaseSync, table: string): string {
  if (!tableWhitelist(db).has(table)) {
    throw new Error(`表 ${table} 不存在`)
  }
  return table
}

function readTableNames(db: DatabaseSync): string[] {
  return [...tableWhitelist(db)].sort()
}

function readColumns(db: DatabaseSync, table: string): ColumnInfo[] {
  const rows = db
    .prepare(`PRAGMA table_info(${quoteIdent(table)})`)
    .all() as Record<string, unknown>[]
  return rows.map((r) => ({
    name: String(r['name']),
    type: String(r['type'] ?? ''),
    notnull: Number(r['notnull']) === 1,
    pk: Number(r['pk']) > 0,
    dflt: r['dflt_value'] == null ? null : String(r['dflt_value']),
  }))
}

function rowCount(db: DatabaseSync, table: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`)
    .get() as { n: number }
  return row['n']
}

export function listDatabases(): DbInfo[] {
  const dir = databasesDir()
  return readdirSync(dir)
    .filter((f) => f.endsWith(DB_EXT))
    .map((file) => {
      const path = join(dir, file)
      const st = statSync(path)
      let tableCount = 0
      try {
        const db = openDb(path, true)
        tableCount = tableWhitelist(db).size
        db.close()
      } catch {
        tableCount = -1 // 库损坏/被占用时显示为未知
      }
      return {
        name: file.slice(0, -DB_EXT.length),
        sizeBytes: st.size,
        tableCount,
        createdAt: st.birthtime.toISOString().slice(0, 10),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function createDatabase(name: string): DbInfo {
  const path = resolveDbPath(name)
  if (statSyncOrNull(path)) {
    throw new Error(`数据库 ${name} 已存在`)
  }
  const db = openDb(path)
  db.close()
  const info = listDatabases().find((d) => d.name === name)
  if (!info) throw new Error(`数据库 ${name} 创建后读取失败`)
  return info
}

function statSyncOrNull(path: string): ReturnType<typeof statSync> | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** 打开已存在的库做只读操作；文件不在时给出可理解的错误（可能被外部删除） */
function openExistingDb(path: string, name: string): DatabaseSync {
  if (!statSyncOrNull(path)) {
    throw new Error(`数据库 ${name} 不存在（可能已被删除）`)
  }
  return openDb(path, true)
}

/** 删除 = 移入 ~/.holdwell/data/.trash/（加时间戳防覆盖），可手动找回 */
export function deleteDatabase(name: string): { trashedAs: string } {
  const path = resolveDbPath(name)
  if (!statSyncOrNull(path)) {
    throw new Error(`数据库 ${name} 不存在`)
  }
  const trashDir = join(databasesDir(), '.trash')
  mkdirSync(trashDir, { recursive: true })
  const trashedAs = `${name}.${Date.now()}${DB_EXT}`
  renameSync(path, join(trashDir, trashedAs))
  return { trashedAs }
}

export function listTables(name: string): TableInfoLite[] {
  const db = openExistingDb(resolveDbPath(name), name)
  try {
    return readTableNames(db).map((t) => ({
      name: t,
      rowCount: rowCount(db, t),
    }))
  } finally {
    db.close()
  }
}

export function describeTable(
  name: string,
  table: string,
  opts: { metaOnly?: boolean } = {},
): TableDetail {
  const db = openExistingDb(resolveDbPath(name), name)
  try {
    validateTable(db, table)
    const indexRows = db
      .prepare(`PRAGMA index_list(${quoteIdent(table)})`)
      .all() as Record<string, unknown>[]
    const indexes = indexRows
      .filter((r) => String(r['origin']) !== 'pk')
      .map((r) => {
        const cols = db
          .prepare(`PRAGMA index_info(${quoteIdent(String(r['name']))})`)
          .all() as Record<string, unknown>[]
        return {
          name: String(r['name']),
          unique: Number(r['unique']) === 1,
          columns: cols.map((c) => String(c['name'])),
        }
      })
    const ddlRow = db
      .prepare(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`,
      )
      .get(table) as { sql: string } | undefined
    const fkRows = db
      .prepare(`PRAGMA foreign_key_list(${quoteIdent(table)})`)
      .all() as Record<string, unknown>[]
    const foreignKeys = fkRows.map((r) => ({
      table: String(r['table']),
      from: String(r['from']),
      to: r['to'] == null ? '' : String(r['to']),
    }))
    return {
      columns: readColumns(db, table),
      indexes,
      foreignKeys,
      ddl: ddlRow?.['sql'] ?? '',
      // metaOnly：数据页只为拿列元数据时跳过大表 COUNT(*)（千万行秒级起步）
      rowCount: opts.metaOnly ? -1 : rowCount(db, table),
    }
  } finally {
    db.close()
  }
}

export function queryTable(
  name: string,
  table: string,
  opts: { offset?: number; limit?: number; orderBy?: string; orderDir?: 'asc' | 'desc' } = {},
): TablePage {
  const offset = Math.max(0, Math.floor(opts.offset ?? 0))
  const limit = Math.min(500, Math.max(1, Math.floor(opts.limit ?? 200)))
  const db = openExistingDb(resolveDbPath(name), name)
  try {
    validateTable(db, table)
    const columns = readColumns(db, table)
    const total = rowCount(db, table)

    let orderSql = ''
    if (opts.orderBy) {
      const col = columns.find((c) => c.name === opts.orderBy)
      if (!col) throw new Error(`排序列 ${opts.orderBy} 不存在`)
      const dir = opts.orderDir === 'desc' ? 'DESC' : 'ASC'
      orderSql = ` ORDER BY ${quoteIdent(col.name)} ${dir}`
    }

    const stmt = db.prepare(
      `SELECT * FROM ${quoteIdent(table)}${orderSql} LIMIT ? OFFSET ?`,
    )
    const rows = stmt.all(limit, offset) as Record<string, unknown>[]
    return {
      columns: columns.map((c) => c.name),
      types: columns.map((c) => c.type),
      rows,
      total,
      offset,
      limit,
    }
  } finally {
    db.close()
  }
}

export interface SqlResult {
  columns: string[]
  rows: Record<string, unknown>[]
  rowCount: number
  /** 结果超过 limit 被截断 */
  truncated: boolean
  limit: number
}

const SQL_ALLOWED = /^(select|with|values|pragma)\b/i

/** 只读 SQL 查询：连接本身 readOnly（写操作被数据库物理拒绝），语句限单条
 *  SELECT/WITH/VALUES/PRAGMA。非 PRAGMA 语句统一包一层 LIMIT，多语句会因
 *  包装产生语法错误被拒绝。PRAGMA 结果集很小，直接执行后截断。 */
export function executeSql(
  name: string,
  sql: string,
  limit = 200,
): SqlResult {
  const max = Math.min(1000, Math.max(1, Math.floor(limit)))
  const trimmed = sql.trim().replace(/;\s*$/, '')
  if (!trimmed) throw new Error('SQL 不能为空')
  if (!SQL_ALLOWED.test(trimmed)) {
    throw new Error(
      '只允许只读查询（SELECT / WITH / VALUES / PRAGMA）；本连接为只读，写入语句会被数据库拒绝',
    )
  }
  const db = openExistingDb(resolveDbPath(name), name)
  try {
    const isPragma = /^pragma\b/i.test(trimmed)
    // LIMIT ? 必须占位符化：node:sqlite 给无占位符语句传参会报 column index out of range
    const stmt = db.prepare(
      isPragma ? trimmed : `SELECT * FROM (${trimmed}) LIMIT ?`,
    )
    const rows = (isPragma
      ? stmt.all()
      : stmt.all(max + 1)) as Record<string, unknown>[]
    const truncated = !isPragma && rows.length > max
    return {
      columns: stmt.columns().map((c) => c.name),
      rows: truncated ? rows.slice(0, max) : rows,
      rowCount: truncated ? max : rows.length,
      truncated,
      limit: max,
    }
  } finally {
    db.close()
  }
}

/** 流式导出整表为 CSV（分块落盘，十万行级不占内存）；exportsDir 由主进程注入 */
export function exportTableCsv(
  name: string,
  table: string,
  exportsDir: string,
): { filePath: string; rows: number } {
  const db = openExistingDb(resolveDbPath(name), name)
  mkdirSync(exportsDir, { recursive: true })
  const filePath = join(exportsDir, `${name}.${table}.${Date.now()}.csv`)

  const csvField = (v: unknown): string => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }

  let written = 0
  try {
    validateTable(db, table)
    const columns = readColumns(db, table)
    writeFileSync(
      filePath,
      '\uFEFF' + columns.map((c) => csvField(c.name)).join(',') + '\n',
    )
    const stmt = db.prepare(`SELECT * FROM ${quoteIdent(table)}`)
    let buffer: string[] = []
    for (const row of stmt.iterate() as IterableIterator<Record<string, unknown>>) {
      buffer.push(columns.map((c) => csvField(row[c.name])).join(','))
      written++
      if (buffer.length >= 1000) {
        appendFileSync(filePath, buffer.join('\n') + '\n')
        buffer = []
      }
    }
    if (buffer.length) appendFileSync(filePath, buffer.join('\n') + '\n')
  } finally {
    db.close()
  }
  return { filePath, rows: written }
}
