import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('holdwell', {
  mcpStatus: (): Promise<{ endpoint: string | null }> => ipcRenderer.invoke('mcp:status'),
  appInfo: (): Promise<{ version: string }> => ipcRenderer.invoke('app:info'),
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
})
