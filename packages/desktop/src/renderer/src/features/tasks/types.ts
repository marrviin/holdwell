/** 与主进程 tasks.ts 的返回结构对应（renderer 不直接 import main 代码） */

export type TaskRunStatus =
  | "running"
  | "ok"
  | "fail"
  | "cancelled"
  | "interrupted";

export interface TaskRun {
  id: number;
  taskId: string;
  status: TaskRunStatus;
  startedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
  pid: number | null;
  logPath: string | null;
  progressDone: number;
  progressTotal: number;
  progressNote: string | null;
  err: string | null;
}

export interface TaskInfo {
  id: string;
  name: string;
  description: string;
  category: string;
  command: string;
  args: string[];
  cwd: string | null;
  timeoutSecs: number;
  enabled: boolean;
  running: boolean;
  lastRun: TaskRun | null;
}

/** 任务脚本查看返回（task_script）；path 为 null 表示命令内联、无独立脚本文件 */
export interface TaskScript {
  path: string | null;
  language: string;
  content: string;
  truncated: boolean;
}

/** 类别 → 侧栏分组标题；新形态任务（策略/筛选等）加类别即可，引擎与命令不变 */
export const TASK_CATEGORY_LABEL: Record<string, string> = {
  data: "数据任务",
};

export const RUN_STATUS_LABEL: Record<TaskRunStatus, string> = {
  running: "运行中",
  ok: "成功",
  fail: "失败",
  cancelled: "已停止",
  interrupted: "已中断",
};

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("zh-CN", { hour12: false });
}

export function formatDuration(
  startedAt: string,
  finishedAt: string | null,
): string {
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const secs = Math.max(0, (end - new Date(startedAt).getTime()) / 1000);
  if (secs < 60) return `${secs.toFixed(1)} 秒`;
  return `${Math.floor(secs / 60)} 分 ${Math.round(secs % 60)} 秒`;
}