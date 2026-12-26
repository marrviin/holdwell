import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { app } from 'electron'

/**
 * 数据任务环境变量：持久化在 userData/task-env.json（明文，仅本机），
 * 执行器 spawn 时合并进子进程 env（覆盖同名 process.env），供脚本读取（如 TUSHARE_TOKEN）。
 */
export interface EnvVar {
  key: string
  value: string
}

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

let vars: EnvVar[] = []

function settingsPath(): string {
  return join(app.getPath('userData'), 'task-env.json')
}

function save(): void {
  const tmp = settingsPath() + '.tmp'
  writeFileSync(tmp, JSON.stringify({ vars }))
  renameSync(tmp, settingsPath())
}

/** whenReady 内调用：恢复持久化变量（损坏/缺失则空） */
export function initTaskEnv(): void {
  try {
    const parsed = JSON.parse(readFileSync(settingsPath(), 'utf8')) as {
      vars?: EnvVar[]
    }
    if (Array.isArray(parsed.vars)) {
      vars = parsed.vars.filter(
        (v) => typeof v?.key === 'string' && typeof v?.value === 'string',
      )
    }
  } catch {
    // 首次运行或文件损坏：空配置
  }
}

export function listTaskEnv(): { vars: EnvVar[] } {
  return { vars }
}

export function setTaskEnv(next: EnvVar[]): { vars: EnvVar[] } {
  const cleaned = next.map((v) => ({
    key: String(v.key ?? '').trim(),
    value: String(v.value ?? ''),
  }))
  const seen = new Set<string>()
  for (const v of cleaned) {
    if (!KEY_RE.test(v.key)) {
      throw new Error(`非法环境变量名：${v.key || '(空)'}`)
    }
    if (seen.has(v.key)) {
      throw new Error(`环境变量重复：${v.key}`)
    }
    seen.add(v.key)
  }
  vars = cleaned
  save()
  return { vars }
}

/** 执行器用：变量名 → 值 的映射，spawn 时覆盖同名 process.env */
export function getTaskEnvVars(): Record<string, string> {
  return Object.fromEntries(vars.map((v) => [v.key, v.value]))
}