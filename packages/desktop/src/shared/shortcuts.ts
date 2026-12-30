/**
 * 应用级快捷入口（非 command 的纯 UI 动作）：主进程应用菜单 accelerator 与
 * renderer 展示/兜底 keydown 共用这一份映射，避免两处各写一套。
 * command 类快捷键（如 ⌘, → open_settings_window）挂在命令定义的 shortcut 字段上。
 */
export const APP_SHORTCUTS = {
  newTask: 'CmdOrCtrl+N',
  find: 'CmdOrCtrl+F',
  commandPalette: 'CmdOrCtrl+K',
} as const

export type AppShortcutAction = keyof typeof APP_SHORTCUTS

const MODIFIER_SYMBOLS: Array<[RegExp, string]> = [
  [/CmdOrCtrl|CommandOrControl|Cmd|Command|Meta/i, '⌘'],
  [/Ctrl|Control/i, '⌃'],
  [/Alt|Option/i, '⌥'],
  [/Shift/i, '⇧'],
]

/** Electron accelerator → 展示按键序列（CmdOrCtrl+N → ["⌘", "N"]），供 KbdGroup 逐键展示 */
export function acceleratorParts(accelerator: string): string[] {
  return accelerator
    .split('+')
    .filter(Boolean)
    .map((token) => {
      for (const [re, symbol] of MODIFIER_SYMBOLS) {
        if (re.test(token)) return symbol
      }
      return token
    })
}
