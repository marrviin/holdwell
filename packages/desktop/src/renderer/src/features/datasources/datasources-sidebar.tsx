import { useState } from "react";
import {
  CheckIcon,
  ChevronRightIcon,
  DatabaseIcon,
  PlusIcon,
  SearchIcon,
  SquareTerminalIcon,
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
import { TASK_CATEGORY_LABEL, type TaskInfo } from "../tasks/types";

/** 新建入口的提示词模板：复制给已连接 HoldWell 的 agent 执行，<> 为占位符 */
const NEW_DB_PROMPT = `请用 HoldWell 完成一次建库操作：
1. db_create_database 新建数据库，库名 <name>（仅限字母、数字、-、_）
2. meta_set_database 设置库的中文名 <title> 与描述 <description>
3. db_list_databases 确认建库成功`;

const NEW_TASK_PROMPT = `请在 HoldWell 注册一个数据任务并验证：
1. 编写脚本保存到 ~/.holdwell/tasks/scripts/<id>.sh，
   进度按行输出 [progress] done=<n> total=<total> note=<说明>
2. 向 ~/.holdwell/tasks/tasks.db 的 task 表写入注册记录：
   id=<kebab-case>、name=<中文名>、category="data"、
   command="/bin/bash"、args=["scripts/<id>.sh"]，timeout_secs 按需
3. task_run 试运行，task_status 确认 ok，task_logs 检查输出`;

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
        <PlusIcon className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium">
          {label}
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** 任务状态点：运行中呼吸闪烁，成功/失败用对应语义色 */
function taskDotClass(task: TaskInfo): string {
  if (task.running) return "bg-primary animate-pulse";
  switch (task.lastRun?.status) {
    case "ok":
      return "bg-success";
    case "fail":
      return "bg-destructive";
    default:
      return "bg-muted-foreground/40";
  }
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
      className={table.title ? "h-auto min-h-7 py-1" : undefined}
      render={
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 text-left"
        />
      }
      onClick={() => onSelect({ db, table: table.name })}
    >
      <span className="flex min-w-0 flex-1 flex-col">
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
  /** 数据任务分组：任务列表 + 选中态（与表选择互斥） */
  tasks: TaskInfo[] | null;
  selectedTaskId: string | null;
  onSelectTask: (id: string) => void;
  /** 面板开合（内容区 header 的常驻按钮控制），关闭时宽度动画归零 */
  open: boolean;
}

/** 二级 sidebar：标题「数据源」+ 搜索 + 按数据库分组的表列表（WorkBuddy 资料库式） */
function DatasourcesSidebar({
  dbs,
  tablesByDb,
  selected,
  onSelect,
  tasks,
  selectedTaskId,
  onSelectTask,
  open,
}: DatasourcesSidebarProps) {
  const [query, setQuery] = useState("");
  // 记录被手动展开的库，默认全部收起；搜索时强制展开以便命中可见
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  /** 新建入口对话框：展示提示词供复制（null = 关闭） */
  const [promptDialog, setPromptDialog] = useState<{
    title: string;
    text: string;
  } | null>(null);
  // 复制后按钮短暂显示「已复制」，再关闭对话框让用户看到反馈
  const [copied, setCopied] = useState(false);
  const copyAndClose = () => {
    if (!promptDialog) return;
    void navigator.clipboard.writeText(promptDialog.text);
    setCopied(true);
    setTimeout(() => {
      setCopied(false);
      setPromptDialog(null);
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
          {/* 一级 sidebar 收起后，展开按钮放在二级 sidebar 标题左侧 */}
          {state === "collapsed" ? (
            <SidebarTrigger className="app-no-drag" aria-label="展开侧边栏" />
          ) : null}
          <span className="text-sm font-semibold">数据源</span>
        </header>
        <div className="px-2 pb-1">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <SidebarInput
              placeholder="搜索"
              className="border-transparent bg-sidebar-accent pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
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
                    <SidebarMenuItem>
                      {/* 一级：库 */}
                      <CollapsibleTrigger
                        render={
                          <SidebarMenuButton className="text-muted-foreground hover:text-foreground" />
                        }
                      >
                        <DatabaseIcon className="size-3.5 shrink-0" />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">
                          {db.title ?? db.name}
                        </span>
                        <ChevronRightIcon className="shrink-0 text-muted-foreground/70 transition-transform group-data-[open]/collapsible:rotate-90" />
                      </CollapsibleTrigger>
                      {/* 二级：表 */}
                      <CollapsibleContent>
                        <SidebarMenuSub className="mr-0 ml-4 border-sidebar-border/60">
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
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </SidebarMenuItem>
                  </Collapsible>
                );
              })}
              {dbs && dbs.length === 0 ? (
                <li className="px-2 py-4 text-sm text-foreground/50">
                  还没有数据库，点击下方「新建数据库」或右侧「总览」创建
                </li>
              ) : null}
              <NewItemRow
                label="新建数据库"
                onClick={() =>
                  setPromptDialog({ title: "新建数据库", text: NEW_DB_PROMPT })
                }
              />
            </SidebarMenu>
          </SidebarGroup>
          {/* 任务按类别分组（data=数据任务，后续形态加类别即可），点击进任务详情 */}
          {tasks && tasks.length > 0 ? (
            [...new Set(tasks.map((t) => t.category))].map((cat) => (
              <SidebarGroup key={cat} className="p-0 pt-2">
                <SidebarGroupLabel>
                  {TASK_CATEGORY_LABEL[cat] ?? cat}
                </SidebarGroupLabel>
                <SidebarMenu>
                  {tasks
                    .filter((t) => t.category === cat)
                    .map((task) => (
                      <SidebarMenuItem key={task.id}>
                        <SidebarMenuButton
                          isActive={selectedTaskId === task.id}
                          onClick={() => onSelectTask(task.id)}
                        >
                          <SquareTerminalIcon className="size-3.5 shrink-0" />
                          <span className="min-w-0 flex-1 truncate text-xs font-medium">
                            {task.name}
                          </span>
                          <span
                            aria-hidden
                            className={`size-1.5 shrink-0 rounded-full ${taskDotClass(task)}`}
                          />
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  <NewItemRow
                    label="新建数据任务"
                    onClick={() =>
                      setPromptDialog({
                        title: "新建数据任务",
                        text: NEW_TASK_PROMPT,
                      })
                    }
                  />
                </SidebarMenu>
              </SidebarGroup>
            ))
          ) : (
            <SidebarGroup className="p-0 pt-2">
              <SidebarGroupLabel>数据任务</SidebarGroupLabel>
              <SidebarMenu>
                <li className="px-2 py-1 text-xs text-foreground/40">
                  还没有任务
                </li>
                <NewItemRow
                  label="新建数据任务"
                  onClick={() =>
                    setPromptDialog({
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

      {/* 新建入口：展示提示词，复制给 agent 执行 */}
      <AlertDialog
        open={promptDialog !== null}
        onOpenChange={(o) => {
          if (!o) setPromptDialog(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{promptDialog?.title}</AlertDialogTitle>
            <AlertDialogDescription>
              复制提示词发给已连接 HoldWell 的 agent，即可完成创建。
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
    </aside>
  );
}

export default DatasourcesSidebar;
