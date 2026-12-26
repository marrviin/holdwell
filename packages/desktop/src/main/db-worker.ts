import { parentPort, workerData } from 'node:worker_threads'

import {
  createDatabase,
  deleteDatabase,
  describeTable,
  executeSql,
  exportTableCsv,
  listDatabases,
  listTables,
  queryTable,
} from './datasources'

/**
 * SQLite worker 线程入口：所有 DB 操作在这里同步执行，主进程只经 db-client.ts
 * 发消息拿结果，避免大表 COUNT(*) 冻结主进程事件循环。
 * 每个 worker 同一时刻只处理一个任务（同步执行天然串行），结果用结构化克隆回传。
 */

type Args = Record<string, unknown>

const { exportsDir } = workerData as { exportsDir: string }

const ops: Record<string, (args: Args) => unknown> = {
  listDatabases: () => listDatabases(),
  createDatabase: (a) => createDatabase(a['name'] as string),
  deleteDatabase: (a) => deleteDatabase(a['name'] as string),
  listTables: (a) => listTables(a['name'] as string),
  describeTable: (a) =>
    describeTable(a['name'] as string, a['table'] as string, {
      metaOnly: Boolean(
        (a['opts'] as { metaOnly?: boolean } | undefined)?.metaOnly,
      ),
    }),
  queryTable: (a) =>
    queryTable(
      a['name'] as string,
      a['table'] as string,
      (a['opts'] ?? {}) as Parameters<typeof queryTable>[2],
    ),
  executeSql: (a) =>
    executeSql(
      a['name'] as string,
      a['sql'] as string,
      (a['limit'] as number | undefined) ?? 200,
    ),
  exportTableCsv: (a) =>
    exportTableCsv(a['name'] as string, a['table'] as string, exportsDir),
}

const port = parentPort
if (!port) throw new Error('db-worker 必须运行在 worker 线程中')

port.on('message', (msg: { op: string; args?: Args }) => {
  try {
    const op = ops[msg.op]
    if (!op) throw new Error(`未知 DB 操作: ${msg.op}`)
    port.postMessage({ ok: true, result: op(msg.args ?? {}) })
  } catch (e) {
    // Error 对象跨线程克隆会丢 message，统一转成字符串
    let message = e instanceof Error ? e.message : String(e)
    if (/database is locked/i.test(message)) {
      message = '数据库正被其他连接占用（如数据管道写入），等待 5 秒后仍失败，请稍后重试'
    }
    port.postMessage({ ok: false, error: message })
  }
})