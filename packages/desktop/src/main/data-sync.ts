import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'

import { ipcMain, shell } from 'electron'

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
}
