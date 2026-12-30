import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { app, screen, type BrowserWindow, type Rectangle } from 'electron'

/**
 * 窗口状态记忆（NSWindow frame autosave 的等价物）：按窗口 key 持久化
 * normal bounds 与最大化状态到 userData/window-state.json。
 * 启动恢复前校验窗口仍在某块可见显示器的 workArea 内（外接屏拔掉后不落到屏幕外）。
 */

type WindowKey = 'main' | 'settings'

interface StoredWindowState {
  bounds?: Rectangle
  isMaximized?: boolean
}

type WindowStateFile = Partial<Record<WindowKey, StoredWindowState>>

function statePath(): string {
  return join(app.getPath('userData'), 'window-state.json')
}

function readAll(): WindowStateFile {
  try {
    return JSON.parse(readFileSync(statePath(), 'utf8')) as WindowStateFile
  } catch {
    return {}
  }
}

function writeAll(data: WindowStateFile): void {
  const tmp = statePath() + '.tmp'
  writeFileSync(tmp, JSON.stringify(data))
  renameSync(tmp, statePath())
}

/** 窗口至少有 120×80 的可见区域落在某块显示器的 workArea 内才算有效 */
function isVisibleOnSomeDisplay(bounds: Rectangle): boolean {
  return screen.getAllDisplays().some(({ workArea }) => {
    const overlapX =
      Math.min(bounds.x + bounds.width, workArea.x + workArea.width) -
      Math.max(bounds.x, workArea.x)
    const overlapY =
      Math.min(bounds.y + bounds.height, workArea.y + workArea.height) -
      Math.max(bounds.y, workArea.y)
    return overlapX >= 120 && overlapY >= 80
  })
}

export interface WindowStateOptions {
  minWidth: number
  minHeight: number
}

export interface RestoredWindowState {
  bounds?: Rectangle
  isMaximized: boolean
}

/** 创建窗口前调用：恢复上次的尺寸/位置/最大化（无效或首次运行返回空） */
export function loadWindowState(key: WindowKey, opts: WindowStateOptions): RestoredWindowState {
  const saved = readAll()[key]
  if (!saved?.bounds || !isVisibleOnSomeDisplay(saved.bounds)) {
    return { isMaximized: false }
  }
  return {
    bounds: {
      ...saved.bounds,
      width: Math.max(opts.minWidth, saved.bounds.width),
      height: Math.max(opts.minHeight, saved.bounds.height),
    },
    isMaximized: saved.isMaximized === true,
  }
}

/** 监听窗口移动/缩放/最大化并在 close 时落盘（节流 300ms；getNormalBounds 保证
 *  最大化/全屏时不覆盖正常尺寸） */
export function trackWindowState(key: WindowKey, win: BrowserWindow): void {
  let timer: NodeJS.Timeout | null = null

  const save = (): void => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (win.isDestroyed()) return
    const data = readAll()
    data[key] = {
      bounds: win.getNormalBounds(),
      isMaximized: win.isMaximized(),
    }
    writeAll(data)
  }

  const schedule = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(save, 300)
  }

  win.on('resize', schedule)
  win.on('move', schedule)
  win.on('maximize', save)
  win.on('unmaximize', save)
  win.on('close', save)
}
