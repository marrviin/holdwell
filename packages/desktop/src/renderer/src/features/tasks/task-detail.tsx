import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  FileCodeIcon,
  FolderOpenIcon,
  PlayIcon,
  SquareIcon,
  TerminalIcon,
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
import { useHighlightedCode } from "@holdwell/ui/hooks/use-highlighted-code";
import { Progress } from "@holdwell/ui/components/progress";
import { ScrollArea } from "@holdwell/ui/components/scroll-area";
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
import { logLineBody, logLineClassName } from "./log-line";
import {
  RUN_STATUS_LABEL,
  TASK_CATEGORY_LABEL,
  formatDuration,
  formatTime,
  type TaskInfo,
  type TaskRun,
  type TaskRunStatus,
  type TaskScript,
} from "./types";

/** 状态徽标配色（语义 token）：运行中=主色，成功=success，失败=destructive，其余=中性 */
function statusBadgeProps(status: TaskRunStatus): {
  variant: "secondary" | "destructive";
  className?: string;
} {
  switch (status) {
    case "running":
      return { variant: "secondary", className: "bg-primary/10 text-primary" };
    case "ok":
      return { variant: "secondary", className: "bg-success/10 text-success" };
    case "fail":
      return { variant: "destructive" };
    default:
      return { variant: "secondary" };
  }
}

/**
 * 任务详情：顶部任务信息卡（固定）→ 下方「执行记录 / 任务脚本」页签。
 * 执行记录列表点击某条钻取该次执行详情（状态/进度/日志），可返回；顶栏仅保留运行/停止。
 * 滚动契约：main overflow-hidden，页面自管；可变区单一滚动容器（列表 ScrollArea / 日志与脚本 CodeBlock 自滚）。
 */
function TaskDetail({ task }: { task: TaskInfo }) {
  const [tab, setTab] = useState<"runs" | "script">("runs");
  const [history, setHistory] = useState<TaskRun[]>([]);
  const [script, setScript] = useState<TaskScript | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [selectedRun, setSelectedRun] = useState<TaskRun | null>(null);
  const [runLogs, setRunLogs] = useState<string[]>([]);
  const logBoxRef = useRef<HTMLPreElement>(null);
  const run = task.lastRun;

  // 换任务时回到列表态
  useEffect(() => {
    setSelectedRunId(null);
    setSelectedRun(null);
    setRunLogs([]);
  }, [task.id]);

  // 执行记录列表在运行开始/结束时刷新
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

  // 选中运行的详情：跟随广播（task 快照变化）刷新，运行中可看实时进度
  useEffect(() => {
    if (selectedRunId == null) {
      setSelectedRun(null);
      return;
    }
    dispatch<{ run: TaskRun | null }>("task_status", { runId: selectedRunId })
      .then((r) => setSelectedRun(r.run))
      .catch(() => setSelectedRun(null));
  }, [selectedRunId, task.running, run?.id, run?.progressDone, run?.status]);

  // 选中运行的日志
  useEffect(() => {
    if (selectedRunId == null) {
      setRunLogs([]);
      return;
    }
    dispatch<{ lines: string[] }>("task_logs", { runId: selectedRunId, tail: 200 })
      .then((r) => setRunLogs(r.lines))
      .catch(() => setRunLogs([]));
  }, [selectedRunId, selectedRun?.id, selectedRun?.progressDone, selectedRun?.status]);

  // 日志自动滚到底部（CodeBlockContent 的 pre 自身即滚动元素）
  useEffect(() => {
    const el = logBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [runLogs, tab, selectedRunId]);

  const act = async (command: "task_run" | "task_stop") => {
    setError(null);
    try {
      await dispatch(command, { id: task.id });
    } catch (e) {
      setError(cleanDispatchError(e));
    }
  };

  const logText = runLogs.join("\n");
  const scriptLines = useHighlightedCode(
    script?.content ?? "",
    script?.language ?? "text",
  );
  const selPercent =
    selectedRun && selectedRun.progressTotal > 0
      ? Math.round((selectedRun.progressDone / selectedRun.progressTotal) * 100)
      : 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ContentHeader
        title={
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate">{task.name}</span>
            <span className="truncate font-mono text-xs font-normal text-muted-foreground">
              {task.id}
            </span>
          </span>
        }
      >
        {task.running ? (
          <Button size="sm" variant="outline" onClick={() => void act("task_stop")}>
            <SquareIcon />
            停止
          </Button>
        ) : (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="运行任务"
            title="运行"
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

        {/* 顶部任务信息卡：名称 / 类别 / 描述 / 命令，固定高度 */}
        <Card className="shrink-0 gap-1 py-3">
          <CardContent className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium">{task.name}</span>
              <Badge variant="secondary" className="shrink-0">
                {TASK_CATEGORY_LABEL[task.category] ?? task.category}
              </Badge>
            </div>
            <p className="line-clamp-2 text-xs text-muted-foreground">
              {task.description}
            </p>
          </CardContent>
        </Card>

        {/* 页签：执行记录 / 任务脚本 */}
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as "runs" | "script")}
          className="flex min-h-0 flex-1 flex-col gap-3"
        >
          <TabsList className="shrink-0 self-start">
            <TabsTrigger value="runs">执行记录</TabsTrigger>
            <TabsTrigger value="script">任务脚本</TabsTrigger>
          </TabsList>

          {tab === "runs" ? (
            selectedRunId != null ? (
              selectedRun ? (
                /* 执行详情：返回 + 状态/进度/错误 + 日志 Code Block */
                <div className="flex min-h-0 flex-1 flex-col gap-3">
                  <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="-ms-2"
                      onClick={() => setSelectedRunId(null)}
                    >
                      <ArrowLeftIcon />
                      执行记录
                    </Button>
                    <span className="font-mono text-xs text-muted-foreground">
                      #{selectedRun.id}
                    </span>
                    <Badge {...statusBadgeProps(selectedRun.status)}>
                      {RUN_STATUS_LABEL[selectedRun.status]}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      开始 {formatTime(selectedRun.startedAt)}
                      {selectedRun.finishedAt
                        ? ` · 结束 ${formatTime(selectedRun.finishedAt)}`
                        : ""}
                      {" · "}耗时{" "}
                      {formatDuration(selectedRun.startedAt, selectedRun.finishedAt)}
                    </span>
                    {selectedRun.exitCode != null ? (
                      <span className="text-xs text-muted-foreground">
                        退出码 {selectedRun.exitCode}
                      </span>
                    ) : null}
                  </div>
                  {selectedRun.progressTotal > 0 ? (
                    <div className="flex shrink-0 items-center gap-3">
                      <Progress value={selPercent} className="min-w-0 flex-1" />
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {selectedRun.progressDone}/{selectedRun.progressTotal}
                      </span>
                    </div>
                  ) : null}
                  {selectedRun.progressNote ? (
                    <p className="shrink-0 text-xs text-muted-foreground">
                      {selectedRun.progressNote}
                    </p>
                  ) : null}
                  {selectedRun.err ? (
                    <Alert variant="destructive" className="shrink-0">
                      <AlertTitle className="whitespace-pre-wrap text-xs font-normal">
                        {selectedRun.err}
                      </AlertTitle>
                    </Alert>
                  ) : null}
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
                        ? runLogs.map((line, i) => (
                            <CodeBlockLine
                              key={i}
                              className={logLineClassName(line)}
                            >
                              {logLineBody(line)}
                            </CodeBlockLine>
                          ))
                        : "暂无日志"}
                    </CodeBlockContent>
                  </CodeBlock>
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-foreground/50">
                  加载执行详情…
                </div>
              )
            ) : (
              /* 执行记录列表：点击行钻取执行详情 */
              <Card className="flex min-h-0 flex-1 flex-col gap-2 py-3">
                <CardContent className="min-h-0 flex-1">
                  <ScrollArea className="h-full">
                    {history.length > 0 ? (
                      <Table>
                        <TableHeader className="sticky top-0 z-10 bg-card">
                          <TableRow>
                            <TableHead>运行</TableHead>
                            <TableHead>状态</TableHead>
                            <TableHead>开始</TableHead>
                            <TableHead>耗时</TableHead>
                            <TableHead>进度</TableHead>
                            <TableHead>错误</TableHead>
                            <TableHead className="w-8" />
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {history.map((h) => (
                            <TableRow
                              key={h.id}
                              className="cursor-pointer"
                              onClick={() => setSelectedRunId(h.id)}
                            >
                              <TableCell className="font-mono text-xs">
                                #{h.id}
                              </TableCell>
                              <TableCell>
                                <Badge {...statusBadgeProps(h.status)}>
                                  {RUN_STATUS_LABEL[h.status]}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground">
                                {formatTime(h.startedAt)}
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground">
                                {formatDuration(h.startedAt, h.finishedAt)}
                              </TableCell>
                              <TableCell className="text-xs tabular-nums text-muted-foreground">
                                {h.status === "running" && h.progressTotal > 0 ? (
                                  <span className="flex items-center gap-2">
                                    <Progress
                                      value={Math.round(
                                        (h.progressDone / h.progressTotal) * 100,
                                      )}
                                      className="w-16"
                                    />
                                    {h.progressDone}/{h.progressTotal}
                                  </span>
                                ) : h.progressTotal > 0 ? (
                                  `${h.progressDone}/${h.progressTotal}`
                                ) : (
                                  "—"
                                )}
                              </TableCell>
                              <TableCell
                                className="max-w-48 truncate text-xs text-muted-foreground"
                                title={h.err ?? undefined}
                              >
                                {h.err ?? "—"}
                              </TableCell>
                              <TableCell className="text-muted-foreground/50">
                                <ChevronRightIcon className="size-4" />
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    ) : (
                      <p className="p-2 text-sm text-foreground/50">
                        暂无记录，点击右上角「运行」开始
                      </p>
                    )}
                  </ScrollArea>
                </CardContent>
              </Card>
            )
          ) : (
            /* 任务脚本：Code Block */
            <CodeBlock className="min-h-0 flex-1">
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
    </div>
  );
}

export default TaskDetail;