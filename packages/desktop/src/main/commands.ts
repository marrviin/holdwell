import { app, clipboard, type BrowserWindow } from "electron";
import { z } from "zod";
import { CommandRegistry } from "@holdwell/electron-kit";

import {
  listConnectors,
  mcpServerConfigSnippet,
  setClaudeCodeConnector,
  type McpConnectionInfo,
} from "./connectors";
import {
  createDatabase,
  deleteDatabase,
  describeTable,
  exportTableCsv,
  listDatabases,
  listTables,
  queryTable,
} from "./datasources";

/**
 * 业务命令注册处。新功能 = 在这里注册一个命令，
 * renderer 的 UI 与外部 agent 的 MCP tool 共用同一个入口。
 */
export function registerAppCommands(
  registry: CommandRegistry,
  ctx: {
    getWindow: () => BrowserWindow | null;
    openSettingsWindow: (section?: string) => void;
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
      "打开设置窗口（独立窗口，左 sidebar + 右内容区布局）；已打开时聚焦。可选 section 直接选中某个设置分类（connectors = 连接器）",
    inputSchema: z.object({ section: z.enum(["connectors", "general"]).optional() }),
    readOnly: true,
    handler: (input: unknown) => {
      const { section } = input as { section?: string };
      ctx.openSettingsWindow(section);
      return { opened: true };
    },
  });

  registry.register({
    name: "copy_mcp_server_config",
    description:
      "把 HoldWell MCP server 的连接配置片段（JSON，含 token）复制到系统剪贴板，供任意 MCP 客户端手动粘贴",
    readOnly: true,
    handler: () => {
      clipboard.writeText(mcpServerConfigSnippet(ctx.getMcp()));
      return { copied: true };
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

  // ---- 数据源管理（应用托管的 SQLite 库；只浏览不开放自由 SQL） ----

  registry.register({
    name: "list_databases",
    description: "列出应用托管的所有 SQLite 数据库（名称、大小、表数量、创建日期）",
    readOnly: true,
    handler: () => listDatabases(),
  });

  registry.register({
    name: "create_database",
    description: "新建一个空 SQLite 数据库（userData/sqlite-databases/ 下，重名报错）",
    inputSchema: z.object({
      name: z.string().regex(/^[\w-]{1,64}$/, "名称仅限字母数字下划线中划线，长度 1-64"),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { name } = input as { name: string };
      return createDatabase(name);
    },
  });

  registry.register({
    name: "delete_database",
    description:
      "删除数据库：文件移入 sqlite-databases/.trash/（加时间戳防覆盖），不会物理删除，可手动找回",
    inputSchema: z.object({ name: z.string().min(1).max(64) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { name } = input as { name: string };
      return deleteDatabase(name);
    },
  });

  registry.register({
    name: "list_tables",
    description: "列出指定数据库的全部用户表及行数",
    inputSchema: z.object({ database: z.string().min(1).max(64) }),
    readOnly: true,
    handler: (input: unknown) => {
      const { database } = input as { database: string };
      return listTables(database);
    },
  });

  registry.register({
    name: "describe_table",
    description: "查看表结构：列/类型/主键、索引、建表 DDL、总行数",
    inputSchema: z.object({
      database: z.string().min(1).max(64),
      table: z.string().min(1).max(256),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { database, table } = input as { database: string; table: string };
      return describeTable(database, table);
    },
  });

  registry.register({
    name: "query_table",
    description:
      "分页读取表数据（offset/limit，limit 上限 500，可指定单列排序）；表名与列名经白名单校验，不接受自由 SQL",
    inputSchema: z.object({
      database: z.string().min(1).max(64),
      table: z.string().min(1).max(256),
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(500).default(200),
      orderBy: z.string().max(256).optional(),
      orderDir: z.enum(["asc", "desc"]).default("asc"),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { database, table, ...opts } = input as {
        database: string;
        table: string;
        offset?: number;
        limit?: number;
        orderBy?: string;
        orderDir?: "asc" | "desc";
      };
      return queryTable(database, table, opts);
    },
  });

  registry.register({
    name: "export_table_csv",
    description:
      "把整表导出为 CSV（流式写入 userData/exports/，返回文件路径与行数），适合大表",
    inputSchema: z.object({
      database: z.string().min(1).max(64),
      table: z.string().min(1).max(256),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { database, table } = input as { database: string; table: string };
      return exportTableCsv(database, table);
    },
  });
}
