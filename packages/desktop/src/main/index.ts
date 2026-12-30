import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, shell } from 'electron'
import {
  CommandRegistry,
  loadOrCreateToken,
  savePort,
  startMcpHttpServer,
  type McpHttpServerHandle,
} from '@holdwell/electron-kit'

import { registerAppCommands } from './commands'
import { initAppearance } from './appearance'
import { initTasks, setRunFinishedListener, shutdownTasks } from './tasks'
import { initTaskScheduler, shutdownTaskScheduler } from './task-scheduler'
import { initTaskEnv } from './task-env'
import { initDataSync } from './data-sync'
import {
  initMessages,
  markRead,
  onMessagesChanged,
  pushMessage,
  type MessageLink,
} from './messages'
import { openSettingsWindow } from './settings-window'
import { createTray, destroyTray } from './tray'
import { registerTemplateScheme, installTemplateProtocolHandler } from './template-protocol'
import { registerLabFileScheme, installLabFileProtocolHandler } from './lab-protocol'
import { startLabFileServer } from './lab-file-server'
import { attachTextContextMenu } from './context-menu'
import { loadWindowState, trackWindowState } from './window-state'
import { setupApplicationMenu } from './menu'
import type { AppShortcutAction } from '../shared/shortcuts'

const MCP_DEFAULT_PORT = 14200

// 强制 Chromium overlay 滚动条：零占宽、滚动时浮现、自动隐藏。
// OverlayScrollbar 特性在 mac 默认开启，但 mode 默认 device（跟随系统设置）——
// 用户系统设了"始终显示滚动条"时是 classic、占 15px 槽宽，内容溢出瞬间变窄导致抖动。
// mode/overlay 强制 overlay（ui/native_theme/features/native_theme_features.cc），
// 对所有平台生效；renderer 在 main.css 用标准 scrollbar-color/scrollbar-width 统一
// 弱化样式（实测在 mode/overlay 下仍保持 overlay 零占宽；::-webkit-scrollbar 仍禁用，
// 那会强制 classic）。需要隐藏滚动条的容器用 no-scrollbar，需要常驻/自定义的用 ScrollArea。
app.commandLine.appendSwitch('enable-features', 'OverlayScrollbar:mode/overlay')

// dev 下开启 CDP 调试端口，便于用 Playwright/DevTools 连接检查 renderer
if (!app.isPackaged) {
  app.commandLine.appendSwitch('remote-debugging-port', '9223')
}

// 模板文档协议：scheme 注册必须在 app ready 前
registerTemplateScheme()
// 实验室文件协议（HTML 预览等）：同上
registerLabFileScheme()

const registry = new CommandRegistry()
let mainWindow: BrowserWindow | null = null
let mcp: McpHttpServerHandle | null = null
// 关窗 → 隐藏到托盘（不销毁窗口、不退出应用）；真正退出（托盘菜单/app.quit）时才放行 close
let isQuitting = false

/** 未读消息数 → Dock 角标数字（macOS，>99 显示 99+）；读完后清空 */
function initDockBadge(): void {
  onMessagesChanged(({ unreadCount }) => {
    if (process.platform !== 'darwin' || !app.dock) return
    app.dock.setBadge(unreadCount > 0 ? (unreadCount > 99 ? '99+' : String(unreadCount)) : '')
  })
}

/** 显示并聚焦主窗口（隐藏/销毁后均可唤回） */
function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow()
  mainWindow.show()
  mainWindow.focus()
}

/** 应用级快捷动作：newTask 先唤回主窗口；其余发给当前聚焦窗口（设置窗口的 ⌘F 也要生效） */
function sendShortcut(action: AppShortcutAction): void {
  if (action === 'newTask') {
    showMainWindow()
    mainWindow?.webContents.send('app:shortcut', action)
    return
  }
  const target = BrowserWindow.getFocusedWindow() ?? mainWindow
  if (target && !target.isDestroyed()) target.webContents.send('app:shortcut', action)
}

/** 唤回主窗口并按消息跳转目标切页（系统通知点击与消息中心条目共用 payload 形状） */
function navigateTo(link: MessageLink): void {
  showMainWindow()
  mainWindow?.webContents.send('app:navigate', { link })
}

/** 任务执行结束 → 写入消息中心（页内消息）+ 始终弹系统通知（macOS 屏幕右上角），Dock 角标由未读数驱动 */
const activeNotifications = new Set<Notification>()

function initTaskNotifications(): void {
  setRunFinishedListener((event) => {
    if (event.status !== 'ok' && event.status !== 'fail' && event.status !== 'cancelled') return
    const firstErrLine = event.err?.split('\n')[0]?.slice(0, 60)
    const title =
      event.status === 'ok'
        ? '任务执行成功'
        : event.status === 'fail'
          ? '任务执行失败'
          : '任务已取消'
    const body =
      event.status === 'ok'
        ? `「${event.taskName}」已完成`
        : event.status === 'fail'
          ? `「${event.taskName}」执行失败${firstErrLine ? `：${firstErrLine}` : ''}`
          : `「${event.taskName}」已取消`
    const link: MessageLink = { page: 'datasources', taskId: event.taskId }
    const msg = pushMessage({
      kind: 'task_result',
      level: event.status === 'ok' ? 'success' : event.status === 'fail' ? 'error' : 'info',
      title,
      body,
      link,
      // 连续失败未读期间合并为一条；成功/取消每次新增
      dedupeKey: event.status === 'fail' ? `task_result:${event.taskId}:fail` : undefined,
    })

    if (!Notification.isSupported()) {
      console.warn('[notification] skip: Notification.isSupported() = false')
      return
    }
    const notification = new Notification({ title, body })
    // 持有引用直到展示结束：macOS 上 Notification 被 GC 后点击回调不再触发
    activeNotifications.add(notification)
    const release = (): void => {
      activeNotifications.delete(notification)
    }
    notification.on('failed', (_e, error) => {
      console.warn(`[notification] 系统通知投递失败：${error}`)
      release()
    })
    notification.on('close', release)
    notification.on('click', () => {
      release()
      markRead([msg.id])
      navigateTo(link)
    })
    notification.show()
  })
}

const MAIN_WINDOW_DEFAULTS = { width: 1200, height: 800, minWidth: 960, minHeight: 640 }

function createWindow(): BrowserWindow {
  // 恢复上次窗口状态（尺寸/位置/最大化）；首次或有屏变动时落回默认 1200×800
  const restored = loadWindowState('main', {
    minWidth: MAIN_WINDOW_DEFAULTS.minWidth,
    minHeight: MAIN_WINDOW_DEFAULTS.minHeight,
  })
  const win = new BrowserWindow({
    width: restored.bounds?.width ?? MAIN_WINDOW_DEFAULTS.width,
    height: restored.bounds?.height ?? MAIN_WINDOW_DEFAULTS.height,
    ...(restored.bounds ? { x: restored.bounds.x, y: restored.bounds.y } : {}),
    minWidth: MAIN_WINDOW_DEFAULTS.minWidth,
    minHeight: MAIN_WINDOW_DEFAULTS.minHeight,
    show: false,
    autoHideMenuBar: true,
    // 隐藏系统标题栏只保留红绿灯（macOS）；Windows/Linux 保持默认，后续走自绘控件
    titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
    trafficLightPosition: { x: 16, y: 21 },
    // 不开 vibrancy 毛玻璃：半透明侧栏透出壁纸、观感偏深（2026-12-30 实验后回退），
    // 侧栏保持纯色 --sidebar；backgroundColor 不透明避免白闪
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      sandbox: false,
    },
  })
  if (restored.isMaximized) win.maximize()

  win.on('ready-to-show', () => win.show())
  attachTextContextMenu(win)
  trackWindowState('main', win)

  // 关窗不退出：托盘驻留，MCP server 继续在后台提供服务
  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      win.hide()
    }
  })

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

app.whenReady().then(async () => {
  // 主题必须在创建窗口前恢复：nativeTheme 决定首帧明暗，避免错误主题闪烁
  initAppearance()
  // 模板文档协议 handler（ready 后可挂）
  installTemplateProtocolHandler()
  // 实验室文件协议 handler
  installLabFileProtocolHandler()
  // 实验室文件回环服务（媒体预览用，127.0.0.1 + token）
  startLabFileServer()
  // 消息通知收件箱（消息中心页 + 铃铛未读徽标）：须先于任务通知初始化
  initMessages()
  // 未读消息 → macOS Dock 圆点角标
  initDockBadge()
  // 任务系统：建库表/种子任务/崩溃恢复（遗留 running 记录置 interrupted）
  initTasks()
  // 后台任务结束 → 写入消息中心 + 系统通知
  initTaskNotifications()
  // 任务定时调度：启动即 tick 一次（补跑退出期间错过的调度），之后每 30s 检查
  initTaskScheduler()
  // 数据任务环境变量：恢复持久化配置（spawn 时注入）
  initTaskEnv()
  // 数据目录 git 仓库（~/.holdwell）：确保初始化 + 注册数据管理 IPC
  initDataSync()

  // dev 的 Dock 图标：裸 Electron 默认显示 Electron logo；打包后由 .icns 提供，无需此步
  if (process.platform === 'darwin' && app.dock && !app.isPackaged) {
    app.dock.setIcon(nativeImage.createFromPath(join(__dirname, '../../resources/icon.png')))
  }

  const configPath = join(app.getPath('userData'), 'mcp-server.json')
  const token = loadOrCreateToken(configPath)
  try {
    mcp = await startMcpHttpServer({
      registry,
      serverName: 'holdwell',
      serverVersion: app.getVersion(),
      token,
      defaultPort: MCP_DEFAULT_PORT,
      logger: (message) => console.log(`[mcp] ${message}`),
    })
    savePort(configPath, mcp.port)
  } catch (error) {
    console.error('[mcp] failed to start:', error)
  }

  // MCP 状态变化广播给所有窗口（主窗口 footer 指示点等订阅消费）
  const broadcastMcpStatus = () => {
    const status = { endpoint: mcp?.endpoint ?? null }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('mcp:status-changed', status)
    }
  }

  // 命令注册放在 MCP 启动后，getMcp 闭包需要 endpoint 与 token
  registerAppCommands(registry, {
    getWindow: () => mainWindow,
    openSettingsWindow,
    getMcp: () => ({ endpoint: mcp?.endpoint ?? null, token }),
    setMcpRunning: async (enabled) => {
      if (enabled) {
        if (!mcp) {
          mcp = await startMcpHttpServer({
            registry,
            serverName: 'holdwell',
            serverVersion: app.getVersion(),
            token,
            defaultPort: MCP_DEFAULT_PORT,
            logger: (message) => console.log(`[mcp] ${message}`),
          })
          savePort(configPath, mcp.port)
        }
      } else {
        mcp?.close()
        mcp = null
      }
      broadcastMcpStatus()
      return { endpoint: mcp?.endpoint ?? null }
    },
  })
  broadcastMcpStatus()

  // 中文应用菜单（App/文件/编辑/显示/窗口/帮助）+ 关于面板；设置快捷键取自命令定义
  setupApplicationMenu({
    sendShortcut,
    showMainWindow,
    settingsShortcut: registry.get('open_settings_window')?.shortcut ?? 'CmdOrCtrl+,',
    openSettings: () => openSettingsWindow(),
    openConnectorsSettings: () => openSettingsWindow('connectors'),
  })
  // Dock 右键菜单（macOS）
  if (process.platform === 'darwin' && app.dock) {
    app.dock.setMenu(
      Menu.buildFromTemplate([
        { label: '显示主窗口', click: () => showMainWindow() },
        { label: '新建数据任务', click: () => sendShortcut('newTask') },
        { label: '设置…', click: () => openSettingsWindow() },
      ]),
    )
  }

  ipcMain.handle('app:info', () => ({ version: app.getVersion() }))
  ipcMain.handle('mcp:status', () => ({ endpoint: mcp?.endpoint ?? null }))
  // renderer 与 MCP tool 共用 command 层：renderer 一律经 dispatch 调用命令
  // ctx 注入窗口引用：list_tables 缓存后台重数完成后向 UI 推送新值
  ipcMain.handle('commands:dispatch', (_event, name: string, input: unknown) =>
    registry.dispatch(name, input, { getWindow: () => mainWindow }),
  )

  mainWindow = createWindow()
  createTray(
    () => mainWindow,
    openSettingsWindow,
  )

  // 点 Dock 图标：窗口被隐藏时唤回，已销毁时重建
  app.on('activate', () => {
    showMainWindow()
  })
})

app.on('before-quit', () => {
  isQuitting = true
})

app.on('will-quit', () => {
  // 停调度器；杀运行中任务进程组并把记录置 interrupted（脚本可断点续跑，中断零损失）
  shutdownTaskScheduler()
  shutdownTasks()
  destroyTray()
})

// 托盘驻留：窗口全部关闭（被隐藏）后应用继续运行，仅通过托盘菜单退出
app.on('window-all-closed', () => {})
