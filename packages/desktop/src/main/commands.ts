import { join } from "node:path";

import { app, clipboard, type BrowserWindow } from "electron";
import { z } from "zod";
import { CommandRegistry, type CommandContext } from "@holdwell/electron-kit";

import {
  listConnectors,
  mcpServerConfigSnippet,
  setClaudeCodeConnector,
  type McpConnectionInfo,
} from "./connectors";
import { getAppearance, setAppearance, type ThemeMode } from "./appearance";
import { installSkill, listSkills, revealBundledSkillDir, uninstallSkill } from "./skills";
import {
  configureDatasourcesCache,
  invalidateDatasourcesCache,
  listTablesCached,
} from "./datasources-cache";
import {
  configureDbClient,
  createDatabase,
  deleteDatabase,
  describeTable,
  executeSql,
  exportTableCsv,
  listDatabases,
  queryTable,
} from "./db-client";
import {
  getDatabaseMeta,
  getTableMeta,
  setDatabaseMeta,
  setTableMeta,
  withTableMeta,
} from "./table-meta";
import {
  listTasks,
  runTask,
  stopTask,
  taskHistory,
  taskHeatmap,
  taskLogs,
  taskScript,
  taskStatus,
  revealTaskScript,
  createTask,
  deleteTask,
  setTaskCategory,
  setTaskSchedule,
  writeTaskScript,
} from "./tasks";
import { listTaskEnv, setTaskEnv } from "./task-env";
import {
  createCard,
  deleteCard,
  listCards,
  updateCard,
  validateCardSql,
  type CardInput,
} from "./dashboard";
import { putTemplateDoc } from "./template-protocol";
import {
  clearMessages,
  deleteMessage,
  listMessages,
  markRead,
  type ListMessagesOptions,
} from "./messages";
import { getLabState, listLabArtifacts, listLabDir, listLabLogs, openLabFile, pickLabDir, readLabFile, readLabLog, revealLabFile, setLabActive, toggleLabStar, writeLabLog } from "./lab";
import { labFileServerOrigin } from "./lab-file-server";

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
  // DB 操作跑在 worker 线程（见 db-client.ts），worker 里拿不到 app，路径在此注入
  configureDbClient({ exportsDir: join(app.getPath("userData"), "exports") });
  configureDatasourcesCache({
    cacheFile: join(app.getPath("userData"), "datasources-cache.json"),
  });

  registry.register({
    name: "get_app_info",
    description:
      "[应用] 获取 HoldWell 应用信息：版本、Electron/Node/Chrome 版本、进程运行时长",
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
    description: "[应用] 列出当前注册的全部命令（即 MCP tools），含描述与只读标记",
    readOnly: true,
    handler: () =>
      registry.list().map((def) => ({
        name: def.name,
        description: def.description,
        readOnly: def.readOnly === true,
        shortcut: def.shortcut ?? null,
      })),
  });

  registry.register({
    name: "set_window_title",
    description: "[应用] 设置主窗口标题（写操作演示命令，验证非只读命令全链路）",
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
    description: "[应用] 显示并聚焦主窗口（主窗口关闭后隐藏在托盘，本命令将其唤回）",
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
      "[应用] 打开设置窗口（独立窗口，左 sidebar + 右内容区布局）；已打开时聚焦。可选 section 直接选中某个设置分类（general = 通用 / appearance = 外观 / skills = 技能 / connectors = 连接器）",
    inputSchema: z.object({
      section: z.enum(["general", "appearance", "skills", "connectors"]).optional(),
    }),
    readOnly: true,
    shortcut: "CmdOrCtrl+,",
    handler: (input: unknown) => {
      const { section } = input as { section?: string };
      ctx.openSettingsWindow(section);
      return { opened: true };
    },
  });

  registry.register({
    name: "copy_mcp_server_config",
    description:
      "[MCP] 把 HoldWell MCP server 的连接配置片段（JSON，含 token）复制到系统剪贴板，供任意 MCP 客户端手动粘贴",
    readOnly: true,
    handler: () => {
      clipboard.writeText(mcpServerConfigSnippet(ctx.getMcp()));
      return { copied: true };
    },
  });

  registry.register({
    name: "list_connectors",
    description:
      "[MCP] 列出可自动配置 HoldWell MCP 的 agent 连接器（如 Claude Code）及其配置状态；token 脱敏，仅显示末 4 位",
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
      "[MCP] 启动或停止 HoldWell 的 MCP server；停止后外部 agent 将无法连接，设置页可再次开启",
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
      "[MCP] 把 HoldWell 的 MCP server（含鉴权 token）写入指定 agent 的配置，enabled=false 时移除该配置；当前支持 claude_code（写 ~/.claude.json 的 mcpServers，写前自动备份）",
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

  // ---- 技能安装：内置技能目录复制到 agent 技能目录 ----

  registry.register({
    name: "list_skills",
    description:
      "[技能] 列出可为 agent 安装的 HoldWell 内置技能及各 agent 的安装状态（技能目录、是否已安装、内置技能源路径）。安装用 install_skill",
    readOnly: true,
    handler: () => ({ skills: listSkills() }),
  });

  registry.register({
    name: "install_skill",
    description:
      "[技能] 把 HoldWell 内置技能目录（含 SKILL.md）复制到指定 agent 的技能目录（claude_code → ~/.claude/skills/holdwell/）。整目录覆盖：已有安装先移入 ~/.claude/skills/.trash/ 备份；可重复调用以更新技能",
    inputSchema: z.object({ agent: z.enum(["claude_code"]) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { agent } = input as { agent: string };
      return installSkill(agent);
    },
  });

  registry.register({
    name: "uninstall_skill",
    description:
      "[技能] 从指定 agent 的技能目录移除 HoldWell 技能（claude_code → ~/.claude/skills/holdwell/ 整目录移入 ~/.claude/skills/.trash/，不物理删除，可手动找回）。未安装时幂等返回 removed=false",
    inputSchema: z.object({ agent: z.enum(["claude_code"]) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { agent } = input as { agent: string };
      return uninstallSkill(agent);
    },
  });

  registry.register({
    name: "reveal_skill_dir",
    description:
      "[技能] 在 Finder 中打开 HoldWell 内置技能源目录（打包后为应用 resources 内的 skills/holdwell），可直接查看/编辑技能内容",
    readOnly: false,
    handler: () => revealBundledSkillDir(),
  });

  // ---- 数据源管理（~/.holdwell/data/ 的 SQLite 库；SQL 仅只读连接执行） ----

  registry.register({
    name: "db_list_databases",
    description:
      "[数据源] 列出 ~/.holdwell/data/ 下的所有 SQLite 数据库（名称、大小、表数量、创建日期），并附库的中文名/描述（title/description，来自 ~/.holdwell/meta/<db>.json）",
    readOnly: true,
    handler: () =>
      listDatabases().then((list) =>
        list.map((db) => ({ ...db, ...getDatabaseMeta(db.name) })),
      ),
  });

  registry.register({
    name: "db_create_database",
    description: "[数据源] 新建一个空 SQLite 数据库（~/.holdwell/data/ 下，重名报错）",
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
    name: "db_delete_database",
    description:
      "[数据源] 删除数据库：文件移入 ~/.holdwell/data/.trash/（加时间戳防覆盖），不会物理删除，可手动找回",
    inputSchema: z.object({ name: z.string().min(1).max(64) }),
    readOnly: false,
    handler: async (input: unknown) => {
      const { name } = input as { name: string };
      const result = await deleteDatabase(name);
      invalidateDatasourcesCache(name);
      return result;
    },
  });

  registry.register({
    name: "db_list_tables",
    description:
      "[数据源] 列出指定数据库的全部用户表及行数，并附中文名/描述（title/description，来自 ~/.holdwell/meta/<db>.json）。带缓存：库文件未变直接回缓存；变了先回旧值并后台重数（新值经 datasources:tables-updated 事件推送给 UI）",
    inputSchema: z.object({ database: z.string().min(1).max(64) }),
    readOnly: true,
    handler: (input: unknown, ctx: CommandContext) => {
      const { database } = input as { database: string };
      const getWindow = ctx["getWindow"] as (() => BrowserWindow | null) | undefined;
      // 元数据每次现读 sidecar 文件（很小），手改 ~/.holdwell/meta/<db>.json 无需重启
      return listTablesCached(database, (tables) => {
        getWindow?.()?.webContents.send("datasources:tables-updated", {
          database,
          tables: withTableMeta(database, tables),
        });
      }).then((tables) => withTableMeta(database, tables));
    },
  });

  registry.register({
    name: "db_describe_table",
    description:
      "[数据源] 查看表结构：列（含列中文名 title 与口径说明 description）、索引、建表 DDL、总行数，附表的中文名/描述（title/description）；metaOnly=true 时跳过总行数统计（大表 COUNT 慢），rowCount 返回 -1",
    inputSchema: z.object({
      database: z.string().min(1).max(64),
      table: z.string().min(1).max(256),
      metaOnly: z.boolean().default(false),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { database, table, metaOnly } = input as {
        database: string;
        table: string;
        metaOnly: boolean;
      };
      const meta = getTableMeta(database, table);
      return describeTable(database, table, { metaOnly }).then((detail) => ({
        ...detail,
        ...meta,
        // 列中文名/说明合并进逐列结构，方便 UI 表格与 agent 按列读取
        columns: detail.columns.map((c) => ({
          ...c,
          title: meta.columns?.[c.name]?.title,
          description: meta.columns?.[c.name]?.description,
        })),
      }));
    },
  });

  registry.register({
    name: "meta_set_table",
    description:
      "[元数据] 设置表的中文名称（title）、中文描述（description）与逐列元数据（columns：列名→说明或 { title, description }，逐列合并；列的 title/description 传空字符串即清除，纯字符串只改说明、保留列中文名），写入 ~/.holdwell/meta/<database>.json；表级 title/description 传空字符串即清除。新建表后必须先调本 tool 补齐表与逐列的中文名，否则视为建表未完成",
    inputSchema: z.object({
      database: z.string().min(1).max(64),
      table: z.string().min(1).max(256),
      title: z.string().max(100).optional(),
      description: z.string().max(2000).optional(),
      columns: z
        .record(
          z.string().max(256),
          z.union([
            z.string().max(500),
            z.object({
              title: z.string().max(100).optional(),
              description: z.string().max(500).optional(),
            }),
          ]),
        )
        .optional(),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { database, table, ...patch } = input as {
        database: string;
        table: string;
        title?: string;
        description?: string;
        columns?: Record<string, string | { title?: string; description?: string }>;
      };
      return { database, table, ...setTableMeta(database, table, patch) };
    },
  });

  registry.register({
    name: "meta_set_database",
    description:
      "[元数据] 设置数据库的中文名称（title）与中文描述（description），写入 ~/.holdwell/meta/<database>.json 顶层；字段传空字符串即清除",
    inputSchema: z.object({
      database: z.string().min(1).max(64),
      title: z.string().max(100).optional(),
      description: z.string().max(2000).optional(),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { database, ...patch } = input as {
        database: string;
        title?: string;
        description?: string;
      };
      return { database, ...setDatabaseMeta(database, patch) };
    },
  });

  registry.register({
    name: "db_query_table",
    description:
      "[数据源] 分页读取表数据（offset/limit，limit 上限 500，可指定单列排序）；表名与列名经白名单校验。自由查询请用 execute_sql",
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
    name: "db_execute_sql",
    description:
      "[数据源] 在指定数据库上执行只读 SQL 查询：仅允许单条 SELECT / WITH / VALUES / PRAGMA 语句，连接层只读（写入会被数据库拒绝）。默认返回 200 行（上限 1000），truncated 表示结果被截断。可查视图。大查询（全表扫描千万行）可能耗时数十秒",
    inputSchema: z.object({
      database: z.string().min(1).max(64),
      sql: z.string().min(1).max(10000),
      limit: z.number().int().min(1).max(1000).default(200),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { database, sql, limit } = input as {
        database: string;
        sql: string;
        limit: number;
      };
      return executeSql(database, sql, limit);
    },
  });

  registry.register({
    name: "db_export_table_csv",
    description:
      "[数据源] 把整表导出为 CSV（流式写入 userData/exports/，返回文件路径与行数），适合大表",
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

  // ---- 外观（主题）：持久化 + nativeTheme，变化广播给所有窗口 ----

  registry.register({
    name: "get_appearance",
    description:
      "[外观] 获取外观设置：theme 为用户选择（light/dark/system），effective 为实际生效明暗（system 已按操作系统解析）",
    readOnly: true,
    handler: () => getAppearance(),
  });

  registry.register({
    name: "set_appearance",
    description:
      "[外观] 设置主题风格：light 浅色 / dark 深色 / system 跟随系统。持久化并立即应用到所有窗口",
    inputSchema: z.object({
      theme: z.enum(["light", "dark", "system"]),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { theme } = input as { theme: ThemeMode };
      return setAppearance(theme);
    },
  });

  // ---- 数据任务：注册表 + 执行器（~/.holdwell/tasks/，设计见 docs/tasks.md） ----

  /** 定时调度入参（本地时间）：interval=固定间隔 / daily=每天 / weekly=每周指定星期几（0=周日） */
  const scheduleSchema = z.union([
    z.object({
      type: z.literal("interval"),
      everyMinutes: z.number().int().min(1).max(525600),
    }),
    z.object({
      type: z.literal("daily"),
      at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "at 须为 HH:mm"),
    }),
    z.object({
      type: z.literal("weekly"),
      days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
      at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "at 须为 HH:mm"),
    }),
  ]);
  type ScheduleInput = z.infer<typeof scheduleSchema>;

  registry.register({
    name: "task_list",
    description:
      "[任务] 列出全部数据任务：id、中文名、描述、命令与参数、超时、启用状态、定时配置（schedule/scheduleEnabled/nextRunAt）、running 标记，以及最近一次运行摘要（状态/进度/起止时间/错误）",
    readOnly: true,
    handler: () => listTasks(),
  });

  registry.register({
    name: "task_run",
    description:
      "[任务] 按任务 id 触发执行，立即返回 { runId, alreadyRunning }，不阻塞等结果（长任务用 task_status 轮询进度）。单飞：任务已在运行时返回现有 runId，不会起第二个进程。只能触发注册表内的任务",
    inputSchema: z.object({ id: z.string().min(1).max(64) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { id } = input as { id: string };
      return runTask(id);
    },
  });

  registry.register({
    name: "task_status",
    description:
      "[任务] 查运行详情与结构化进度：传 runId 查指定运行，传 id 查该任务最近一次运行。返回 status（running/ok/fail/cancelled/interrupted）、progressDone/progressTotal/progressNote、起止时间、退出码、err",
    inputSchema: z.object({
      id: z.string().min(1).max(64).optional(),
      runId: z.number().int().positive().optional(),
    }),
    readOnly: true,
    handler: (input: unknown) =>
      taskStatus(input as { id?: string; runId?: number }),
  });

  registry.register({
    name: "task_stop",
    description:
      "[任务] 停止运行中的任务：杀整个进程组（SIGTERM，3 秒宽限后 SIGKILL），运行记录置 cancelled。任务脚本应可断点续跑，停止不丢已完成单元",
    inputSchema: z.object({ id: z.string().min(1).max(64) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { id } = input as { id: string };
      return stopTask(id);
    },
  });

  registry.register({
    name: "task_delete",
    description:
      "[任务] 删除任务：移除注册记录与全部运行历史（含日志索引）；任务工作区 ~/.holdwell/tasks/<id>/（脚本与日志）一并回收，无工作区的存量任务脚本留在旧扁平目录。运行中的任务拒绝删除，需先 task_stop",
    inputSchema: z.object({ id: z.string().min(1).max(64) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { id } = input as { id: string };
      return deleteTask(id);
    },
  });

  registry.register({
    name: "task_set_category",
    description:
      "[任务] 设置任务类别（数据采集/数据清洗/数据转换/数据分析/数据同步/其他），影响详情页徽标展示",
    inputSchema: z.object({
      id: z.string().min(1).max(64),
      category: z.enum([
        "collect",
        "clean",
        "transform",
        "analyze",
        "sync",
        "other",
      ]),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { id, category } = input as { id: string; category: string };
      return setTaskCategory(id, category);
    },
  });

  registry.register({
    name: "task_logs",
    description:
      "[任务] 读指定运行的日志尾部 N 行（默认 200，上限 2000），含 stdout/stderr 与执行器标记行；失败取证用",
    inputSchema: z.object({
      runId: z.number().int().positive(),
      tail: z.number().int().min(1).max(2000).default(200),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { runId, tail } = input as { runId: number; tail: number };
      return taskLogs(runId, tail);
    },
  });

  registry.register({
    name: "task_history",
    description: "[任务] 查任务的运行历史（默认最近 20 条，上限 100），按时间倒序",
    inputSchema: z.object({
      id: z.string().min(1).max(64),
      limit: z.number().int().min(1).max(100).default(20),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { id, limit } = input as { id: string; limit: number };
      return taskHistory(id, limit);
    },
  });

  registry.register({
    name: "task_heatmap",
    description:
      "[任务] 查任务近 N 天（默认 91 天，上限 365）的每日执行聚合（本地日粒度）：[{ date: YYYY-MM-DD, total, ok, fail, stopped }]，缺数据的天补零。做执行热力图/统计用",
    inputSchema: z.object({
      id: z.string().min(1).max(64),
      days: z.number().int().min(7).max(365).default(91),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { id, days } = input as { id: string; days: number };
      return taskHeatmap(id, days);
    },
  });

  registry.register({
    name: "task_script",
    description:
      "[任务] 读任务引用的脚本文件内容（解释器+首参文件，或命令本身即脚本）。返回 path/language/content/truncated；内联 -c 等无独立脚本时 path 为 null。超长截断到 20 万字符",
    inputSchema: z.object({ id: z.string().min(1).max(64) }),
    readOnly: true,
    handler: (input: unknown) => {
      const { id } = input as { id: string };
      return taskScript(id);
    },
  });

  registry.register({
    name: "task_reveal_script",
    description:
      "[任务] 在 Finder 中打开任务脚本所在目录并选中脚本文件（shell.showItemInFolder）。无独立脚本文件时报错",
    inputSchema: z.object({ id: z.string().min(1).max(64) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { id } = input as { id: string };
      return revealTaskScript(id);
    },
  });

  registry.register({
    name: "task_env_list",
    description:
      "[任务] 读数据任务环境变量配置（{ vars: [{key,value}] }，含明文值，供设置 UI 编辑）。agent 写脚本只需键名时用 task_env_keys，避免把密钥带进上下文",
    inputSchema: z.object({}),
    readOnly: true,
    handler: () => listTaskEnv(),
  });

  registry.register({
    name: "task_env_keys",
    description:
      "[任务] 只返回已配置环境变量的键名 { keys: [...] }（不含值）。agent 写任务脚本时据此引用变量：bash 用 $KEY、python 用 os.environ[\"KEY\"]；执行器 spawn 时注入并覆盖同名系统变量",
    inputSchema: z.object({}),
    readOnly: true,
    handler: () => ({ keys: listTaskEnv().vars.map((v) => v.key) }),
  });

  registry.register({
    name: "task_env_set",
    description:
      "[任务] 整体替换数据任务环境变量配置并持久化（userData/task-env.json）。键名须匹配 [A-Za-z_][A-Za-z0-9_]* 且不可重复；返回保存后的 { vars }",
    inputSchema: z.object({
      vars: z
        .array(z.object({ key: z.string().max(128), value: z.string().max(4096) }))
        .max(200),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { vars } = input as { vars: { key: string; value: string }[] };
      return setTaskEnv(vars);
    },
  });

  registry.register({
    name: "task_script_write",
    description:
      "[任务] 写任务脚本（文件名仅字母数字._-；已存在需 overwrite=true）。推荐传 taskId：脚本写入任务工作区 ~/.holdwell/tasks/<taskId>/scripts/（task_create 若未指定 cwd 将默认指向该工作区，临时文件不冲突，删任务整体回收）；省略 taskId 则写入旧扁平目录（存量兼容）。返回 { path, envKeys }：envKeys 为当前可注入的环境变量键名，脚本内 bash 用 $KEY、python 用 os.environ[\"KEY\"] 读取；值不下发。写完用 task_create 注册（command=解释器、args=[path,...]）",
    inputSchema: z.object({
      taskId: z.string().min(1).max(64).optional(),
      name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
      content: z.string().max(200000),
      overwrite: z.boolean().default(false),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { taskId, name, content, overwrite } = input as {
        taskId?: string;
        name: string;
        content: string;
        overwrite: boolean;
      };
      return writeTaskScript({ taskId, name, content, overwrite });
    },
  });

  registry.register({
    name: "task_create",
    description:
      "[任务] 注册新任务（id 小写字母数字连字符；冲突报错不更新）。command+args 指向解释器与脚本（如 /bin/bash + [path]）或任意可执行命令；执行时注入 task_env 配置的环境变量。cwd 未指定时：任务工作区存在（脚本经 task_script_write{taskId} 写入）则默认指向它，否则用共享根目录。可选 schedule 一步配好定时（interval/daily/weekly，见 task_schedule_set）。返回任务摘要 + envKeys。典型闭环：task_env_keys → task_script_write{taskId} → task_create → task_run → task_status/task_logs",
    inputSchema: z.object({
      id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
      name: z.string().min(1).max(64),
      category: z.string().max(32).default("data"),
      description: z.string().max(500).default(""),
      command: z.string().min(1).max(512),
      args: z.array(z.string().max(512)).max(64).default([]),
      cwd: z.string().max(512).optional(),
      timeoutSecs: z.number().int().min(1).max(86400).default(3600),
      enabled: z.boolean().default(true),
      schedule: scheduleSchema.optional(),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const o = input as {
        id: string;
        name: string;
        category: string;
        description: string;
        command: string;
        args: string[];
        cwd?: string;
        timeoutSecs: number;
        enabled: boolean;
        schedule?: ScheduleInput;
      };
      return createTask(o);
    },
  });

  registry.register({
    name: "task_schedule_set",
    description:
      "[任务] 设置/清除任务定时执行（本地时间）：interval=每 N 分钟、daily=每天 HH:mm、weekly=每周指定星期几（days 用 0=周日…6=周六）+ HH:mm。schedule=null 清除定时；schedule 省略时仅切 enabled 启停（保留配置）。设置后 app 在运行期间自动触发，行为等同 task_run（单飞：到点时仍在运行则跳过本轮）；应用退出期间不执行，重启后错过的调度补跑一次（配置 catchUp=false 关闭补跑）。返回 { schedule, scheduleEnabled, nextRunAt }",
    inputSchema: z.object({
      id: z.string().min(1).max(64),
      schedule: scheduleSchema.nullable().optional(),
      enabled: z.boolean().optional(),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { id, schedule, enabled } = input as {
        id: string;
        schedule?: ScheduleInput | null;
        enabled?: boolean;
      };
      return setTaskSchedule({ id, schedule, enabled });
    },
  });

  // ---- 仪表盘：观测卡片注册表（~/.holdwell/dashboard.json，设计见 docs/dashboard.md） ----

  /** 卡片指向的库必须真实存在：agent 建卡即得反馈，不把坏卡留到渲染时才报错 */
  async function assertDatabaseExists(database: string): Promise<void> {
    const dbs = await listDatabases();
    if (!dbs.some((d) => d.name === database)) {
      throw new Error(`数据库不存在: ${database}（用 db_list_databases 查看可用库）`);
    }
  }

  // ---- 实验室：用户自选的实验项目目录集合（~/.holdwell/lab.json） ----

  registry.register({
    name: "lab_get_dir",
    description:
      "[实验室] 获取实验项目列表与当前激活项目：projects 各含 id/name/dir/exists（exists=false 表示目录被外部删除）/dataDir（项目专属数据目录 ~/.holdwell/lab/<项目名>/，恒存在，可按项目保存相关内容）；activeId 为 null 表示无激活项目（UI 引导添加）；previewOrigin 为本地媒体预览服务的带 token 基址（127.0.0.1，启动期有效，勿外传）。切换用 lab_set_active，添加用 lab_pick_dir",
    readOnly: true,
    handler: () => ({ ...getLabState(), previewOrigin: labFileServerOrigin() }),
  });

  registry.register({
    name: "lab_pick_dir",
    description:
      "[实验室] 打开系统目录选择对话框（macOS 对话框内可直接新建文件夹）供用户选择/创建实验文件夹，选中后作为一个实验项目加入列表并设为激活项目（同目录已存在则仅切换激活）；取消时状态不变。此命令必须由用户在 UI 中触发（agent 调用会弹出模态对话框）",
    readOnly: false,
    handler: async () => ({
      ...(await pickLabDir()),
      previewOrigin: labFileServerOrigin(),
    }),
  });

  registry.register({
    name: "lab_set_active",
    description:
      "[实验室] 切换激活的实验项目：后续 lab_list_dir / lab_list_artifacts / lab_open_file 默认作用于该项目",
    inputSchema: z.object({ id: z.string().min(1).max(64) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { id } = input as { id: string };
      // 返回与 lab_get_dir 同构（含 previewOrigin）：renderer 的 store 以回包整体覆盖状态
      return { ...setLabActive(id), previewOrigin: labFileServerOrigin() };
    },
  });

  registry.register({
    name: "lab_list_dir",
    description:
      "[实验室] 列出实验项目目录（或其子目录 path，相对路径 / 分隔）下的文件与文件夹：名称、相对路径、类型、大小、修改时间、starred 星标；目录在前，同类中加星的在前、其余按名称排序。默认作用于激活项目（projectId 可指定），未添加项目或 path 越出项目目录报错",
    inputSchema: z.object({
      path: z.string().max(1024).default(""),
      projectId: z.string().max(64).optional(),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { path, projectId } = input as { path?: string; projectId?: string };
      return listLabDir(path ?? "", projectId);
    },
  });

  registry.register({
    name: "lab_list_artifacts",
    description:
      "[实验室] 递归扫描实验项目收集产物文件（按扩展名分类：markdown/html/image/video），返回名称/相对路径/类型分组/大小/修改时间/starred 星标；加星的排在最前，其余按修改时间倒序。跳过隐藏项与 node_modules 等噪音目录，深度 6、上限 2000 个（truncated 标记截断）。默认作用于激活项目（projectId 可指定），未添加项目报错",
    inputSchema: z.object({ projectId: z.string().max(64).optional() }),
    readOnly: true,
    handler: (input: unknown) => {
      const { projectId } = input as { projectId?: string };
      return listLabArtifacts(projectId);
    },
  });

  registry.register({
    name: "lab_open_file",
    description:
      "[实验室] 用系统默认应用打开实验项目内的产物文件（path 为相对路径，越界报错；仅限文件）：HTML/图片/视频走系统预览、md 走默认编辑器。默认作用于激活项目（projectId 可指定）",
    inputSchema: z.object({
      path: z.string().min(1).max(1024),
      projectId: z.string().max(64).optional(),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { path, projectId } = input as { path: string; projectId?: string };
      return openLabFile(path, projectId);
    },
  });

  registry.register({
    name: "lab_read_file",
    description:
      "[实验室] 读取实验项目内的文件供预览（path 相对路径，越界报错，仅限文件）：文本文件返回 utf8 内容（上限 40 万字符，truncated 标记截断），二进制（图片/视频等）返回 base64 + MIME（上限 20MB）。默认作用于激活项目（projectId 可指定）",
    inputSchema: z.object({
      path: z.string().min(1).max(1024),
      projectId: z.string().max(64).optional(),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { path, projectId } = input as { path: string; projectId?: string };
      return readLabFile(path, projectId);
    },
  });

  registry.register({
    name: "lab_reveal_file",
    description:
      "[实验室] 在 Finder 中显示实验项目内的文件/目录并选中（path 相对路径，越界或不存在报错）。默认作用于激活项目（projectId 可指定）",
    inputSchema: z.object({
      path: z.string().min(1).max(1024),
      projectId: z.string().max(64).optional(),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { path, projectId } = input as { path: string; projectId?: string };
      return revealLabFile(path, projectId);
    },
  });

  registry.register({
    name: "lab_star_file",
    description:
      "[实验室] 给实验项目内的文件/目录加星标或取消星标（path 相对路径，越界或不存在报错；starred 缺省为切换）。星标按项目持久化，lab_list_dir / lab_list_artifacts 返回条目带 starred 字段且加星的排在前面",
    inputSchema: z.object({
      path: z.string().min(1).max(1024),
      starred: z.boolean().optional(),
      projectId: z.string().max(64).optional(),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { path, starred, projectId } = input as {
        path: string;
        starred?: boolean;
        projectId?: string;
      };
      return toggleLabStar(path, starred, projectId);
    },
  });

  registry.register({
    name: "lab_write_log",
    description:
      "[实验室] 记录/更新一篇实验日志（markdown 正文），按项目持久化到项目数据目录。典型用法：完成一轮实验/任务后，把当天的改动内容、运行的任务、生成的产物等总结成一篇结构化日志（做了什么/结果如何/产物路径/下一步）；同一实验日已有日志时先 lab_list_logs 找到它传 logId 更新，否则新建。date 为实验日期 YYYY-MM-DD（缺省今天），logId 传已存在的日志 id 即更新其标题/日期/正文",
    inputSchema: z.object({
      title: z.string().min(1).max(200),
      content: z.string().min(1).max(500_000),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
      logId: z.string().max(64).optional(),
      projectId: z.string().max(64).optional(),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { title, content, date, logId, projectId } = input as {
        title: string;
        content: string;
        date?: string;
        logId?: string;
        projectId?: string;
      };
      return writeLabLog({ title, content, date, logId }, projectId);
    },
  });

  registry.register({
    name: "lab_list_logs",
    description:
      "[实验室] 列出实验项目的实验日志：id/标题/实验日期/创建与更新时间，按日期倒序（最近在前）。日志正文用 lab_read_log 读取",
    inputSchema: z.object({ projectId: z.string().max(64).optional() }),
    readOnly: true,
    handler: (input: unknown) => {
      const { projectId } = input as { projectId?: string };
      return listLabLogs(projectId);
    },
  });

  registry.register({
    name: "lab_read_log",
    description:
      "[实验室] 读取一篇实验日志：返回元数据（标题/实验日期/时间戳）与 markdown 正文",
    inputSchema: z.object({
      logId: z.string().min(1).max(64),
      projectId: z.string().max(64).optional(),
    }),
    readOnly: true,
    handler: (input: unknown) => {
      const { logId, projectId } = input as {
        logId: string;
        projectId?: string;
      };
      return readLabLog(logId, projectId);
    },
  });

  registry.register({
    name: "dash_list",
    description:
      "[仪表盘] 列出仪表盘全部观测卡片：标题/口径/布局参数（colSpan 占列数、height px）/指向的库与 SQL/display 形态/自定义 template（有则优先于 display）/刷新间隔。创建卡片前先调本命令看现有布局，避免同义卡",
    readOnly: true,
    handler: () => listCards(),
  });

  registry.register({
    name: "dash_create",
    description:
      "[仪表盘] 创建观测卡片：一条只读 SQL（单条 SELECT/WITH，把聚合/排序写进语句）供数的常驻展示，渲染为 HTML 模板+数据注入——卡片存查询定义而非数据快照，数据现查、改库自动反映。传 template（自包含 HTML）做自定义展示：{{#rows}}…{{/rows}} 遍历行，块内 {{列名}} 取行值（默认 HTML 转义，{{{列名}}} 原样），块外取首行，特殊变量 rowCount / _first（首行首列）。模板可含 <script>（在隔离沙箱执行：无宿主 DOM/preload 访问、无网络请求），含脚本时卡片 header 会显示脚本徽标。模板约束：①颜色只用注入的主题变量（--foreground/--background/--muted-foreground/--border/--primary 等），禁止硬编码颜色，别用 prefers-color-scheme（iframe 反映 OS 而非 app 主题）；②沙箱无网络，外链 CSS/JS/图片/字体不可用，样式内联 <style>、图标用 Unicode/内联 SVG；③渲染进固定高度 iframe，内容超高被裁切而非撑开，长文本自行 line-clamp/overflow；④metric/table/line/bar 能表达的优先内置 display，模板留给特殊排版。不传 template 则用内置形态 display：metric 首行首列大数字（建议 colSpan 1 / height 160）；line|bar 单系列图，首列为 x 轴、次列为值（建议 2 / 280）；table 渲染全部行列（建议 3-4 / 360+）。id 可选 kebab-case，不传自动生成，冲突报错",
    inputSchema: z.object({
      id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).optional(),
      title: z.string().min(1).max(64),
      description: z.string().max(500).default(""),
      colSpan: z.number().int().min(1).max(4).default(1),
      height: z.number().int().min(160).max(800).default(280),
      database: z.string().min(1).max(64),
      sql: z.string().min(1).max(4000),
      limit: z.number().int().min(1).max(500).default(100),
      display: z.enum(["metric", "table", "line", "bar"]).default("table"),
      template: z.string().max(65536).default(""),
      refreshSecs: z.number().int().min(0).max(86400).default(0),
    }),
    readOnly: false,
    handler: async (input: unknown) => {
      const o = input as CardInput;
      validateCardSql(o.sql);
      await assertDatabaseExists(o.database);
      return createCard(o);
    },
  });

  registry.register({
    name: "dash_update",
    description:
      "[仪表盘] 按 id 更新卡片任意字段（title/description/colSpan/height/database/sql/limit/display/template/refreshSecs），只传要改的；改 sql/database 时校验。template 语法同 dash_create（有则优先于 display，传空串可回退内置形态）。可选 beforeId 重排：卡片移到该 id 卡片之前（null = 移到末尾）。排版口径同 dash_create",
    inputSchema: z.object({
      id: z.string().min(1).max(64),
      title: z.string().min(1).max(64).optional(),
      description: z.string().max(500).optional(),
      colSpan: z.number().int().min(1).max(4).optional(),
      height: z.number().int().min(160).max(800).optional(),
      database: z.string().min(1).max(64).optional(),
      sql: z.string().min(1).max(4000).optional(),
      limit: z.number().int().min(1).max(500).optional(),
      display: z.enum(["metric", "table", "line", "bar"]).optional(),
      template: z.string().max(65536).optional(),
      refreshSecs: z.number().int().min(0).max(86400).optional(),
      beforeId: z.string().min(1).max(64).nullable().optional(),
    }),
    readOnly: false,
    handler: async (input: unknown) => {
      const { id, sql, database, beforeId, ...patch } = input as Partial<CardInput> & {
        id: string;
        beforeId?: string | null;
      };
      if (sql !== undefined) validateCardSql(sql);
      if (database !== undefined) await assertDatabaseExists(database);
      // sql/database 校验后要合回 patch（normalizeCard 对 undefined 字段跳过）
      return updateCard(
        id,
        { ...(patch as Partial<CardInput>), sql, database },
        { beforeId },
      );
    },
  });

  registry.register({
    name: "dash_delete",
    description: "[仪表盘] 按 id 删除观测卡片",
    inputSchema: z.object({ id: z.string().min(1).max(64) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { id } = input as { id: string };
      return deleteCard(id);
    },
  });

  registry.register({
    name: "dash_template_doc",
    description:
      "[仪表盘] 把渲染好的模板 HTML 放入内置模板文档服务，返回可作卡片 iframe src 的 holdwell-template:// URL。模板卡含脚本时 TemplateView 走本通道（srcdoc 会继承宿主 CSP、脚本被拦）；响应自带 CSP：脚本/样式放行，网络请求全禁",
    inputSchema: z.object({ html: z.string().min(1).max(200000) }),
    readOnly: false,
    handler: (input: unknown) => {
      const { html } = input as { html: string };
      return { url: putTemplateDoc(html) };
    },
  });

  // ---- 消息通知（消息中心） ----

  const messageKindSchema = z.enum([
    "task_result",
    "task_schedule",
    "data_sync",
    "lab",
    "system",
  ]);

  registry.register({
    name: "message_list",
    description:
      "[消息] 列出消息中心通知（最新在前）：id、kind、level、title、body、link（跳转目标）、createdAt、readAt，返回 { items, unreadCount }。可按 kind / unreadOnly 筛选；limit 默认 50（上限 200）；beforeId 传给上一页最后一条的 id 翻页",
    inputSchema: z.object({
      kind: messageKindSchema.optional(),
      unreadOnly: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
      beforeId: z.number().int().positive().optional(),
    }),
    readOnly: true,
    handler: (input: unknown) => listMessages((input ?? {}) as ListMessagesOptions),
  });

  registry.register({
    name: "message_update",
    description:
      "[消息] 更新消息状态：mark_read（传 id 或 ids）标为已读、mark_all_read 全部已读、delete（传 id）删除单条、clear_read 清空已读；返回 { unreadCount }（clear_read 另含 removed）",
    inputSchema: z.object({
      action: z.enum(["mark_read", "mark_all_read", "delete", "clear_read"]),
      id: z.number().int().positive().optional(),
      ids: z.array(z.number().int().positive()).max(200).optional(),
    }),
    readOnly: false,
    handler: (input: unknown) => {
      const { action, id, ids } = input as {
        action: "mark_read" | "mark_all_read" | "delete" | "clear_read";
        id?: number;
        ids?: number[];
      };
      if (action === "mark_all_read") return markRead("all");
      if (action === "clear_read") return clearMessages({ readOnly: true });
      if (id == null && (ids == null || ids.length === 0)) {
        throw new Error(`${action} 需要 id 或 ids`);
      }
      if (action === "mark_read") return markRead(ids ?? [id!]);
      // delete：逐个删除，返回最后未读数
      const list = ids ?? [id!];
      let last = { unreadCount: 0 };
      for (const one of list) last = deleteMessage(one);
      return last;
    },
  });
}
