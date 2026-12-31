import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('holdwell', {
  mcpStatus: (): Promise<{ endpoint: string | null }> => ipcRenderer.invoke('mcp:status'),
  appInfo: (): Promise<{ version: string }> => ipcRenderer.invoke('app:info'),
  // 数据目录（~/.holdwell）git 同步配置（设置窗口「数据管理」页消费）
  dataSyncConfig: (): Promise<{ root: string; gitReady: boolean; remoteUrl: string | null }> =>
    ipcRenderer.invoke('holdwell-data:get-config'),
  setDataSyncRemote: (
    url: string,
  ): Promise<{ root: string; gitReady: boolean; remoteUrl: string | null }> =>
    ipcRenderer.invoke('holdwell-data:set-remote', url),
  openDataDir: (): Promise<{ opened: boolean }> =>
    ipcRenderer.invoke('holdwell-data:open-dir'),
  dataStorage: (): Promise<{
    dirBytes: number
    diskTotal: number | null
    diskFree: number | null
  }> => ipcRenderer.invoke('holdwell-data:get-storage'),
  dataSyncHistory: (): Promise<
    { hash: string; message: string; date: string; pushed: boolean }[]
  > => ipcRenderer.invoke('holdwell-data:get-history'),
  dataSync: (): Promise<
    { hash: string; message: string; date: string; pushed: boolean }[]
  > => ipcRenderer.invoke('holdwell-data:sync'),
  // renderer 与 MCP tool 共用 command 层：UI 触发功能一律 dispatch 命令
  dispatch: (name: string, input?: unknown): Promise<unknown> =>
    ipcRenderer.invoke('commands:dispatch', name, input),
  // 订阅 MCP 状态变化推送；返回取消订阅函数
  onMcpStatusChanged: (
    callback: (status: { endpoint: string | null }) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      status: { endpoint: string | null },
    ) => callback(status)
    ipcRenderer.on('mcp:status-changed', listener)
    return () => ipcRenderer.removeListener('mcp:status-changed', listener)
  },
  // 订阅设置窗口导航推送（其他窗口要求设置页切到指定分类）
  onSettingsNavigate: (callback: (section: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, section: string) =>
      callback(section)
    ipcRenderer.on('settings:navigate', listener)
    return () => ipcRenderer.removeListener('settings:navigate', listener)
  },
  // 订阅数据源表列表后台重数完成推送（缓存先回旧值，重数完成后更新）
  onDatasourcesTablesUpdated: (
    callback: (payload: {
      database: string
      tables: {
        name: string
        rowCount: number
        title?: string
        description?: string
      }[]
    }) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: {
        database: string
        tables: {
          name: string
          rowCount: number
          title?: string
          description?: string
        }[]
      },
    ) => callback(payload)
    ipcRenderer.on('datasources:tables-updated', listener)
    return () => ipcRenderer.removeListener('datasources:tables-updated', listener)
  },
  // 订阅数据任务状态推送（运行开始/进度/结束/停止时主进程广播任务列表快照）
  onTasksChanged: (
    callback: (tasks: {
      id: string
      name: string
      description: string
      category: string
      command: string
      args: string[]
      cwd: string | null
      timeoutSecs: number
      enabled: boolean
      running: boolean
      lastRun: {
        id: number
        taskId: string
        status: string
        startedAt: string
        finishedAt: string | null
        exitCode: number | null
        pid: number | null
        logPath: string | null
        progressDone: number
        progressTotal: number
        progressNote: string | null
        err: string | null
      } | null
    }[]) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      tasks: Parameters<typeof callback>[0],
    ) => callback(tasks)
    ipcRenderer.on('tasks:changed', listener)
    return () => ipcRenderer.removeListener('tasks:changed', listener)
  },
  // 订阅仪表盘卡片变化推送（UI 或 agent 经 dash_* 命令增删改卡片时广播全量快照）
  onDashboardCardsChanged: (
    callback: (
      cards: {
        id: string
        title: string
        description: string
        colSpan: number
        height: number
        kind: 'sql'
        database: string
        sql: string
        limit: number
        display: 'metric' | 'table' | 'line' | 'bar'
        template: string
        refreshSecs: number
        createdAt: string
        updatedAt: string
      }[],
    ) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      cards: Parameters<typeof callback>[0],
    ) => callback(cards)
    ipcRenderer.on('dashboard:cards-changed', listener)
    return () => ipcRenderer.removeListener('dashboard:cards-changed', listener)
  },
  // 首帧前同步取主题初始值（避免错误明暗闪烁）；一次性调用，payload 极小
  appearanceInitial: (): { theme: 'light' | 'dark' | 'system'; effective: 'light' | 'dark' } =>
    ipcRenderer.sendSync('appearance:get-sync') as {
      theme: 'light' | 'dark' | 'system'
      effective: 'light' | 'dark'
    },
  // 订阅主题变化（其他窗口切换 / 跟随系统时 OS 变化），返回取消订阅函数
  onAppearanceChanged: (
    callback: (state: { theme: 'light' | 'dark' | 'system'; effective: 'light' | 'dark' }) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: { theme: 'light' | 'dark' | 'system'; effective: 'light' | 'dark' },
    ) => callback(state)
    ipcRenderer.on('appearance:changed', listener)
    return () => ipcRenderer.removeListener('appearance:changed', listener)
  },
  // 订阅应用级快捷动作（主进程菜单 accelerator 转发：newTask / find / commandPalette）
  onAppShortcut: (callback: (action: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, action: string) => callback(action)
    ipcRenderer.on('app:shortcut', listener)
    return () => ipcRenderer.removeListener('app:shortcut', listener)
  },
  // 订阅通知点击等带来的应用内导航（消息 link → 切页/定位实体）
  onAppNavigate: (
    callback: (target: {
      link: {
        page: "dashboard" | "datasources" | "lab" | "messages"
        taskId?: string
        db?: string
        table?: string
        labPath?: string
      }
    }) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      target: {
        link: {
          page: "dashboard" | "datasources" | "lab" | "messages"
          taskId?: string
          db?: string
          table?: string
          labPath?: string
        }
      },
    ) => callback(target)
    ipcRenderer.on('app:navigate', listener)
    return () => ipcRenderer.removeListener('app:navigate', listener)
  },
  // 订阅消息未读数变化（新消息 / 已读 / 删除 / 清空），返回取消订阅函数
  onMessagesChanged: (
    callback: (payload: { unreadCount: number }) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { unreadCount: number },
    ) => callback(payload)
    ipcRenderer.on('messages:changed', listener)
    return () => ipcRenderer.removeListener('messages:changed', listener)
  },
})
