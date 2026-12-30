import { z } from 'zod'

/**
 * 命令上下文：预留给日志、权限、窗口引用等运行时注入。
 * 保持 kit 与 electron 解耦：handler 需要的 electron API 由调用方通过 ctx 传入。
 */
export interface CommandContext {
  [key: string]: unknown
}

export interface CommandDefinition {
  /** MCP tool 名，snake_case，如 get_app_info */
  name: string
  /** 会原样成为 MCP tool 的 description，写给 agent 看，要说明口径 */
  description: string
  /** zod object；无参数命令省略 */
  inputSchema?: z.ZodObject
  /** 只读命令在 MCP annotations 上带 readOnlyHint */
  readOnly?: boolean
  /** 可选：应用内快捷键（Electron accelerator，如 'CmdOrCtrl+,'）。应用菜单据此给命令挂
   *  菜单项与 accelerator，renderer 不再重复绑定——快捷键只有一份来源 */
  shortcut?: string
  handler: (input: unknown, ctx: CommandContext) => Promise<unknown> | unknown
}

/**
 * 应用内唯一的功能入口：renderer（经 IPC）与外部 agent（经 MCP）调用同一层。
 * 新功能先在这里注册命令，UI 和 MCP tool 都只是它的客户端。
 */
export class CommandRegistry {
  private commands = new Map<string, CommandDefinition>()

  register(def: CommandDefinition): void {
    if (this.commands.has(def.name)) {
      throw new Error(`Command already registered: ${def.name}`)
    }
    this.commands.set(def.name, def)
  }

  list(): CommandDefinition[] {
    return [...this.commands.values()]
  }

  get(name: string): CommandDefinition | undefined {
    return this.commands.get(name)
  }

  async dispatch(name: string, input: unknown, ctx: CommandContext = {}): Promise<unknown> {
    const def = this.commands.get(name)
    if (!def) {
      throw new Error(`Unknown command: ${name}`)
    }
    const parsed = def.inputSchema ? def.inputSchema.parse(input ?? {}) : (input ?? {})
    return await def.handler(parsed, ctx)
  }
}
