import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { BrowserWindow, app, ipcMain, nativeTheme } from 'electron'

/**
 * 外观（主题）管理：light / dark / system 三态，持久化在 userData/appearance.json。
 * 生效机制走 Electron nativeTheme.themeSource——system 时跟随操作系统，
 * OS 主题变化经 nativeTheme 'updated' 事件广播给所有窗口（主窗口 + 设置窗口），
 * renderer 只负责按 effective 值切换 .dark class（见 hooks/use-appearance.ts）。
 */

export type ThemeMode = 'light' | 'dark' | 'system'

export interface AppearanceState {
  /** 用户选择 */
  theme: ThemeMode
  /** 实际生效（system 已解析） */
  effective: 'light' | 'dark'
}

const THEMES: ThemeMode[] = ['light', 'dark', 'system']

let theme: ThemeMode = 'system'
let lastBroadcast = ''
const changeListeners = new Set<(state: AppearanceState) => void>()

/** 外观变化监听（主进程内部用：应用菜单的外观单选项据此刷新勾选态） */
export function onAppearanceChange(listener: (state: AppearanceState) => void): () => void {
  changeListeners.add(listener)
  return () => changeListeners.delete(listener)
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'appearance.json')
}

function load(): void {
  try {
    const parsed = JSON.parse(readFileSync(settingsPath(), 'utf8')) as { theme?: string }
    if (parsed.theme && THEMES.includes(parsed.theme as ThemeMode)) {
      theme = parsed.theme as ThemeMode
    }
  } catch {
    // 首次运行或文件损坏：默认跟随系统
  }
}

function save(): void {
  const tmp = settingsPath() + '.tmp'
  writeFileSync(tmp, JSON.stringify({ theme }))
  renameSync(tmp, settingsPath())
}

export function getAppearance(): AppearanceState {
  return {
    theme,
    effective: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
  }
}

function broadcast(): void {
  const state = getAppearance()
  const key = `${state.theme}:${state.effective}`
  if (key === lastBroadcast) return
  lastBroadcast = key
  for (const listener of changeListeners) listener(state)
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('appearance:changed', state)
  }
}

export function setAppearance(next: ThemeMode): AppearanceState {
  theme = next
  save()
  nativeTheme.themeSource = next
  broadcast()
  return getAppearance()
}

/** 在创建任何窗口前调用（whenReady 内）：恢复持久化主题并接管后续变化 */
export function initAppearance(): void {
  load()
  nativeTheme.themeSource = theme
  // OS 主题变化（system 模式下）或 themeSource 变化都会触发；broadcast 内部去重
  nativeTheme.on('updated', broadcast)
  // 渲染入口首帧前同步取初始值，避免错误主题闪烁（一次性、payload 极小）
  ipcMain.on('appearance:get-sync', (event) => {
    event.returnValue = getAppearance()
  })
}