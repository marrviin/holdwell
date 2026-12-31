import { useEffect, useRef, useState } from "react";
import {
  CheckIcon,
  ChevronRightIcon,
  DatabaseIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SquareTerminalIcon,
  Trash2Icon,
} from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@holdwell/ui/components/alert-dialog";
import { Alert, AlertTitle } from "@holdwell/ui/components/alert";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@holdwell/ui/components/context-menu";
import {
  SidebarInput,
  SidebarTrigger,
  useSidebar,
} from "@holdwell/ui/components/sidebar";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@holdwell/ui/components/sidebar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@holdwell/ui/components/collapsible";

import type { DbInfo, TableLite } from "./types";
import { type TaskInfo, TASK_CATEGORY_ICON } from "../tasks/types";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import { StableBoldText } from "@/components/stable-bold-text";
import { handleListKeyDown } from "@/hooks/use-list-keyboard";

/** 新建入口的提示词模板：复制给已连接 HoldWell 的 agent，由它推荐方案并确认后创建 */
export const NEW_DB_PROMPT = `请引导我在 HoldWell 中新建一个数据库。我只需要告诉你这个库用来存什么。

流程：
1. 我说一句库的用途；
2. 你据此推荐库名（kebab-case，可作文件名）、中文名与一句话描述，列出来让我确认；
3. 我不满意就直接说，你调整后重新给我确认；
4. 我确认后执行并汇报：db_create_database 建库 → meta_set_database 写中文名/描述 → db_list_databases 确认成功。`;

export const NEW_TASK_PROMPT = `请引导我在 HoldWell 注册一个数据任务。我只需要告诉你这个任务要做什么。

流程：
1. 我说一句任务要做什么；
2. 你据此推荐任务 id（kebab-case）与中文名、执行方式（现成命令或你帮我写脚本）、超时时长（默认 1 小时），列出来让我确认；
3. 我不满意就直接说，你调整后重新给我确认；
4. 我确认后执行并汇报：
   - 需要脚本时 task_script_write 写到 scripts/<id>.sh，进度按行输出 [progress] done=<n> total=<total> note=<说明>，支持断点续跑；
   - task_create 注册：command="/bin/bash"、args=[脚本绝对路径]，timeout_secs 按确认值；
   - task_run 试运行，task_status 确认 ok，task_logs 检查输出。`;

/** 新建数据表提示词：按目标库生成；建表走本地 sqlite3（MCP 无 DDL 通道），元数据走 meta_set_table */
export const newTablePrompt = (dbName: string, dbLabel: string): string =>
  `请引导我在 HoldWell 的数据库「${dbLabel}」（${dbName}）下新建一个数据表。我只需要告诉你这张表要存什么。

流程：
1. 我说一句表要存什么；
2. 你据此推荐表名（snake_case）、中文名、一句话描述与列结构（列名 snake_case、SQLite 类型、主键/唯一约束，每列配中文名与口径说明），列出来让我确认；
3. 我不满意就直接说，你调整后重新给我确认；
4. 我确认后执行并汇报：
   - 用本地 sqlite3 在 ~/.holdwell/data/${dbName}.db 建表（CREATE TABLE IF NOT EXISTS；常规主键 id INTEGER PRIMARY KEY，需要审计列时加 created_at/updated_at TEXT DEFAULT (datetime('now', 'localtime'))）；
   - meta_set_table 写表级中文名/描述与逐列中文名/说明（columns 逐列合并）；
   - db_list_tables 确认建表成功。`;

/** 组内末尾固定的「新建」菜单项，样式与普通菜单一致 */
function NewItemRow({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton onClick={onClick}>
        <PlusIcon className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** 表行：有中文名时两行（中文名 + 原表名） */
function TableRow({
  db,
  table,
  active,
  onSelect,
}: {
  db: string;
  table: TableLite;
  active: boolean;
  onSelect: (sel: { db: string; table: string }) => void;
}) {
  return (
    <SidebarMenuSubButton
      isActive={active}
      className="min-h-7"
      render={
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 text-left"
        />
      }
      onClick={() => onSelect({ db, table: table.name })}
    >
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="truncate">{table.title ?? table.name}</span>
        {table.title ? (
          <span className="truncate font-mono text-[10px] leading-4 font-normal text-muted-foreground">
            {table.name}
          </span>
        ) : null}
      </span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {table.rowCount < 0 ? "?" : table.rowCount.toLocaleString()}
      </span>
    </SidebarMenuSubButton>
  );
}

interface DatasourcesSidebarProps {
  dbs: DbInfo[] | null;
  tablesByDb: Record<string, TableLite[]>;
  selected: { db: string; table: string } | null;
  onSelect: (sel: { db: string; table: string }) => void;
  /** 数据库详情页当前展示的库（与表/任务选择互斥） */
  selectedDb: string | null;
  /** 右侧动作：在内容区打开数据库页面 */
  onOpenDbPage: (name: string) => void;
  /** 数据任务分组：任务列表 + 选中态（与表选择互斥） */
  tasks: TaskInfo[] | null;
  selectedTaskId: string | null;
  onSelectTask: (id: string) => void;
  /** 面板开合（内容区 header 的常驻按钮控制），关闭时宽度动画归零 */
  open: boolean;
  /** 新建入口对话框状态，提升在 DatasourcesView（总览 Empty 按钮也会触发） */
  promptDialog: PromptDialog;
  onPromptDialogChange: (v: PromptDialog) => void;
}

/** 新建入口对话框状态：null = 关闭 */
export type PromptDialog = {
  title: string;
  text: string;
} | null;

/** 数据源工作区：二级 sidebar（库分组 + 表列表）+ 右侧内容（总览 ↔ 表详情） */
function DatasourcesSidebar({
  dbs,
  tablesByDb,
  selected,
  onSelect,
  selectedDb,
  onOpenDbPage,
  tasks,
  selectedTaskId,
  onSelectTask,
  open,
  promptDialog,
  onPromptDialogChange,
}: DatasourcesSidebarProps) {
  const [query, setQuery] = useState("");
  // 记录被手动展开的库，默认全部收起；搜索时强制展开以便命中可见
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const navRef = useRef<HTMLElement>(null);
  const currentDb = selectedDb ?? selected?.db ?? null;

  // 当前库（概览页 / 选中表所属库）自动展开并滚动到可见位置
  useEffect(() => {
    if (!currentDb) return;
    setExpanded((prev) =>
      prev.has(currentDb) ? prev : new Set(prev).add(currentDb),
    );
    const raf = requestAnimationFrame(() => {
      navRef.current
        ?.querySelector(`[data-db-name="${currentDb}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(raf);
  }, [currentDb]);
  // 复制后按钮短暂显示「已复制」，再关闭对话框让用户看到反馈
  const [copied, setCopied] = useState(false);
  // 任务右键菜单动作：错误提示 + 删除确认
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteTaskId, setDeleteTaskId] = useState<string | null>(null);

  const runTask = async (id: string) => {
    setActionError(null);
    try {
      await dispatch("task_run", { id });
    } catch (e) {
      setActionError(cleanDispatchError(e));
    }
  };

  const removeTask = async (id: string) => {
    setActionError(null);
    try {
      await dispatch("task_delete", { id });
    } catch (e) {
      setActionError(cleanDispatchError(e));
    }
  };

  const copyAndClose = () => {
    if (!promptDialog) return;
    void navigator.clipboard.writeText(promptDialog.text);
    setCopied(true);
    setTimeout(() => {
      setCopied(false);
      onPromptDialogChange(null);
    }, 900);
  };
  const { state } = useSidebar();
  const kw = query.trim().toLowerCase();

  return (
    // 宽度动画与 sidebar 收展同曲线；宽度只在 [--panel-w] 定义一次，内外共用，
    // 内层固定宽度是为了动画过程中内容不重排
    <aside
      aria-hidden={!open}
      className={`[--panel-w:17.5rem] flex shrink-0 flex-col overflow-hidden bg-card transition-[width,border-width] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
        open ? "w-(--panel-w) border-r border-border" : "w-0 border-r-0"
      }`}
    >
      <div className="flex h-full w-(--panel-w) min-w-(--panel-w) flex-col">
        {/* 二级 sidebar 自己的 header。收起/展开时一级 sidebar 的宽度动画（0.3s
          cubic-bezier，见 main.css）会推动本列左右滑动，padding-left 必须用
          同曲线同步过渡（收起态让位红绿灯 +16px、展开态 pl-4），两个动画叠加
          后标题/按钮的绝对位置全程 ≥ var(--mac-safe)+16px，不会滑进红绿灯区。 */}
        <header
          className={`app-drag flex h-14 shrink-0 items-center gap-2 transition-[padding-left] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
            state === "collapsed" ? "pl-[calc(var(--mac-safe)+16px)]" : "pl-4"
          } pr-3`}
        >
          {/* 一级 sidebar 收起后的展开按钮：常驻挂载、展开态收窄到 0 宽淡出
              （同曲线），避免标题因按钮瞬时消失先左跳、从红绿灯下方滑出 */}
          <span
            className={`shrink-0 overflow-hidden transition-[width,opacity] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
              state === "collapsed" ? "w-8 opacity-100" : "w-0 opacity-0"
            }`}
          >
            <SidebarTrigger
              className="app-no-drag"
              tabIndex={state === "collapsed" ? 0 : -1}
              aria-label="展开侧边栏"
            />
          </span>
          <span className="text-sm font-semibold">数据源</span>
        </header>
        <div className="px-2 pb-1">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <SidebarInput
              placeholder="搜索"
              data-search-input
              className="border-transparent bg-sidebar-accent pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
        {actionError ? (
          <Alert variant="destructive" className="mx-2 shrink-0">
            <AlertTitle>{actionError}</AlertTitle>
          </Alert>
        ) : null}
        <nav
          ref={navRef}
          className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
          onKeyDown={handleListKeyDown}
        >
          <SidebarGroup className="p-0">
            <SidebarGroupLabel>数据库</SidebarGroupLabel>
            <SidebarMenu>
              {dbs?.map((db) => {
                const loaded = tablesByDb[db.name] !== undefined;
                const tables = (tablesByDb[db.name] ?? []).filter(
                  (t) =>
                    !kw ||
                    t.name.toLowerCase().includes(kw) ||
                    (t.title?.toLowerCase().includes(kw) ?? false),
                );
                // 搜索时隐藏没有匹配表的库
                if (kw && tables.length === 0) return null;
                return (
                  <Collapsible
                    key={db.name}
                    className="group/collapsible"
                    open={expanded.has(db.name) || !!kw}
                    onOpenChange={(o) =>
                      setExpanded((prev) => {
                        const next = new Set(prev);
                        if (o) next.add(db.name);
                        else next.delete(db.name);
                        return next;
                      })
                    }
                  >
                    <SidebarMenuItem data-db-name={db.name}>
                      {/* 一级：库（点击展开表列表；展开后首项「概览」打开数据库页面） */}
                      <CollapsibleTrigger
                        render={
                          <SidebarMenuButton className="text-muted-foreground hover:text-foreground" />
                        }
                      >
                        <DatabaseIcon className="shrink-0" />
                        <span className="min-w-0 flex-1 truncate">
                          {db.title ?? db.name}
                        </span>
                        <ChevronRightIcon className="shrink-0 text-muted-foreground/70 transition-transform group-data-[open]/collapsible:rotate-90" />
                      </CollapsibleTrigger>
                      {/* 二级：概览 + 表 */}
                      <CollapsibleContent>
                        <SidebarMenuSub className="mr-0 ml-4 border-sidebar-border/60">
                          <SidebarMenuSubItem>
                            <SidebarMenuSubButton
                              isActive={selectedDb === db.name}
                              className="min-h-7"
                              render={
                                <button
                                  type="button"
                                  className="flex w-full items-center justify-between gap-2 text-left"
                                />
                              }
                              onClick={() => onOpenDbPage(db.name)}
                            >
                              <span>概览</span>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                          {!loaded ? (
                            <li className="py-1 text-xs text-foreground/40">
                              表加载中…
                            </li>
                          ) : tables.length === 0 ? (
                            <li className="py-1 text-xs text-foreground/40">
                              空数据库
                            </li>
                          ) : (
                            tables.map((t) => (
                              <SidebarMenuSubItem key={t.name}>
                                <TableRow
                                  db={db.name}
                                  table={t}
                                  active={
                                    selected?.db === db.name &&
                                    selected.table === t.name
                                  }
                                  onSelect={onSelect}
                                />
                              </SidebarMenuSubItem>
                            ))
                          )}
                          <SidebarMenuSubItem>
                            <SidebarMenuSubButton
                              className="min-h-7 text-muted-foreground"
                              render={
                                <button
                                  type="button"
                                  className="flex w-full items-center gap-1.5 text-left"
                                />
                              }
                              onClick={() =>
                                onPromptDialogChange({
                                  title: `新建数据表（${db.title ?? db.name}）`,
                                  text: newTablePrompt(
                                    db.name,
                                    db.title ?? db.name,
                                  ),
                                })
                              }
                            >
                              <span className="truncate">新建数据表</span>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </SidebarMenuItem>
                  </Collapsible>
                );
              })}

              <NewItemRow
                label="新建数据库"
                onClick={() =>
                  onPromptDialogChange({
                    title: "新建数据库",
                    text: NEW_DB_PROMPT,
                  })
                }
              />
            </SidebarMenu>
          </SidebarGroup>
          {/* 数据任务统一一组（类别只用于徽标与筛选，不在侧栏分分组），点击进任务详情 */}
          {tasks && tasks.length > 0 ? (
            <SidebarGroup className="p-0 pt-2">
              <SidebarGroupLabel>数据任务</SidebarGroupLabel>
              <SidebarMenu>
                {tasks.map((task) => (
                  <SidebarMenuItem key={task.id}>
                    {/* 右键菜单：执行 / 删除（删除走确认对话框） */}
                    <ContextMenu>
                      <ContextMenuTrigger
                        render={
                          <SidebarMenuButton
                            isActive={selectedTaskId === task.id}
                            onClick={() => onSelectTask(task.id)}
                          />
                        }
                      >
                        {(() => {
                          const CatIcon =
                            TASK_CATEGORY_ICON[task.category] ??
                            SquareTerminalIcon;
                          return <CatIcon className="shrink-0" />;
                        })()}
                        <StableBoldText
                          text={task.name}
                          active={selectedTaskId === task.id}
                          className="flex-1"
                        />
                        {task.running ? (
                          <span
                            aria-hidden
                            className="size-1.5 shrink-0 rounded-full bg-primary animate-pulse"
                          />
                        ) : null}
                      </ContextMenuTrigger>
                      <ContextMenuContent className="text-xs">
                        <ContextMenuItem
                          className="text-xs"
                          disabled={task.running}
                          onClick={() => void runTask(task.id)}
                        >
                          <PlayIcon className="size-3.5" />
                          执行
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        <ContextMenuItem
                          className="text-xs"
                          variant="destructive"
                          onClick={() => setDeleteTaskId(task.id)}
                        >
                          <Trash2Icon className="size-3.5" />
                          删除
                        </ContextMenuItem>
                      </ContextMenuContent>
                    </ContextMenu>
                  </SidebarMenuItem>
                ))}
                <NewItemRow
                  label="新建数据任务"
                  onClick={() =>
                    onPromptDialogChange({
                      title: "新建数据任务",
                      text: NEW_TASK_PROMPT,
                    })
                  }
                />
              </SidebarMenu>
            </SidebarGroup>
          ) : (
            <SidebarGroup className="p-0 pt-2">
              <SidebarGroupLabel>数据任务</SidebarGroupLabel>
              <SidebarMenu>
                <NewItemRow
                  label="新建数据任务"
                  onClick={() =>
                    onPromptDialogChange({
                      title: "新建数据任务",
                      text: NEW_TASK_PROMPT,
                    })
                  }
                />
              </SidebarMenu>
            </SidebarGroup>
          )}
        </nav>
      </div>

      {/* 新建入口：展示提示词，复制给 agent 执行（状态在 DatasourcesView） */}
      <AlertDialog
        open={promptDialog !== null}
        onOpenChange={(o) => {
          if (!o) onPromptDialogChange(null);
        }}
      >
        <AlertDialogContent className="max-w-xl!">
          <AlertDialogHeader>
            <AlertDialogTitle>{promptDialog?.title}</AlertDialogTitle>
            <AlertDialogDescription>
              复制提示词发给已连接 HoldWell 的 Agent 完成创建
            </AlertDialogDescription>
          </AlertDialogHeader>
          <pre className="max-h-56 overflow-auto rounded-lg bg-muted/50 px-3 py-2.5 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground/80">
            {promptDialog?.text}
          </pre>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={copyAndClose} disabled={copied}>
              {copied ? (
                <>
                  <CheckIcon />
                  已复制
                </>
              ) : (
                "复制"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 删除数据任务确认 */}
      <AlertDialog
        open={deleteTaskId !== null}
        onOpenChange={(o) => {
          if (!o) setDeleteTaskId(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              删除数据任务「{deleteTaskId}」？
            </AlertDialogTitle>
            <AlertDialogDescription>
              注册记录与运行历史会被移除，脚本文件保留在磁盘。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const id = deleteTaskId;
                setDeleteTaskId(null);
                if (id) void removeTask(id);
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}

export default DatasourcesSidebar;
