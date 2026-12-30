import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'

/**
 * 原生文本右键菜单：Electron 不内置右键菜单，这里给每个窗口挂一次——
 *  - 可编辑字段（input/textarea/可编辑区）：撤销/重做/剪切/复制/粘贴/全选；
 *  - 只读选区（日志、SQL、表格单元格、预览文本等）：复制/全选。
 * renderer 自己的自定义 ContextMenu（侧栏行、文件树等）只在非文本区域使用，互不冲突。
 */
export function attachTextContextMenu(win: BrowserWindow): void {
  win.webContents.on('context-menu', (_event, params) => {
    const { isEditable, selectionText, editFlags } = params
    const hasSelection = selectionText.trim().length > 0
    if (!isEditable && !hasSelection) return

    const template: MenuItemConstructorOptions[] = isEditable
      ? [
          { role: 'undo', label: '撤销', enabled: editFlags.canUndo },
          { role: 'redo', label: '重做', enabled: editFlags.canRedo },
          { type: 'separator' },
          { role: 'cut', label: '剪切', enabled: editFlags.canCut },
          { role: 'copy', label: '复制', enabled: editFlags.canCopy },
          { role: 'paste', label: '粘贴', enabled: editFlags.canPaste },
          { type: 'separator' },
          { role: 'selectAll', label: '全选', enabled: editFlags.canSelectAll },
        ]
      : [
          { role: 'copy', label: '复制' },
          { role: 'selectAll', label: '全选' },
        ]

    Menu.buildFromTemplate(template).popup({ window: win })
  })
}
