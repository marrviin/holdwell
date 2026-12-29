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
  /** manual=手动/agent 触发，schedule=定时调度触发 */
  trigger: "manual" | "schedule";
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

/** 定时调度配置（本地时间，与主进程 tasks.ts 对应）：days 用 JS 惯例 0=周日…6=周六 */
export interface TaskScheduleBase {
  catchUp?: boolean;
}
export type TaskSchedule =
  | ({ type: "interval"; everyMinutes: number } & TaskScheduleBase)
  | ({ type: "daily"; at: string } & TaskScheduleBase)
  | ({ type: "weekly"; days: number[]; at: string } & TaskScheduleBase);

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
  schedule: TaskSchedule | null;
  scheduleEnabled: boolean;
  nextRunAt: string | null;
  running: boolean;
  lastRun: TaskRun | null;
}

import {
  ArrowBigDownDashIcon,
  ArrowRightLeftIcon,
  BrushCleaningIcon,
  ChartColumnIcon,
  RefreshCwIcon,
  SquareTerminalIcon,
  type LucideIcon,
} from "lucide-react";

/** 任务脚本查看返回（task_script）；path 为 null 表示命令内联、无独立脚本文件 */
export interface TaskScript {
  path: string | null;
  language: string;
  content: string;
  truncated: boolean;
}

/** 任务类别：value 存 task 表 category 列；badgeClass 徽标（/10 底 + 文字）、
 *  dotClass 下拉色点（完整底色）、icon 侧栏行图标。
 *  注意类名都写成完整字面量——Tailwind 只扫描源码字符串 */
export interface TaskCategory {
  value: string;
  label: string;
  badgeClass: string;
  dotClass: string;
  icon: LucideIcon;
}

/** 类别清单：下拉可切换的常用类型；「数据任务」是统称不在清单内，
 *  历史遗留 category="data" 的任务显示中性徽标，可切换成具体类型 */
export const TASK_CATEGORIES: TaskCategory[] = [
  {
    value: "collect",
    label: "数据采集",
    badgeClass: "bg-info/10 text-info",
    dotClass: "bg-info",
    icon: ArrowBigDownDashIcon,
  },
  {
    value: "clean",
    label: "数据清洗",
    badgeClass: "bg-success/10 text-success",
    dotClass: "bg-success",
    icon: BrushCleaningIcon,
  },
  {
    value: "transform",
    label: "数据转换",
    badgeClass: "bg-violet/10 text-violet",
    dotClass: "bg-violet",
    icon: ArrowRightLeftIcon,
  },
  {
    value: "analyze",
    label: "数据分析",
    badgeClass: "bg-warning/10 text-warning",
    dotClass: "bg-warning",
    icon: ChartColumnIcon,
  },
  {
    value: "sync",
    label: "数据同步",
    badgeClass: "bg-teal/10 text-teal",
    dotClass: "bg-teal",
    icon: RefreshCwIcon,
  },
  {
    value: "other",
    label: "其他",
    badgeClass: "bg-muted text-muted-foreground",
    dotClass: "bg-muted-foreground",
    icon: SquareTerminalIcon,
  },
];

/** value → 徽标配色；未知类别与历史遗留 data 回退中性色 */
export const TASK_CATEGORY_BADGE: Record<string, string> = {
  ...Object.fromEntries(TASK_CATEGORIES.map((c) => [c.value, c.badgeClass])),
  data: "bg-muted text-muted-foreground",
};

/** value → 侧栏行图标；data 与未知类别回退终端图标 */
export const TASK_CATEGORY_ICON: Record<string, LucideIcon> = {
  ...Object.fromEntries(TASK_CATEGORIES.map((c) => [c.value, c.icon])),
  data: SquareTerminalIcon,
};

/** 类别 → 文案（data=统称「数据任务」） */
export const TASK_CATEGORY_LABEL: Record<string, string> = {
  ...Object.fromEntries(TASK_CATEGORIES.map((c) => [c.value, c.label])),
  data: "数据任务",
};

export const RUN_STATUS_LABEL: Record<TaskRunStatus, string> = {
  running: "运行中",
  ok: "成功",
  fail: "失败",
  cancelled: "已停止",
  interrupted: "已中断",
};

/** 星期短名（schedule.days 索引，0=周日）；长名周几用 `周${DAY_SHORT[d]}` */
export const DAY_SHORT = ["日", "一", "二", "三", "四", "五", "六"];

export const SCHEDULE_TYPE_OPTIONS = [
  { value: "interval", label: "间隔执行" },
  { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" },
] as const;

/** 调度配置的一句话摘要（侧栏/卡片状态行用）：每 30 分钟 / 每天 08:30 / 每周一、三 09:00 */
export function scheduleSummary(s: TaskSchedule): string {
  if (s.type === "interval") {
    if (s.everyMinutes % 60 === 0) {
      const h = s.everyMinutes / 60;
      return h === 1 ? "每小时" : `每 ${h} 小时`;
    }
    return `每 ${s.everyMinutes} 分钟`;
  }
  if (s.type === "daily") return `每天 ${s.at}`;
  return `每周${s.days.map((d) => DAY_SHORT[d]).join("、")} ${s.at}`;
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("zh-CN", { hour12: false });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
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
