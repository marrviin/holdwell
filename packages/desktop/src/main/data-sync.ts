import { existsSync, mkdirSync, statfsSync, writeFileSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'

import { ipcMain, shell } from 'electron'

import { pushMessage } from './messages'

const execFileAsync = promisify(execFile)

/**
 * 数据目录 git 同步：~/.holdwell 下的纯文本状态（lab.json 项目与星标、
 * 实验日志、dashboard.json、库表元数据、任务脚本）适合经私有 git 仓库
 * 在多台设备间同步；SQLite（data/*.db、tasks/tasks.db）运行期持续写、
 * 不同步（.gitignore 排除，各设备重跑任务自产）。
 * 应用启动即确保仓库初始化（安装后默认就绪）；远端地址在设置窗口
 * 「数据与安全 → 数据管理」配置，直接写 git origin，不另存配置文件。
 */

export const HOLDWELL_DIR = join(homedir(), '.holdwell')

const GITIGNORE = `# 运行期 SQLite 数据库与临时文件：不做 git 同步（各设备重跑任务自产）
data/
*.db
*.db-shm
*.db-wal
*.bak-*
*.tmp
.DS_Store
`

export interface DataSyncConfig {
  /** 数据目录绝对路径 */
  root: string
  /** ~/.holdwell/.git 是否就绪（false = git 不可用或初始化失败） */
  gitReady: boolean
  /** origin 远端地址（未配置为 null） */
  remoteUrl: string | null
}

/** 容错执行 git：失败（含 git 未安装）返回 null，只读探查用 */
function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: HOLDWELL_DIR, encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

/** 严格执行 git：失败抛出 stderr（写操作需把原因带回设置界面） */
function gitStrict(args: string[]): void {
  const r = spawnSync('git', args, { cwd: HOLDWELL_DIR, encoding: 'utf8' })
  if (r.error) throw new Error(`git 不可用：${r.error.message}`)
  if (r.status !== 0) {
    throw new Error(r.stderr.trim() || `git ${args[0]} 失败`)
  }
}

export function getDataSyncConfig(): DataSyncConfig {
  const gitReady = existsSync(join(HOLDWELL_DIR, '.git'))
  const remoteUrl = gitReady ? git(['remote', 'get-url', 'origin']) : null
  return { root: HOLDWELL_DIR, gitReady, remoteUrl: remoteUrl || null }
}

/** 递归统计目录占用（字节）；不跟随符号链接，不可读项忽略 */
async function dirSize(dir: string): Promise<number> {
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let total = 0
  for (const entry of entries) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) {
      total += await dirSize(p)
    } else if (entry.isFile()) {
      try {
        total += (await fsp.stat(p)).size
      } catch {
        // 文件可能在统计期间被删除，忽略
      }
    }
  }
  return total
}

export interface DataStorageInfo {
  /** 数据目录占用（字节） */
  dirBytes: number
  /** 所在磁盘总容量 / 可用容量（字节）；statfs 不可用时为 null */
  diskTotal: number | null
  diskFree: number | null
}

export async function getDataStorageInfo(): Promise<DataStorageInfo> {
  const dirBytes = await dirSize(HOLDWELL_DIR)
  let diskTotal: number | null = null
  let diskFree: number | null = null
  try {
    const s = statfsSync(HOLDWELL_DIR)
    diskTotal = s.blocks * s.bsize
    diskFree = s.bavail * s.bsize
  } catch {
    // 某些平台/文件系统不支持 statfs，容量信息缺省
  }
  return { dirBytes, diskTotal, diskFree }
}

/** 异步执行网络相关 git（push 等），避免阻塞主进程；禁用交互式凭证提示防挂起 */
async function gitNet(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd: HOLDWELL_DIR,
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    })
    return stdout.trim()
  } catch (e) {
    const err = e as { stderr?: string; message?: string }
    throw new Error(
      (typeof err.stderr === 'string' && err.stderr.trim()) ||
        err.message ||
        `git ${args[0]} 失败`,
    )
  }
}

/** 本机未配置 git 身份时的兜底参数，避免首次提交失败 */
function identityArgs(): string[] {
  const args: string[] = []
  if (!git(['config', 'user.name'])) args.push('-c', 'user.name=HoldWell')
  if (!git(['config', 'user.email']))
    args.push('-c', 'user.email=holdwell@localhost')
  return args
}

/** 本地时间「YYYY-MM-DD HH:mm」作提交信息 */
function nowLabel(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 写消息中心（失败不影响同步本身）；成功/失败都记一条 */
function notifySync(
  level: 'success' | 'error',
  title: string,
  body: string,
): void {
  try {
    pushMessage({
      kind: 'data_sync',
      level,
      title,
      body,
      // 连续失败未读期间合并为一条，避免刷屏
      dedupeKey: level === 'error' ? 'data_sync:fail' : undefined,
    })
  } catch (e) {
    console.warn('[data-sync] 写入消息中心失败', e)
  }
}

/** 立即同步：提交数据目录全部改动并推送到 origin；返回更新后的同步记录 */
export async function syncDataNow(): Promise<DataSyncRecord[]> {
  try {
    if (!existsSync(join(HOLDWELL_DIR, '.git'))) {
      throw new Error('数据目录 git 仓库未就绪（重启应用后再试）')
    }
    if (!git(['remote', 'get-url', 'origin'])) {
      throw new Error('请先关联 Git 仓库地址')
    }
    gitStrict(['add', '-A'])
    // diff --cached --quiet：1 = 有暂存改动，0 = 无改动
    const diff = spawnSync('git', ['diff', '--cached', '--quiet'], {
      cwd: HOLDWELL_DIR,
    })
    let body = '无新改动，已推送到远程'
    if (diff.status !== 0) {
      gitStrict([...identityArgs(), 'commit', '-m', `sync: ${nowLabel()}`])
      const shortHash = git(['rev-parse', '--short', 'HEAD']) ?? ''
      body = `已提交并推送到远程${shortHash ? `（${shortHash}）` : ''}`
    }
    await gitNet(['push', '-u', 'origin', 'HEAD'])
    notifySync('success', '数据同步成功', body)
    return getDataSyncHistory()
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const firstLine = msg.split('\n')[0]?.slice(0, 200) ?? msg
    notifySync('error', '数据同步失败', firstLine)
    throw e
  }
}

export interface DataSyncRecord {
  /** 短 commit hash */
  hash: string
  /** 提交信息（首行） */
  message: string
  /** 提交时间（ISO 8601） */
  date: string
  /** 是否已推送到远程（被任一远程跟踪分支包含） */
  pushed: boolean
}

/** 读取数据目录仓库最近的提交作为同步记录；无提交或 git 不可用返回空数组 */
export function getDataSyncHistory(limit = 20): DataSyncRecord[] {
  if (!existsSync(join(HOLDWELL_DIR, '.git'))) return []
  const out = git(['log', '-n', String(limit), '--format=%h%x1f%cI%x1f%s'])
  if (!out) return []
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash = '', date = '', message = ''] = line.split('\x1f')
      // 没有远程或无远程跟踪分支时输出为空 → 未同步
      const pushed = Boolean(hash && git(['branch', '-r', '--contains', hash]))
      return { hash, date, message, pushed }
    })
}

/** 配置/解除（传空串）origin 远端；返回更新后的配置 */
export function setDataSyncRemote(url: string): DataSyncConfig {
  const trimmed = url.trim()
  if (!existsSync(join(HOLDWELL_DIR, '.git'))) {
    throw new Error('数据目录 git 仓库未就绪（重启应用后再试）')
  }
  if (trimmed === '') {
    if (git(['remote', 'get-url', 'origin']) !== null) {
      gitStrict(['remote', 'remove', 'origin'])
    }
  } else if (git(['remote', 'get-url', 'origin']) !== null) {
    gitStrict(['remote', 'set-url', 'origin', trimmed])
  } else {
    gitStrict(['remote', 'add', 'origin', trimmed])
  }
  return getDataSyncConfig()
}

/** 应用启动调用：确保数据目录与 git 仓库就绪 + 注册设置窗口用的 IPC */
export function initDataSync(): void {
  mkdirSync(HOLDWELL_DIR, { recursive: true })
  // .gitignore 只在缺失时写：不覆盖用户可能的自定义
  const gitignorePath = join(HOLDWELL_DIR, '.gitignore')
  if (!existsSync(gitignorePath)) writeFileSync(gitignorePath, GITIGNORE)
  if (!existsSync(join(HOLDWELL_DIR, '.git')) && git(['init', '--quiet']) === null) {
    console.warn('[data-sync] git 不可用，跳过数据目录仓库初始化')
  }

  ipcMain.handle('holdwell-data:get-config', () => getDataSyncConfig())
  ipcMain.handle('holdwell-data:set-remote', (_event, url: string) =>
    setDataSyncRemote(url),
  )
  ipcMain.handle('holdwell-data:open-dir', async () => {
    const err = await shell.openPath(HOLDWELL_DIR)
    if (err) throw new Error(err)
    return { opened: true }
  })
  ipcMain.handle('holdwell-data:get-storage', () => getDataStorageInfo())
  ipcMain.handle('holdwell-data:get-history', () => getDataSyncHistory())
  ipcMain.handle('holdwell-data:sync', () => syncDataNow())
}
