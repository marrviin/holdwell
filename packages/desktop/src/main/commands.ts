import { app, type BrowserWindow } from "electron";
import { z } from "zod";
import { CommandRegistry } from "@holdwell/electron-kit";

import {
  listConnectors,
  setClaudeCodeConnector,
  type McpConnectionInfo,
} from "./connectors";

/**
 * 业务命令注册处。新功能 = 在这里注册一个命令，
 * renderer 的 UI 与外部 agent 的 MCP tool 共用同一个入口。
 */
export function registerAppCommands(
  registry: CommandRegistry,
  ctx: {
    getWindow: () => BrowserWindow | null;
    openSettingsWindow: () => void;
    getMcp: () => McpConnectionInfo;
    setMcpRunning: (enabled: boolean) => Promise<{ endpoint: string | null }>;
  },
): void {
  registry.register({
    name: "get_app_info",
    description:
      "获取 HoldWell 应用信息：版本、Electron/Node/Chrome 版本、进程运行时长",
    readOnly: true,
    handler: () => ({
      name: app.getName(),
      version: app.getVersion(),
      electron: process.versions.electron,
      node: process.versions.node,
      chrome: process.versions.chrome,
      uptimeSeconds: Math.round(process.uptime()),
    }),
  });

  registry.register({
    name: "list_commands",
    description: "列出当前注册的全部命令（即 MCP tools），含描述与只读标记",
    readOnly: true,
    handler: () =>
      registry.list().map((def) => ({
        name: def.name,
        description: def.description,
        readOnly: def.readOnly === true,
      })),
  });

  registry.register({
    name: "set_window_title",
    description: "设置主窗口标题（写操作演示命令，验证非只读命令全链路）",
    inputSchema: z.object({ title: z.string().min(1).max(100) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { title } = input as { title: string };
      const win = ctx.getWindow();
      if (!win) throw new Error("Main window not available");
      win.setTitle(title);
      return { title };
    },
  });

  registry.register({
    name: "show_main_window",
    description: "显示并聚焦主窗口（主窗口关闭后隐藏在托盘，本命令将其唤回）",
    readOnly: true,
    handler: () => {
      const win = ctx.getWindow();
      if (!win || win.isDestroyed())
        throw new Error("Main window not available");
      win.show();
      win.focus();
      return { shown: true };
    },
  });

  registry.register({
    name: "open_settings_window",
    description:
      "打开设置窗口（独立窗口，左 sidebar + 右内容区布局）；已打开时聚焦",
    readOnly: true,
    handler: () => {
      ctx.openSettingsWindow();
      return { opened: true };
    },
  });

  registry.register({
    name: "list_connectors",
    description:
      "列出可自动配置 HoldWell MCP 的 agent 连接器（如 Claude Code）及其配置状态；token 脱敏，仅显示末 4 位",
    readOnly: true,
    handler: async () => {
      const mcp = ctx.getMcp();
      const connectors = await listConnectors(mcp);
      return {
        endpoint: mcp.endpoint,
        tokenMasked: `****${mcp.token.slice(-4)}`,
        connectors,
      };
    },
  });

  registry.register({
    name: "set_mcp_server_running",
    description:
      "启动或停止 HoldWell 的 MCP server；停止后外部 agent 将无法连接，设置页可再次开启",
    inputSchema: z.object({ enabled: z.boolean() }),
    readOnly: false,
    handler: async (input: unknown) => {
      const { enabled } = input as { enabled: boolean };
      return ctx.setMcpRunning(enabled);
    },
  });

  registry.register({
    name: "configure_connector",
    description:
      "把 HoldWell 的 MCP server（含鉴权 token）写入指定 agent 的配置，enabled=false 时移除该配置；当前支持 claude_code（写 ~/.claude.json 的 mcpServers，写前自动备份）",
    inputSchema: z.object({
      connector: z.enum(["claude_code"]),
      enabled: z.boolean().default(true),
    }),
    readOnly: false,
    handler: async (input: unknown) => {
      const { connector, enabled } = input as {
        connector: "claude_code";
        enabled: boolean;
      };
      const mcp = ctx.getMcp();
      if (connector === "claude_code") {
        return setClaudeCodeConnector(mcp, enabled);
      }
      throw new Error(`Unknown connector: ${connector}`);
    },
  });
}
