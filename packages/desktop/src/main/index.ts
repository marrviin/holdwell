import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, nativeImage, shell } from 'electron'
import {
  CommandRegistry,
  loadOrCreateToken,
  savePort,
  startMcpHttpServer,
  type McpHttpServerHandle,
} from '@holdwell/electron-kit'

import { registerAppCommands } from './commands'
import { initAppearance } from './appearance'
import { initTasks, shutdownTasks } from './tasks'
import { initTaskScheduler, shutdownTaskScheduler } from './task-scheduler'
import { initTaskEnv } from './task-env'
import { openSettingsWindow } from './settings-window'
import { createTray, destroyTray } from './tray'
import { registerTemplateScheme, installTemplateProtocolHandler } from './template-protocol'
import { registerLabFileScheme, installLabFileProtocolHandler } from './lab-protocol'
import { startLabFileServer } from './lab-file-server'

const MCP_DEFAULT_PORT = 14200

// 强制 Chromium overlay 滚动条：零占宽、滚动时浮现、自动隐藏。
// OverlayScrollbar 特性在 mac 默认开启，但 mode 默认 device（跟随系统设置）——
// 用户系统设了"始终显示滚动条"时是 classic、占 15px 槽宽，内容溢出瞬间变窄导致抖动。
// mode/overlay 强制 overlay（ui/native_theme/features/native_theme_features.cc），
// 对所有平台生效；renderer 不再做 CSS 样式化滚动条（scrollbar-width/color 非 auto
// 会强制 classic 渲染）。需要隐藏滚动条的容器用 no-scrollbar，需要常驻/自定义的用 ScrollArea。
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

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    // 隐藏系统标题栏只保留红绿灯（macOS）；Windows/Linux 保持默认，后续走自绘控件
    titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
    trafficLightPosition: { x: 16, y: 21 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      sandbox: false,
    },
  })

  win.on('ready-to-show', () => win.show())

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
  // 任务系统：建库表/种子任务/崩溃恢复（遗留 running 记录置 interrupted）
  initTasks()
  // 任务定时调度：启动即 tick 一次（补跑退出期间错过的调度），之后每 30s 检查
  initTaskScheduler()
  // 数据任务环境变量：恢复持久化配置（spawn 时注入）
  initTaskEnv()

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
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show()
    else mainWindow = createWindow()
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
