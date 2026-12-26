import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

import type { DbInfo, SqlResult, TableDetail, TableInfoLite, TablePage } from './datasources'

/**
 * DB 操作的主进程客户端：把同步 SQLite 工作转发给 worker 线程池（db-worker.ts），
 * 避免大表 COUNT(*) 冻结主进程。函数签名与 datasources.ts 的原实现一致，只是变成
 * Promise——命令层（commands.ts）从这里 import，禁止直接用 datasources.ts。
 *
 * 调度规则（缺一会重现「点表右侧一直空白」的队头阻塞）：
 * 1. 在途去重：相同 op+参数共享同一个 Promise（StrictMode 双执行、UI/MCP 并发都会重复派发）；
 * 2. 交互优先：query/describe 等交互任务插队到 list_tables 等后台批量任务之前；
 * 3. 后台限并发：后台任务最多 MAX_BACKGROUND 个，永远留 worker 响应点击。
 */

const MAX_WORKERS = 3
const MAX_BACKGROUND = 2

type Priority = 'interactive' | 'background'

interface Task {
  op: string
  args?: unknown
  priority: Priority
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

interface Slot {
  worker: Worker
  task: Task | null
}

const slots: Slot[] = []
const queue: Task[] = []
const inflight = new Map<string, Promise<unknown>>()
let runningBackground = 0
let exportsDir = ''

/** 在任何 DB 命令调用前注入运行参数（命令注册处调用一次） */
export function configureDbClient(opts: { exportsDir: string }): void {
  exportsDir = opts.exportsDir
}

function spawnSlot(): Slot {
  const worker = new Worker(join(__dirname, 'db-worker.js'), {
    workerData: { exportsDir },
  })
  worker.unref() // 不阻止应用自然退出
  const slot: Slot = { worker, task: null }

  worker.on('message', (msg: { ok: boolean; result?: unknown; error?: string }) => {
    const task = slot.task
    slot.task = null
    if (task) {
      if (task.priority === 'background') runningBackground--
      if (msg.ok) task.resolve(msg.result)
      else task.reject(new Error(msg.error ?? 'DB 操作失败'))
    }
    pump()
  })

  // worker 崩溃/意外退出：reject 在途任务并移出池子，后续任务自动起新 worker
  const fail = (error: Error) => {
    const idx = slots.indexOf(slot)
    if (idx >= 0) slots.splice(idx, 1)
    if (slot.task) {
      if (slot.task.priority === 'background') runningBackground--
      slot.task.reject(error)
      slot.task = null
    }
    void worker.terminate()
    pump()
  }
  worker.on('error', fail)
  worker.on('exit', (code) => {
    if (slots.includes(slot)) fail(new Error(`DB worker 意外退出 (code ${code})`))
  })

  slots.push(slot)
  return slot
}

function pump(): void {
  for (;;) {
    // 先找交互任务；没有交互任务时才派后台任务，且后台并发不超上限
    let idx = queue.findIndex((t) => t.priority === 'interactive')
    if (idx < 0) {
      if (runningBackground >= MAX_BACKGROUND) return
      idx = queue.findIndex((t) => t.priority === 'background')
    }
    if (idx < 0) return
    const idle = slots.find((s) => s.task === null)
    const slot = idle ?? (slots.length < MAX_WORKERS ? spawnSlot() : null)
    if (!slot) return
    const task = queue.splice(idx, 1)[0]
    if (!task) return
    slot.task = task
    if (task.priority === 'background') runningBackground++
    slot.worker.postMessage({ op: task.op, args: task.args })
  }
}

function call<T>(op: string, args?: unknown, priority: Priority = 'interactive'): Promise<T> {
  // 在途去重：完全相同的请求共享结果，避免重复的慢查询占满 worker
  const key = `${op}:${JSON.stringify(args ?? null)}`
  const hit = inflight.get(key)
  if (hit) return hit as Promise<T>
  const p = new Promise<T>((resolve, reject) => {
    queue.push({ op, args, priority, resolve: resolve as (value: unknown) => void, reject })
    pump()
  })
  const shared = p.finally(() => {
    inflight.delete(key)
  })
  inflight.set(key, shared)
  return shared
}

export function listDatabases(): Promise<DbInfo[]> {
  return call('listDatabases')
}

export function createDatabase(name: string): Promise<DbInfo> {
  return call('createDatabase', { name })
}

export function deleteDatabase(name: string): Promise<{ trashedAs: string }> {
  return call('deleteDatabase', { name })
}

export function listTables(name: string): Promise<TableInfoLite[]> {
  // 大库逐表 COUNT(*) 是秒级~分钟级批量任务，标记为后台，不挤占交互通道
  return call('listTables', { name }, 'background')
}

export function describeTable(
  name: string,
  table: string,
  opts: { metaOnly?: boolean } = {},
): Promise<TableDetail> {
  return call('describeTable', { name, table, opts })
}

export function queryTable(
  name: string,
  table: string,
  opts: { offset?: number; limit?: number; orderBy?: string; orderDir?: 'asc' | 'desc' } = {},
): Promise<TablePage> {
  return call('queryTable', { name, table, opts })
}

export function executeSql(
  name: string,
  sql: string,
  limit = 200,
): Promise<SqlResult> {
  // 用户主动发起的查询走交互通道；在途去重避免重复派发相同语句
  return call('executeSql', { name, sql, limit })
}

export function exportTableCsv(
  name: string,
  table: string,
): Promise<{ filePath: string; rows: number }> {
  return call('exportTableCsv', { name, table }, 'background')
}