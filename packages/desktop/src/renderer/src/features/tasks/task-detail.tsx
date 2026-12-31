import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlarmClockIcon,
  CalendarClockIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleStopIcon,
  CircleXIcon,
  CopyIcon,
  FileCodeIcon,
  FolderOpenIcon,
  HistoryIcon,
  LoaderCircleIcon,
  PlayIcon,
  SquareIcon,
  SquareTerminalIcon,
  TerminalIcon,
  type LucideIcon,
} from "lucide-react";

import { Alert, AlertTitle } from "@holdwell/ui/components/alert";
import { Badge } from "@holdwell/ui/components/badge";
import { Button } from "@holdwell/ui/components/button";
import { Card, CardContent } from "@holdwell/ui/components/card";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockFooter,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@holdwell/ui/components/code-block";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@holdwell/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@holdwell/ui/components/dropdown-menu";
import { useHighlightedCode } from "@holdwell/ui/hooks/use-highlighted-code";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@holdwell/ui/components/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@holdwell/ui/components/table";
import { Tabs, TabsList, TabsTrigger } from "@holdwell/ui/components/tabs";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import ContentHeader from "../datasources/content-header";
import { splitLogTimestamp, logLineBody, logLineClassName } from "./log-line";
import { RunGauge, deriveLogActivity } from "./run-viz";
import TaskHeatmap from "./task-heatmap";
import { TaskScheduleDialog } from "./task-schedule";
import {
  RUN_STATUS_LABEL,
  TASK_CATEGORIES,
  TASK_CATEGORY_BADGE,
  TASK_CATEGORY_ICON,
  TASK_CATEGORY_LABEL,
  scheduleSummary,
  formatDuration,
  formatDateTime,
  formatTime,
  type TaskInfo,
  type TaskRun,
  type TaskRunStatus,
  type TaskScript,
} from "./types";

/** 执行状态图标（形状+语义色双通道，扫视即辨）：成功=绿勾、失败=红叉、运行中=主色旋转，
 *  已停止/已中断中性灰（停止=方框、中断=警示）；文字语义走 title/aria-label，行内不重复显示文字 */
const RUN_STATUS_ICON: Record<
  TaskRunStatus,
  { icon: LucideIcon; className: string; spin?: boolean }
> = {
  running: { icon: LoaderCircleIcon, className: "text-primary", spin: true },
  ok: { icon: CircleCheckIcon, className: "text-success" },
  fail: { icon: CircleXIcon, className: "text-destructive" },
  cancelled: { icon: CircleStopIcon, className: "text-muted-foreground" },
  interrupted: { icon: CircleAlertIcon, className: "text-muted-foreground" },
};

function RunStatusIcon({ status }: { status: TaskRunStatus }) {
  const { icon: Icon, className, spin } = RUN_STATUS_ICON[status];
  const label = RUN_STATUS_LABEL[status];
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex">
      <Icon className={`size-4 ${className}${spin ? " animate-spin" : ""}`} />
    </span>
  );
}

/**
 * 任务详情：顶部任务信息卡（固定）→ 下方「执行记录 / 任务脚本」页签。
 * 执行记录列表点击某条打开对话框展示该次执行详情（状态/进度/日志）；顶栏仅保留执行/停止。
 * 滚动契约：main overflow-hidden，页面自管；可变区单一滚动容器（列表 ScrollArea / 日志与脚本 CodeBlock 自滚）。
 */
function TaskDetail({ task }: { task: TaskInfo }) {
  const [tab, setTab] = useState<"runs" | "script">("runs");
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [history, setHistory] = useState<TaskRun[]>([]);
  const [script, setScript] = useState<TaskScript | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [selectedRun, setSelectedRun] = useState<TaskRun | null>(null);
  const [runLogs, setRunLogs] = useState<string[]>([]);
  const logBoxRef = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  // 执行记录表键盘导航（macOS 惯例：↑/↓ 移动、Enter 打开）的当前行
  const [activeRunIdx, setActiveRunIdx] = useState(0);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const run = task.lastRun;
  const CategoryIcon =
    TASK_CATEGORY_ICON[task.category] ?? SquareTerminalIcon;

  // 换任务时回到列表态（定时配置对话框一并关闭）
  useEffect(() => {
    setSelectedRunId(null);
    setSelectedRun(null);
    setRunLogs([]);
    setScheduleOpen(false);
  }, [task.id]);

  // 执行记录列表在执行开始/结束时刷新
  useEffect(() => {
    dispatch<TaskRun[]>("task_history", { id: task.id, limit: 20 })
      .then(setHistory)
      .catch(() => setHistory([]));
  }, [task.id, run?.id, run?.status]);

  // 脚本按需读取（切到脚本页签或换任务时）
  useEffect(() => {
    if (tab !== "script") return;
    dispatch<TaskScript>("task_script", { id: task.id })
      .then(setScript)
      .catch(() => setScript(null));
  }, [tab, task.id]);

  // 选中执行的详情：跟随广播（task 快照变化）刷新，执行中可看实时进度
  useEffect(() => {
    if (selectedRunId == null) {
      setSelectedRun(null);
      return;
    }
    dispatch<{ run: TaskRun | null }>("task_status", { runId: selectedRunId })
      .then((r) => setSelectedRun(r.run))
      .catch(() => setSelectedRun(null));
  }, [selectedRunId, task.running, run?.id, run?.progressDone, run?.status]);

  // 选中执行的日志
  useEffect(() => {
    if (selectedRunId == null) {
      setRunLogs([]);
      return;
    }
    dispatch<{ lines: string[] }>("task_logs", {
      runId: selectedRunId,
      tail: 200,
    })
      .then((r) => setRunLogs(r.lines))
      .catch(() => setRunLogs([]));
  }, [
    selectedRunId,
    selectedRun?.id,
    selectedRun?.progressDone,
    selectedRun?.status,
  ]);

  // 日志自动滚到底部（CodeBlockContent 的 pre 自身即滚动元素）
  useEffect(() => {
    const el = logBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [runLogs, tab, selectedRunId]);

  const act = async (command: "task_run" | "task_stop") => {
    setError(null);
    try {
      if (command === "task_run") {
        // 执行即钻取：直接打开该次执行的详情对话框，实时跟随进度与日志
        const r = await dispatch<{ runId: number }>("task_run", {
          id: task.id,
        });
        setSelectedRunId(r.runId);
        return;
      }
      await dispatch("task_stop", { id: task.id });
    } catch (e) {
      setError(cleanDispatchError(e));
    }
  };

  const setCategory = async (category: string) => {
    setError(null);
    try {
      await dispatch("task_set_category", { id: task.id, category });
    } catch (e) {
      setError(cleanDispatchError(e));
    }
  };

  const logText = runLogs.join("\n");
  // 执行记录表「进度」列按需展示：全部记录都没有进度上报时整列隐藏，避免满屏占位符
  const hasProgress = history.some(
    (h) => h.progressTotal > 0 || h.status === "running",
  );
  const scriptLines = useHighlightedCode(
    script?.content ?? "",
    script?.language ?? "text",
  );
  const selRunning = selectedRun?.status === "running";
  // 活动卡：从日志时间戳重建（锚定 run 起点：左上角=第 1 秒，满 60 秒后左移）；执行中每秒随日志轮询重算
  const activity = useMemo(
    () =>
      selectedRun
        ? deriveLogActivity(
            runLogs,
            Date.parse(selectedRun.startedAt),
            selectedRun.finishedAt
              ? Date.parse(selectedRun.finishedAt)
              : Date.now(),
          )
        : { bars: [], silenceSecs: null, hasTimestamps: false },
    [runLogs, selectedRun],
  );
  // 执行中日志实时滚动：无进度广播的任务日志也要跟随刷新，1s 轮询
  useEffect(() => {
    if (!selRunning || selectedRunId == null) return;
    const timer = setInterval(() => {
      dispatch<{ lines: string[] }>("task_logs", {
        runId: selectedRunId,
        tail: 200,
      })
        .then((r) => setRunLogs(r.lines))
        .catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [selRunning, selectedRunId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ContentHeader
        title={
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{task.name}</span>
            {/* 类别徽标：可点击，下拉切换类别（task_set_category，广播实时刷新侧栏分组） */}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Badge
                    variant="secondary"
                    className={`app-no-drag shrink-0 cursor-pointer ${
                      TASK_CATEGORY_BADGE[task.category] ??
                      "bg-muted text-muted-foreground"
                    }`}
                  />
                }
                nativeButton={false}
                aria-label="切换任务类别"
              >
                {TASK_CATEGORY_LABEL[task.category] ?? task.category}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {TASK_CATEGORIES.map((c) => (
                  <DropdownMenuItem
                    key={c.value}
                    className="text-xs"
                    onClick={() => void setCategory(c.value)}
                  >
                    <span
                      aria-hidden
                      className={`size-2 shrink-0 rounded-full ${c.dotClass}`}
                    />
                    {c.label}
                    {task.category === c.value ? (
                      <CheckIcon className="ml-auto text-muted-foreground" />
                    ) : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        }
      >
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="定时任务配置"
          title={
            task.schedule
              ? `定时执行：${scheduleSummary(task.schedule)}`
              : "定时任务配置"
          }
          onClick={() => setScheduleOpen(true)}
        >
          <CalendarClockIcon
            className={task.scheduleEnabled ? "text-primary" : undefined}
          />
        </Button>
        {task.running ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void act("task_stop")}
          >
            <SquareIcon />
            停止
          </Button>
        ) : (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="执行任务"
            title="执行"
            onClick={() => void act("task_run")}
          >
            <PlayIcon />
          </Button>
        )}
      </ContentHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        {error ? (
          <Alert variant="destructive" className="shrink-0">
            <AlertTitle>{error}</AlertTitle>
          </Alert>
        ) : null}

        {/* 顶部任务信息卡：标题/描述自适应 */}
        <Card className="shrink-0 gap-1 py-3">
          <CardContent className="flex items-center gap-4">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent">
              <CategoryIcon className="size-5 text-foreground" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="truncate text-sm font-medium">
                  {task.name}
                </span>
                <span className="truncate font-mono text-xs font-normal text-muted-foreground">
                  {task.id}
                </span>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {task.description}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* 每日执行热力图：近 91 天强度 + 成败（无执行记录不占位） */}
        <TaskHeatmap task={task} />

        {/* 页签：执行记录 / 任务脚本；右侧展示定时执行状态文本 */}
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as "runs" | "script")}
          className="flex min-h-0 flex-1 flex-col gap-3"
        >
          <div className="flex shrink-0 items-center">
            <TabsList>
              <TabsTrigger value="runs">执行记录</TabsTrigger>
              <TabsTrigger value="script">任务脚本</TabsTrigger>
            </TabsList>
            {/* 定时执行状态：仅启用时展示，停用不占位；点击同顶栏定时按钮，打开定时配置对话框 */}
            {task.schedule && task.scheduleEnabled ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setScheduleOpen(true)}
                className="ml-auto mr-2 h-7 cursor-pointer gap-1.5 px-2 text-xs font-normal text-muted-foreground"
              >
                <AlarmClockIcon aria-hidden className="size-3.5" />
                {scheduleSummary(task.schedule)} ·{" "}
                {task.nextRunAt
                  ? `下次执行 ${formatDateTime(task.nextRunAt).slice(5).replace("-", "/")}`
                  : "等待调度"}
              </Button>
            ) : null}
          </div>

          {tab === "runs" ? (
            history.length > 0 ? (
              /* 执行记录列表：点击行打开详情对话框 */
              <Card className="flex min-h-0 flex-1 flex-col gap-2 py-3">
                <CardContent className="min-h-0 flex-1">
                  {/* 普通滚动容器（非 ScrollArea）：Radix 视口的 display:table 内容包裹层会阻断 sticky 表头 */}
                  <div className="h-full overflow-auto">
                    {/* density="compact"：数据密集表用 32px 行高（macOS 惯例） */}
                    <Table
                      containerClassName="overflow-x-visible"
                      density="compact"
                    >
                      <TableHeader className="sticky top-0 z-10 bg-card">
                        <TableRow>
                          <TableHead className="text-[13px] text-muted-foreground">
                            状态
                          </TableHead>
                          <TableHead className="text-[13px] text-muted-foreground">
                            开始时间
                          </TableHead>
                          <TableHead className="text-[13px] text-muted-foreground">
                            耗时
                          </TableHead>
                          {hasProgress ? (
                            <TableHead className="text-[13px] text-muted-foreground">
                              进度
                            </TableHead>
                          ) : null}
                          <TableHead className="text-[13px] text-muted-foreground">
                            触发
                          </TableHead>
                          <TableHead className="text-[13px] text-muted-foreground">
                            序号
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {history.map((h, i) => (
                          <TableRow
                            key={h.id}
                            ref={(el) => {
                              rowRefs.current[i] = el;
                            }}
                            tabIndex={i === activeRunIdx ? 0 : -1}
                            className="cursor-pointer outline-none focus-visible:bg-muted/60"
                            onFocus={() => setActiveRunIdx(i)}
                            onClick={() => setSelectedRunId(h.id)}
                            onKeyDown={(e) => {
                              if (
                                e.key === "ArrowDown" ||
                                e.key === "ArrowUp" ||
                                e.key === "Home" ||
                                e.key === "End"
                              ) {
                                e.preventDefault();
                                const next =
                                  e.key === "ArrowDown"
                                    ? Math.min(history.length - 1, i + 1)
                                    : e.key === "ArrowUp"
                                      ? Math.max(0, i - 1)
                                      : e.key === "Home"
                                        ? 0
                                        : history.length - 1;
                                setActiveRunIdx(next);
                                rowRefs.current[next]?.focus();
                              } else if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedRunId(h.id);
                              }
                            }}
                          >
                            <TableCell>
                              <RunStatusIcon status={h.status} />
                            </TableCell>
                            <TableCell className="text-sm text-foreground/85 tabular-nums">
                              {formatDateTime(h.startedAt)}
                            </TableCell>
                            <TableCell
                              className="text-sm text-foreground/85 tabular-nums"
                              title={
                                h.finishedAt
                                  ? `结束于 ${formatDateTime(h.finishedAt)}`
                                  : undefined
                              }
                            >
                              {formatDuration(h.startedAt, h.finishedAt)}
                            </TableCell>
                            {hasProgress ? (
                              <TableCell className="text-sm text-foreground/85 tabular-nums">
                                {h.progressTotal > 0 ? (
                                  <span className="flex items-center gap-2">
                                    <RunGauge
                                      done={h.progressDone}
                                      total={h.progressTotal}
                                      running={h.status === "running"}
                                      className="w-16 shrink-0"
                                    />
                                    <span className="text-xs text-muted-foreground tabular-nums">
                                      {h.progressDone}/{h.progressTotal}
                                    </span>
                                  </span>
                                ) : h.status === "running" ? (
                                  <RunGauge
                                    done={0}
                                    total={0}
                                    running
                                    className="w-16 shrink-0"
                                  />
                                ) : (
                                  <span className="text-muted-foreground">
                                    —
                                  </span>
                                )}
                              </TableCell>
                            ) : null}
                            <TableCell>
                              <Badge
                                variant="secondary"
                                className={
                                  h.trigger === "schedule"
                                    ? "bg-primary/10 text-primary"
                                    : "bg-muted text-muted-foreground"
                                }
                              >
                                {h.trigger === "schedule" ? "定时" : "手动"}
                              </Badge>
                            </TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">
                              #{h.id}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            ) : (
              /* 空状态：Empty + 执行入口 */
              <Empty className="min-h-0 flex-1">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HistoryIcon />
                  </EmptyMedia>
                  <EmptyTitle>还没有执行记录</EmptyTitle>
                  <EmptyDescription>任务的执行记录会展示在这</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    size="sm"
                    disabled={task.running}
                    onClick={() => void act("task_run")}
                  >
                    <PlayIcon />
                    立即执行
                  </Button>
                </EmptyContent>
              </Empty>
            )
          ) : (
            /* 任务脚本：Code Block（描边对齐 Card 的 ring-1，避免页签切换 1px 错位） */
            <CodeBlock className="min-h-0 flex-1 rounded-xl border-0 ring-1 ring-foreground/10">
              <CodeBlockHeader>
                <CodeBlockTitle>
                  <FileCodeIcon />
                  {script?.path ? script.path.split("/").pop() : "任务脚本"}
                </CodeBlockTitle>
                {script?.path ? (
                  <span className="text-xs text-muted-foreground">
                    {script.language}
                  </span>
                ) : null}
                <CodeBlockActions>
                  {script?.path ? (
                    <>
                      <CodeBlockCopyButton value={script.content} />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="在 Finder 中打开脚本目录"
                        title="在 Finder 中打开脚本目录"
                        onClick={() => {
                          dispatch("task_reveal_script", { id: task.id }).catch(
                            (e) => setError(cleanDispatchError(e)),
                          );
                        }}
                      >
                        <FolderOpenIcon />
                      </Button>
                    </>
                  ) : null}
                </CodeBlockActions>
              </CodeBlockHeader>
              <CodeBlockContent
                lineNumbers
                wrap
                className="min-h-0 flex-1 bg-muted/30 text-xs leading-5 text-foreground/80"
              >
                {script?.path
                  ? scriptLines.map((line, i) => (
                      <CodeBlockLine key={i}>{line}</CodeBlockLine>
                    ))
                  : "该任务没有独立脚本文件（命令内联执行）"}
              </CodeBlockContent>
              {script?.truncated ? (
                <CodeBlockFooter>脚本过长，仅展示前 20 万字符</CodeBlockFooter>
              ) : null}
            </CodeBlock>
          )}
        </Tabs>
      </div>

      {/* 定时任务配置对话框：header 图标按钮进入 */}
      <TaskScheduleDialog
        task={task}
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
      />

      {/* 执行详情对话框：状态/进度/错误 + 日志，跟随广播实时刷新 */}
      <Dialog
        open={selectedRunId != null}
        onOpenChange={(o) => {
          if (!o) setSelectedRunId(null);
        }}
      >
        <DialogContent className="flex h-[70vh] flex-col sm:max-w-2xl">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium">
              <span>{task.name}</span>
              <span className="font-mono text-xs text-muted-foreground">
                #{selectedRun?.id ?? selectedRunId}
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="复制执行定位信息"
                title="复制执行定位信息（agent 可用 task_status/task_logs 按 runId 快速定位）"
                onClick={() => {
                  if (selectedRunId == null) return;
                  void navigator.clipboard.writeText(
                    `taskId=${task.id} runId=${selectedRunId}`,
                  );
                  setCopied(true);
                  setTimeout(() => setCopied(false), 900);
                }}
              >
                {copied ? <CheckIcon className="text-success" /> : <CopyIcon />}
              </Button>
            </DialogTitle>
          </DialogHeader>
          {selectedRun ? (
            <>
              {/* 活动卡（唯一的顶部可视化）：60 秒 waffle（3 行 20 列）——每格一秒，按阅读序
                  左→右、上→下填充，该秒新日志行越多颜色越深，满 60 秒后整体向左逐列滑动；
                  数据从日志时间戳重建（runner 每行写入 ISO 时间戳），历史 run 与快任务均可回放；
                  卡片背景/边框随最终状态着色，中间图表区域容器固定白色 */}
              <div
                className={`flex shrink-0 flex-col gap-2 rounded-xl border px-3.5 py-2.5 ${
                  selectedRun.status === "ok"
                    ? "border-success/60 bg-success/10"
                    : selectedRun.status === "fail"
                      ? "border-destructive/60 bg-destructive/10"
                      : "border-border bg-muted/40"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium pl-1">
                    活动
                    {selectedRun.status === "running" &&
                    activity.silenceSecs != null
                      ? ` · 距上次输出 ${activity.silenceSecs}s`
                      : ""}
                  </span>
                  <span className="tabular-nums text-muted-foreground pr-2 text-xs">
                    开始 {formatTime(selectedRun.startedAt)}
                    {selectedRun.finishedAt
                      ? ` · 结束 ${formatTime(selectedRun.finishedAt)}`
                      : ""}{" "}
                    · 耗时{" "}
                    {formatDuration(
                      selectedRun.startedAt,
                      selectedRun.finishedAt,
                    )}
                  </span>
                </div>
                <div className="rounded-lg bg-card px-2.5 py-2.5">
                  <div className="grid grid-cols-[repeat(20,minmax(0,1fr))] gap-[3px]">
                    {Array.from({ length: 60 }, (_, i) => {
                      const count = activity.bars[i] ?? 0;
                      const cls =
                        count === 0
                          ? "bg-muted"
                          : count === 1
                            ? "bg-chart-1/35"
                            : count === 2
                              ? "bg-chart-1/60"
                              : count <= 4
                                ? "bg-chart-1/80"
                                : "bg-chart-1";
                      return (
                        <span
                          key={i}
                          className={`aspect-square min-w-0 rounded-[3px] ${cls}`}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
              {/* 执行中：日志容器呼吸描边（run-breathe），最新行淡入（log-line-in，key 含内容使新行重挂载触发） */}
              <div
                className={`flex min-h-0 flex-1 flex-col rounded-xl ${
                  selectedRun.status === "running" ? "run-breathe" : ""
                }`}
              >
                <CodeBlock className="min-h-0 flex-1">
                  <CodeBlockHeader>
                    <CodeBlockTitle>
                      <TerminalIcon />
                      执行日志
                    </CodeBlockTitle>
                    <CodeBlockActions>
                      <CodeBlockCopyButton value={logText} />
                    </CodeBlockActions>
                  </CodeBlockHeader>
                  <CodeBlockContent
                    ref={logBoxRef}
                    lineNumbers
                    wrap
                    className="min-h-0 flex-1 bg-muted/30 text-xs leading-5 text-foreground/80"
                  >
                    {runLogs.length > 0
                      ? runLogs.map((raw, i) => {
                          const isLast = i === runLogs.length - 1;
                          const { ts, body } = splitLogTimestamp(raw);
                          return (
                            <CodeBlockLine
                              key={isLast ? `last:${raw}` : i}
                              className={`${logLineClassName(body)}${
                                isLast && selectedRun.status === "running"
                                  ? " log-line-in"
                                  : ""
                              }`}
                            >
                              {ts ? (
                                <>
                                  <span className="text-muted-foreground/50">
                                    {ts.slice(11, 23)}{" "}
                                  </span>
                                  {logLineBody(body)}
                                </>
                              ) : (
                                logLineBody(raw)
                              )}
                            </CodeBlockLine>
                          );
                        })
                      : "还没有日志"}
                  </CodeBlockContent>
                </CodeBlock>
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-foreground/50">
              加载执行详情…
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default TaskDetail;
