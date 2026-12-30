/**
 * 数据任务执行器：任务注册表 + 稳定执行（单飞/进度/日志/超时/停止/退出清理/崩溃恢复）。
 * 状态库 ~/.holdwell/tasks/tasks.db 很小，主进程同步读写即可（timeout 5s），不进 db-worker 池。
 * 设计见 docs/tasks.md。
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type WriteStream,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BrowserWindow, shell } from "electron";
import { getTaskEnvVars, listTaskEnv } from "./task-env";

const TASKS_DIR = join(homedir(), ".holdwell", "tasks");
const SCRIPTS_DIR = join(TASKS_DIR, "scripts");
const LOGS_DIR = join(TASKS_DIR, "logs");
const DB_PATH = join(TASKS_DIR, "tasks.db");

export type TaskRunStatus =
  | "running"
  | "ok"
  | "fail"
  | "cancelled"
  | "interrupted";

export interface TaskRunInfo {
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

/** 定时调度配置（本地时间，单任务一份）：interval=固定间隔，daily=每天，weekly=每周指定星期几。
 *  days 用 JS 惯例 0=周日…6=周六。catchUp：应用退出期间错过时是否在启动后补跑（默认补跑一次） */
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
  /** 任务类别：data=数据任务，后续形态（策略/筛选等）用新类别，引擎不变 */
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
  lastRun: TaskRunInfo | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS task(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'data',
  command TEXT NOT NULL,
  args TEXT NOT NULL DEFAULT '[]',
  cwd TEXT,
  timeout_secs INTEGER NOT NULL DEFAULT 3600,
  enabled INTEGER NOT NULL DEFAULT 1,
  schedule TEXT,
  schedule_enabled INTEGER NOT NULL DEFAULT 0,
  next_run_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS task_run(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'manual',
  started_at TEXT NOT NULL,
  finished_at TEXT,
  exit_code INTEGER,
  pid INTEGER,
  log_path TEXT,
  progress_done INTEGER NOT NULL DEFAULT 0,
  progress_total INTEGER NOT NULL DEFAULT 0,
  progress_note TEXT,
  err TEXT
);
CREATE INDEX IF NOT EXISTS idx_task_run_task ON task_run(task_id, id DESC);
`;

let db: DatabaseSync | null = null;

interface RunningEntry {
  runId: number;
  child: ChildProcess;
  logStream: WriteStream;
  timeoutTimer: NodeJS.Timeout | null;
  killTimer: NodeJS.Timeout | null;
  /** 非 null 表示正在终止：cancelled=用户停止，timeout=超时 */
  stopping: "cancelled" | "timeout" | null;
  stderrTail: string[];
}
const running = new Map<string, RunningEntry>();

/** 一次执行结束事件（供应用层做系统通知 / Dock 角标，任务层本身不感知 UI） */
export interface RunFinishedEvent {
  taskId: string;
  taskName: string;
  runId: number;
  status: TaskRunStatus;
  trigger: "manual" | "schedule";
  err: string | null;
}

let runFinishedListener: ((event: RunFinishedEvent) => void) | null = null;

/** 注册执行结束监听（主进程 index.ts 用它发系统通知 / 更新 Dock 角标） */
export function setRunFinishedListener(
  callback: ((event: RunFinishedEvent) => void) | null,
): void {
  runFinishedListener = callback;
}

function emitRunFinished(runId: number, status: TaskRunStatus, err: string | null): void {
  if (!runFinishedListener || !db) return;
  try {
    const row = db
      .prepare(
        `SELECT r.task_id AS task_id, r.trigger AS trigger, t.name AS name
         FROM task_run r JOIN task t ON t.id = r.task_id WHERE r.id=?`,
      )
      .get(runId) as { task_id: string; trigger: "manual" | "schedule"; name: string } | undefined;
    if (!row) return;
    runFinishedListener({
      taskId: row.task_id,
      taskName: row.name,
      runId,
      status,
      trigger: row.trigger,
      err,
    });
  } catch {
    // 通知链路失败不影响任务状态落库
  }
}

const nowIso = (): string => new Date().toISOString();

function getDb(): DatabaseSync {
  if (!db) throw new Error("任务系统未初始化");
  return db;
}

// ---- 调度模型：解析（读库，宽容）/ 校验（写入入口，严格）/ 下次执行时间 ----

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 读库宽容解析：坏数据返回 null（调度器跳过），不抛错 */
function parseSchedule(json: string | null): TaskSchedule | null {
  if (!json) return null;
  try {
    const s = JSON.parse(json) as TaskSchedule;
    if (s.type === "interval" && Number.isFinite(s.everyMinutes)) return s;
    if ((s.type === "daily" || s.type === "weekly") && typeof s.at === "string")
      return s;
    return null;
  } catch {
    return null;
  }
}

/** 写入入口严格校验：zod 之后引擎侧兜底 */
export function normalizeSchedule(input: unknown): TaskSchedule {
  const s = (input ?? {}) as Record<string, unknown>;
  const bad = (msg: string): Error =>
    new Error(`非法定时配置：${msg}`);
  if (s.type === "interval") {
    const every = s.everyMinutes;
    if (
      typeof every !== "number" ||
      !Number.isInteger(every) ||
      every < 1 ||
      every > 525600
    ) {
      throw bad("everyMinutes 须为 1–525600 的整数（最小 1 分钟）");
    }
    return { type: "interval", everyMinutes: every };
  }
  if (s.type === "daily" || s.type === "weekly") {
    const at = s.at;
    if (typeof at !== "string" || !TIME_RE.test(at)) {
      throw bad(`at 须为 HH:mm（24 小时制），得到 ${String(at)}`);
    }
    if (s.type === "daily") return { type: "daily", at };
    const daysRaw = s.days;
    if (!Array.isArray(daysRaw) || daysRaw.length === 0) {
      throw bad("days 至少一天");
    }
    const days = [...new Set<number>(daysRaw.map(Number))].sort(
      (a: number, b: number) => a - b,
    );
    if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      throw bad("days 取值 0–6（0=周日）");
    }
    return { type: "weekly", days, at };
  }
  throw bad(`未知 type：${String(s.type)}`);
}

/** 计算 fromMs 之后的下一次执行时刻（本地时间，含 DST 由 Date.setDate 自然处理）。
 *  interval 为稳态推进：fromMs + everyMinutes（调用方从上次 due 值起迭代，追到未来为止） */
export function computeNextRun(sched: TaskSchedule, fromMs: number): number {
  if (sched.type === "interval") {
    return fromMs + sched.everyMinutes * 60_000;
  }
  const [hh, mm] = sched.at.split(":").map(Number);
  const base = new Date(fromMs);
  base.setHours(hh, mm, 0, 0);
  if (sched.type === "daily") {
    if (base.getTime() > fromMs) return base.getTime();
    const next = new Date(base);
    next.setDate(next.getDate() + 1);
    return next.getTime();
  }
  // weekly：从当天起往后扫 8 天（days 非空时必命中）
  for (let add = 0; add < 8; add++) {
    const d = new Date(base);
    d.setDate(d.getDate() + add);
    if (!sched.days.includes(d.getDay())) continue;
    if (add === 0 && d.getTime() <= fromMs) continue;
    return d.getTime();
  }
  return base.getTime() + 7 * 86_400_000; // 防御：days 为空时退化为一周后
}

// ---- 初始化：目录 / 库表 / 崩溃恢复 ----

/** 崩溃恢复：遗留 running 记录置 interrupted；遗留进程若仍存活且命令行匹配本任务才杀组（防 pid 复用误杀） */
function recoverOrphans(): void {
  const rows = getDb()
    .prepare("SELECT id, task_id, pid FROM task_run WHERE status='running'")
    .all() as { id: number; task_id: string; pid: number | null }[];
  for (const row of rows) {
    if (row.pid) {
      try {
        const cmdline = execFileSync(
          "ps",
          ["-p", String(row.pid), "-o", "args="],
          { encoding: "utf8" },
        ).trim();
        const task = getTaskRow(row.task_id);
        const marker = task?.args[0] ?? task?.command;
        if (cmdline && marker && cmdline.includes(marker)) {
          try {
            process.kill(-row.pid, "SIGKILL");
          } catch {
            try {
              process.kill(row.pid, "SIGKILL");
            } catch {
              /* 已退出 */
            }
          }
        }
      } catch {
        /* 进程已不存在 */
      }
    }
    getDb()
      .prepare(
        "UPDATE task_run SET status='interrupted', finished_at=?, err=? WHERE id=?",
      )
      .run(nowIso(), "应用退出时任务被中断", row.id);
  }
}

export function initTasks(): void {
  // 旧扁平 scripts/ 与 logs/ 目录不再无条件创建：新布局下脚本与日志均按需 mkdir
  // （writeTaskScript / runTask），避免每次启动把迁移清掉的旧目录又建回来
  db = new DatabaseSync(DB_PATH, { timeout: 5000 });
  db.exec("PRAGMA journal_mode=WAL;");
  db.exec(SCHEMA);
  // 旧库升级：补列（已存在则忽略）
  const migrations = [
    "ALTER TABLE task ADD COLUMN category TEXT NOT NULL DEFAULT 'data'",
    "ALTER TABLE task ADD COLUMN schedule TEXT",
    "ALTER TABLE task ADD COLUMN schedule_enabled INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE task ADD COLUMN next_run_at TEXT",
    "ALTER TABLE task_run ADD COLUMN trigger TEXT NOT NULL DEFAULT 'manual'",
  ];
  for (const ddl of migrations) {
    try {
      db.exec(ddl);
    } catch {
      /* 列已存在 */
    }
  }
  // 启动补算：调度启用但 next_run_at 缺失的任务，从当前时刻算下一次。
  // 已过期的 next_run_at 不动——交给调度器首 tick 走补跑逻辑
  const needNext = db
    .prepare(
      "SELECT id, schedule FROM task WHERE schedule_enabled=1 AND enabled=1 AND next_run_at IS NULL",
    )
    .all() as { id: string; schedule: string | null }[];
  for (const row of needNext) {
    const sched = parseSchedule(row.schedule);
    if (!sched) continue;
    db.prepare("UPDATE task SET next_run_at=? WHERE id=?").run(
      new Date(computeNextRun(sched, Date.now())).toISOString(),
      row.id,
    );
  }
  recoverOrphans();
  migrateTaskWorkspaces();
}

/** 存量工作区迁移版本：递增即有新迁移段要跑（幂等，每段只执行一次）。
 *  v1 = 脚本入工作区（args/cwd 改写）；v2 = 旧运行日志入工作区 */
const WORKSPACE_MIGRATION_VERSION = 2;

const escapeRegExp = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * 存量迁移 v1：把旧扁平 scripts/ 里的脚本迁入各任务工作区 <task-id>/scripts/。
 * - 主脚本 = resolveScriptPath 解析结果（在旧 scripts/ 目录内才迁）；脚本内容中
 *   指向旧目录的绝对引用一并改写，被引用的其他旧脚本（helper）复制进同一工作区；
 * - args 里的旧路径改写为新路径；cwd 为空或共享根目录时指向任务工作区；
 * - 全部迁完后删除不再被任何任务 args 引用的旧脚本文件（按名字裸引用的 helper
 *   无法可靠归属，留在旧目录，不影响运行）。
 */
function migrateWorkspacesScripts(): void {
  const db = getDb();
  const legacyDir = SCRIPTS_DIR;
  const legacyPrefix = legacyDir + "/";
  const refRe = new RegExp(escapeRegExp(legacyDir) + "/scripts/([A-Za-z0-9._-]+)", "g");

  const tasks = db.prepare("SELECT id FROM task").all() as { id: string }[];
  for (const { id } of tasks) {
    const task = getTaskRow(id);
    if (!task) continue;
    const main = resolveScriptPath(task);
    if (!main || !main.startsWith(legacyPrefix)) continue;

    const dir = join(taskWorkspaceDir(id), "scripts");
    mkdirSync(dir, { recursive: true });
    const newName = main.split("/").pop()!;

    // 主脚本：读内容 → 复制到工作区（改写旧目录绝对引用）→ 删旧文件
    let content = readFileSync(main, "utf8");
    for (const m of content.matchAll(refRe)) {
      const helper = join(legacyDir, m[1]);
      if (m[1] !== newName && existsSync(helper)) {
        writeFileSync(
          join(dir, m[1]),
          readFileSync(helper, "utf8").replaceAll(legacyPrefix, dir + "/"),
        );
        chmodSync(join(dir, m[1]), 0o755);
      }
    }
    content = content.replaceAll(legacyPrefix, dir + "/");
    writeFileSync(join(dir, newName), content);
    chmodSync(join(dir, newName), 0o755);
    rmSync(main);

    // args 与 cwd 改写
    const newArgs = task.args.map((a) => a.replaceAll(legacyPrefix, dir + "/"));
    const cwd = task.cwd && task.cwd !== TASKS_DIR ? task.cwd : taskWorkspaceDir(id);
    db.prepare("UPDATE task SET args=?, cwd=? WHERE id=?").run(
      JSON.stringify(newArgs),
      cwd,
      id,
    );
    console.log(`[tasks] 迁移任务 ${id}：${main} → ${join(dir, newName)}`);
  }

  // 清理不再被引用的旧脚本（args 已改写；按名字裸引用的 helper 会因查不到引用保留）
  if (existsSync(legacyDir)) {
    const referenced = new Set<string>();
    for (const { id } of tasks) {
      const task = getTaskRow(id);
      if (!task) continue;
      for (const a of task.args) {
        if (a.includes(legacyPrefix)) {
          referenced.add(a.split("/").pop()!);
        }
      }
    }
    for (const f of statSyncSafe(legacyDir)) {
      if (!referenced.has(f)) {
        rmSync(join(legacyDir, f), { force: true });
      }
    }
  }
}

/** 存量迁移 v2：旧运行日志迁入任务工作区 <task-id>/logs/。
 *  task_run 每条记录带 task_id，归属精确；文件缺失的记录只改写路径不动文件 */
function migrateRunLogs(): void {
  const db = getDb();
  const runRows = db
    .prepare(
      "SELECT id, task_id, log_path FROM task_run WHERE log_path IS NOT NULL",
    )
    .all() as { id: number; task_id: string; log_path: string }[];
  for (const r of runRows) {
    if (!r.log_path.startsWith(LOGS_DIR + "/")) continue;
    const logsDir = join(taskWorkspaceDir(r.task_id), "logs");
    mkdirSync(logsDir, { recursive: true });
    const newPath = join(logsDir, r.log_path.split("/").pop()!);
    if (existsSync(r.log_path)) {
      try {
        renameSync(r.log_path, newPath);
      } catch {
        /* 文件被外部占用/已移走：仍改写路径，指向工作区 */
      }
    }
    db.prepare("UPDATE task_run SET log_path=? WHERE id=?").run(newPath, r.id);
  }
  // 旧日志目录回收：剩下的文件均无 task_run 记录（历史删除任务遗留的孤儿日志），直接清掉
  if (existsSync(LOGS_DIR)) {
    for (const f of statSyncSafe(LOGS_DIR)) {
      rmSync(join(LOGS_DIR, f), { force: true });
    }
    rmSync(LOGS_DIR, { recursive: true, force: true });
  }
}

function migrateTaskWorkspaces(): void {
  const db = getDb();
  const { user_version: version } = db
    .prepare("PRAGMA user_version")
    .get() as { user_version: number };
  if (version >= WORKSPACE_MIGRATION_VERSION) return;
  if (version < 1) migrateWorkspacesScripts();
  if (version < 2) migrateRunLogs();
  db.exec(`PRAGMA user_version = ${WORKSPACE_MIGRATION_VERSION}`);
  console.log(`[tasks] 存量工作区迁移完成（${version} → ${WORKSPACE_MIGRATION_VERSION}）`);
}

function statSyncSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** will-quit：杀全部运行中进程组，运行记录置 interrupted（脚本可断点续跑，中断零损失） */
export function shutdownTasks(): void {
  for (const entry of running.values()) {
    if (entry.timeoutTimer) clearTimeout(entry.timeoutTimer);
    if (entry.killTimer) clearTimeout(entry.killTimer);
    const pid = entry.child.pid;
    if (pid) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        try {
          entry.child.kill("SIGKILL");
        } catch {
          /* 已退出 */
        }
      }
    }
    entry.logStream.end();
  }
  running.clear();
  if (db) {
    db.prepare(
      "UPDATE task_run SET status='interrupted', finished_at=?, err=? WHERE status='running'",
    ).run(nowIso(), "应用退出时任务被中断");
    db.close();
    db = null;
  }
}

// ---- 行映射 ----

interface TaskRow {
  id: string;
  name: string;
  description: string;
  category: string;
  command: string;
  args: string;
  cwd: string | null;
  timeout_secs: number;
  enabled: number;
  schedule: string | null;
  schedule_enabled: number;
  next_run_at: string | null;
}

interface RunRow {
  id: number;
  task_id: string;
  status: TaskRunStatus;
  trigger: string | null;
  started_at: string;
  finished_at: string | null;
  exit_code: number | null;
  pid: number | null;
  log_path: string | null;
  progress_done: number;
  progress_total: number;
  progress_note: string | null;
  err: string | null;
}

function rowToRun(r: RunRow): TaskRunInfo {
  return {
    id: r.id,
    taskId: r.task_id,
    status: r.status,
    trigger: r.trigger === "schedule" ? "schedule" : "manual",
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    exitCode: r.exit_code,
    pid: r.pid,
    logPath: r.log_path,
    progressDone: r.progress_done,
    progressTotal: r.progress_total,
    progressNote: r.progress_note,
    err: r.err,
  };
}

function getTaskRow(id: string): (Omit<TaskRow, "args"> & { args: string[] }) | null {
  const row = getDb()
    .prepare("SELECT * FROM task WHERE id=?")
    .get(id) as TaskRow | undefined;
  if (!row) return null;
  return { ...row, args: JSON.parse(row.args) as string[] };
}

// ---- 广播：tasks:changed 推任务列表快照；进度节流 300ms，开始/结束立即 ----

let broadcastTimer: NodeJS.Timeout | null = null;

function broadcastTasks(immediate = false): void {
  if (!db) return;
  const send = () => {
    broadcastTimer = null;
    if (!db) return;
    const payload = listTasks();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("tasks:changed", payload);
    }
  };
  if (immediate) {
    if (broadcastTimer) {
      clearTimeout(broadcastTimer);
      broadcastTimer = null;
    }
    send();
  } else if (!broadcastTimer) {
    broadcastTimer = setTimeout(send, 300);
  }
}

// ---- 查询 ----

export function listTasks(): TaskInfo[] {
  const rows = getDb()
    .prepare(
      `SELECT t.*, r.id AS r_id, r.task_id AS r_task_id, r.status AS r_status, r.trigger AS r_trigger,
              r.started_at AS r_started, r.finished_at AS r_finished,
              r.exit_code AS r_exit, r.pid AS r_pid, r.log_path AS r_log,
              r.progress_done AS r_done, r.progress_total AS r_total,
              r.progress_note AS r_note, r.err AS r_err
       FROM task t
       LEFT JOIN task_run r
         ON r.id = (SELECT id FROM task_run WHERE task_id = t.id ORDER BY id DESC LIMIT 1)
       ORDER BY t.created_at, t.id`,
    )
    .all() as (TaskRow & Record<string, unknown>)[];
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    command: row.command,
    args: JSON.parse(row.args) as string[],
    cwd: row.cwd,
    timeoutSecs: row.timeout_secs,
    enabled: row.enabled === 1,
    schedule: parseSchedule(row.schedule),
    scheduleEnabled: row.schedule_enabled === 1,
    nextRunAt: row.next_run_at ?? null,
    running: running.has(row.id),
    lastRun:
      row.r_id == null
        ? null
        : rowToRun({
            id: row.r_id as number,
            task_id: row.r_task_id as string,
            status: row.r_status as TaskRunStatus,
            trigger: row.r_trigger as string | null,
            started_at: row.r_started as string,
            finished_at: row.r_finished as string | null,
            exit_code: row.r_exit as number | null,
            pid: row.r_pid as number | null,
            log_path: row.r_log as string | null,
            progress_done: row.r_done as number,
            progress_total: row.r_total as number,
            progress_note: row.r_note as string | null,
            err: row.r_err as string | null,
          }),
  }));
}

export function taskStatus(opts: {
  id?: string;
  runId?: number;
}): { task: { id: string; name: string } | null; run: TaskRunInfo | null; running: boolean } {
  let runRow: RunRow | undefined;
  if (opts.runId != null) {
    runRow = getDb()
      .prepare("SELECT * FROM task_run WHERE id=?")
      .get(opts.runId) as RunRow | undefined;
  } else if (opts.id) {
    runRow = getDb()
      .prepare("SELECT * FROM task_run WHERE task_id=? ORDER BY id DESC LIMIT 1")
      .get(opts.id) as RunRow | undefined;
  } else {
    throw new Error("id 与 runId 至少传一个");
  }
  const taskId = runRow?.task_id ?? opts.id;
  const taskRow = taskId ? getTaskRow(taskId) : null;
  return {
    task: taskRow ? { id: taskRow.id, name: taskRow.name } : null,
    run: runRow ? rowToRun(runRow) : null,
    running: taskId ? running.has(taskId) : false,
  };
}

export function taskLogs(
  runId: number,
  tail: number,
): { runId: number; logPath: string | null; totalLines: number; lines: string[] } {
  const row = getDb()
    .prepare("SELECT log_path FROM task_run WHERE id=?")
    .get(runId) as { log_path: string | null } | undefined;
  if (!row) throw new Error(`运行记录 ${runId} 不存在`);
  if (!row.log_path || !existsSync(row.log_path)) {
    return { runId, logPath: row.log_path, totalLines: 0, lines: [] };
  }
  const lines = readFileSync(row.log_path, "utf8").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return {
    runId,
    logPath: row.log_path,
    totalLines: lines.length,
    lines: lines.slice(-tail),
  };
}

export function taskHistory(id: string, limit: number): TaskRunInfo[] {
  const rows = getDb()
    .prepare("SELECT * FROM task_run WHERE task_id=? ORDER BY id DESC LIMIT ?")
    .all(id, limit) as unknown as RunRow[];
  return rows.map(rowToRun);
}

export interface HeatmapDay {
  /** 本地日期 YYYY-MM-DD */
  date: string;
  total: number;
  ok: number;
  fail: number;
  /** 已停止/已中断 */
  stopped: number;
}

/** 每日执行聚合（热力图用）：本地日粒度，从今天往回 days 天，缺数据的天补零 */
export function taskHeatmap(id: string, days: number): {
  taskId: string;
  days: HeatmapDay[];
} {
  if (!getTaskRow(id)) throw new Error(`任务 ${id} 不存在`);
  const start = new Date();
  start.setDate(start.getDate() - (days - 1));
  const startDate = start.toISOString().slice(0, 10);
  const rows = getDb()
    .prepare(
      `SELECT strftime('%Y-%m-%d', started_at, 'localtime') AS d, status, COUNT(*) AS n
       FROM task_run
       WHERE task_id=? AND strftime('%Y-%m-%d', started_at, 'localtime') >= ?
       GROUP BY d, status`,
    )
    .all(id, startDate) as { d: string; status: string; n: number }[];
  const byDate = new Map<string, HeatmapDay>();
  for (const r of rows) {
    const day =
      byDate.get(r.d) ?? { date: r.d, total: 0, ok: 0, fail: 0, stopped: 0 };
    day.total += r.n;
    if (r.status === "ok") day.ok += r.n;
    else if (r.status === "fail") day.fail += r.n;
    else day.stopped += r.n;
    byDate.set(r.d, day);
  }
  const out: HeatmapDay[] = [];
  const cursor = new Date(start);
  const today = new Date();
  while (cursor <= today) {
    const date =
      `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-` +
      String(cursor.getDate()).padStart(2, "0");
    out.push(byDate.get(date) ?? { date, total: 0, ok: 0, fail: 0, stopped: 0 });
    cursor.setDate(cursor.getDate() + 1);
  }
  return { taskId: id, days: out };
}

// ---- 脚本查看 ----

const INTERPRETERS = new Set([
  "bash",
  "sh",
  "zsh",
  "dash",
  "python",
  "python3",
  "node",
  "deno",
  "bun",
  "ruby",
  "perl",
]);

const SCRIPT_LANG: Record<string, string> = {
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  py: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  sql: "sql",
  rb: "ruby",
  pl: "perl",
};

const SCRIPT_MAX_CHARS = 200_000;

function scriptLangOf(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return SCRIPT_LANG[ext] ?? "text";
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** 解析任务引用的脚本文件：解释器+首参文件，或命令本身即脚本文件；内联 -c 等无独立脚本返回 null。
 *  相对路径按任务工作目录（cwd 缺省 TASKS_DIR，与 runTask 的 spawn 行为一致）解析。 */
function resolveScriptPath(task: {
  command: string;
  args: string[];
  cwd?: string | null;
}): string | null {
  const base = (p: string) => p.split("/").pop() ?? p;
  const resolve = (p: string): string =>
    p.startsWith("/") ? p : join(task.cwd ?? TASKS_DIR, p);
  if (INTERPRETERS.has(base(task.command))) {
    const first = task.args[0];
    if (!first) return null;
    const path = resolve(first);
    return isFile(path) ? path : null;
  }
  const path = resolve(task.command);
  return isFile(path) ? path : null;
}

export function taskScript(id: string): {
  path: string | null;
  language: string;
  content: string;
  truncated: boolean;
} {
  const task = getTaskRow(id);
  if (!task) throw new Error(`任务 ${id} 不存在`);
  const path = resolveScriptPath(task);
  if (!path) return { path: null, language: "text", content: "", truncated: false };
  let content = readFileSync(path, "utf8");
  let truncated = false;
  if (content.length > SCRIPT_MAX_CHARS) {
    content = content.slice(0, SCRIPT_MAX_CHARS);
    truncated = true;
  }
  return { path, language: scriptLangOf(path), content, truncated };
}

/** 在 Finder 中打开脚本所在目录（并选中脚本文件）；无独立脚本时报错 */
export function revealTaskScript(id: string): { path: string; opened: boolean } {
  const task = getTaskRow(id);
  if (!task) throw new Error(`任务 ${id} 不存在`);
  const path = resolveScriptPath(task);
  if (!path) throw new Error(`任务 ${id} 没有独立脚本文件`);
  shell.showItemInFolder(path);
  return { path, opened: true };
}

// ---- 创建（agent 自助闭环） ----

const SCRIPT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TASK_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** 当前配置的环境变量键名（不含值）：写脚本时供 agent 引用 */
function envKeys(): string[] {
  return listTaskEnv().vars.map((v) => v.key);
}

/** 任务工作区：~/.holdwell/tasks/<task-id>/（scripts/ + logs/ + 默认 cwd），新任务专用；
 *  存量任务仍在旧的扁平 scripts/ 与 logs/，不做强制迁移 */
function taskWorkspaceDir(taskId: string): string {
  return join(TASKS_DIR, taskId);
}

/**
 * 写任务脚本。taskId 给出时写入任务工作区 ~/.holdwell/tasks/<taskId>/scripts/
 * （推荐：归属清晰、cwd 隔离、删任务整体回收）；省略时写入旧扁平目录（存量兼容）。
 * 返回 path + envKeys：脚本内以 $KEY（bash）/ os.environ["KEY"]（python）读取注入的环境变量。
 */
export function writeTaskScript(opts: {
  taskId?: string;
  name: string;
  content: string;
  overwrite?: boolean;
}): { path: string; envKeys: string[] } {
  if (!SCRIPT_NAME_RE.test(opts.name)) {
    throw new Error(`非法脚本文件名：${opts.name}（仅字母数字._-，首字符字母数字）`);
  }
  if (opts.content.length > SCRIPT_MAX_CHARS) {
    throw new Error(`脚本超长（上限 ${SCRIPT_MAX_CHARS} 字符）`);
  }
  let dir = SCRIPTS_DIR;
  if (opts.taskId) {
    if (!getTaskRow(opts.taskId)) {
      throw new Error(`任务 ${opts.taskId} 不存在`);
    }
    dir = join(taskWorkspaceDir(opts.taskId), "scripts");
  }
  mkdirSync(dir, { recursive: true });
  const path = join(dir, opts.name);
  if (existsSync(path) && !opts.overwrite) {
    throw new Error(`脚本已存在：${path}（覆盖需 overwrite=true）`);
  }
  const tmp = path + ".tmp";
  writeFileSync(tmp, opts.content);
  renameSync(tmp, path);
  chmodSync(path, 0o755);
  return { path, envKeys: envKeys() };
}

/** 注册新任务（command+args 指向解释器与脚本/参数）；id 冲突报错，不做更新。
 *  schedule 可选：一步配好定时（默认启用调度并计算下次执行时间） */
export function createTask(opts: {
  id: string;
  name: string;
  category?: string;
  description?: string;
  command: string;
  args?: string[];
  cwd?: string;
  timeoutSecs?: number;
  enabled?: boolean;
  schedule?: TaskSchedule | null;
}): {
  id: string;
  name: string;
  category: string;
  command: string;
  args: string[];
  cwd: string | null;
  timeoutSecs: number;
  enabled: boolean;
  schedule: TaskSchedule | null;
  scheduleEnabled: boolean;
  nextRunAt: string | null;
  envKeys: string[];
} {
  if (!TASK_ID_RE.test(opts.id)) {
    throw new Error(`非法任务 id：${opts.id}（小写字母数字与连字符）`);
  }
  if (getTaskRow(opts.id)) throw new Error(`任务 ${opts.id} 已存在`);
  if (!opts.command.trim()) throw new Error("command 不能为空");
  if (opts.cwd && !existsSync(opts.cwd)) {
    throw new Error(`cwd 不存在：${opts.cwd}`);
  }
  const schedule = opts.schedule ? normalizeSchedule(opts.schedule) : null;
  const now = new Date().toISOString();
  // 工作区已存在（task_script_write 带 taskId 先建了脚本）则默认 cwd = 任务工作区，
  // 临时文件/断点状态与脚本同区；存量任务与无工作区的新任务沿用共享根目录
  const defaultCwd = existsSync(taskWorkspaceDir(opts.id))
    ? taskWorkspaceDir(opts.id)
    : null;
  const row = {
    id: opts.id,
    name: opts.name,
    description: opts.description ?? "",
    category: opts.category ?? "data",
    command: opts.command,
    args: opts.args ?? [],
    cwd: opts.cwd ?? defaultCwd,
    timeoutSecs: opts.timeoutSecs ?? 3600,
    enabled: opts.enabled ?? true,
    schedule,
    scheduleEnabled: schedule != null,
    nextRunAt: schedule
      ? new Date(computeNextRun(schedule, Date.now())).toISOString()
      : null,
  };
  getDb()
    .prepare(
      `INSERT INTO task (id,name,description,category,command,args,cwd,timeout_secs,enabled,schedule,schedule_enabled,next_run_at,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      row.id,
      row.name,
      row.description,
      row.category,
      row.command,
      JSON.stringify(row.args),
      row.cwd,
      row.timeoutSecs,
      row.enabled ? 1 : 0,
      row.schedule ? JSON.stringify(row.schedule) : null,
      row.scheduleEnabled ? 1 : 0,
      row.nextRunAt,
      now,
      now,
    );
  broadcastTasks(true);
  return { ...row, envKeys: envKeys() };
}

/** 任务类别合法值（与 renderer 的 TASK_CATEGORIES 保持一致；data 为历史遗留值，仅展示层识别） */
export const TASK_CATEGORY_VALUES = [
  "collect",
  "clean",
  "transform",
  "analyze",
  "sync",
  "other",
] as const;

/** 更新任务类别；广播 tasks:changed 让侧栏分组与详情页实时跟随 */
export function setTaskCategory(id: string, category: string): {
  id: string;
  category: string;
} {
  if (!getTaskRow(id)) throw new Error(`任务 ${id} 不存在`);
  if (!(TASK_CATEGORY_VALUES as readonly string[]).includes(category)) {
    throw new Error(`非法任务类别：${category}`);
  }
  getDb()
    .prepare("UPDATE task SET category=?, updated_at=? WHERE id=?")
    .run(category, nowIso(), id);
  broadcastTasks(true);
  return { id, category };
}

/**
 * 设置/清除定时调度。schedule=null 清除（enabled 置 0）；schedule omitted 仅切 enabled（保留配置）。
 * 保存后重算 next_run_at 并广播 tasks:changed。
 */
export function setTaskSchedule(opts: {
  id: string;
  schedule?: TaskSchedule | null;
  enabled?: boolean;
}): {
  id: string;
  schedule: TaskSchedule | null;
  scheduleEnabled: boolean;
  nextRunAt: string | null;
} {
  const task = getTaskRow(opts.id);
  if (!task) throw new Error(`任务 ${opts.id} 不存在`);
  let scheduleJson = task.schedule;
  let enabled = task.schedule_enabled === 1;
  if (opts.schedule !== undefined) {
    if (opts.schedule === null) {
      scheduleJson = null;
      enabled = false;
    } else {
      scheduleJson = JSON.stringify(normalizeSchedule(opts.schedule));
      // 首次配置默认启用；已有配置的编辑保持原启用状态（enabled 显式传参优先）
      if (opts.enabled === undefined && task.schedule === null) enabled = true;
    }
  }
  if (opts.enabled !== undefined) {
    if (scheduleJson === null && opts.enabled) {
      throw new Error(`任务 ${opts.id} 尚未配置定时，无法启用`);
    }
    enabled = opts.enabled;
  }
  let nextRunAt: string | null = null;
  if (scheduleJson !== null && enabled) {
    const sched = parseSchedule(scheduleJson);
    if (sched) {
      nextRunAt = new Date(computeNextRun(sched, Date.now())).toISOString();
    }
  }
  getDb()
    .prepare(
      "UPDATE task SET schedule=?, schedule_enabled=?, next_run_at=?, updated_at=? WHERE id=?",
    )
    .run(scheduleJson, enabled ? 1 : 0, nextRunAt, nowIso(), opts.id);
  broadcastTasks(true);
  return {
    id: opts.id,
    schedule: parseSchedule(scheduleJson),
    scheduleEnabled: enabled,
    nextRunAt,
  };
}

/** 删除任务：移除注册记录与运行历史；任务工作区（~/.holdwell/tasks/<id>/，含脚本与
 *  日志）一并回收；存量任务无工作区，脚本留在旧扁平目录。运行中拒绝（先 stop） */
export function deleteTask(id: string): { deleted: boolean } {
  if (!getTaskRow(id)) throw new Error(`任务 ${id} 不存在`);
  if (running.has(id)) throw new Error(`任务 ${id} 正在运行，请先停止再删除`);
  getDb().prepare("DELETE FROM task_run WHERE task_id=?").run(id);
  getDb().prepare("DELETE FROM task WHERE id=?").run(id);
  const workspace = taskWorkspaceDir(id);
  if (existsSync(workspace)) {
    rmSync(workspace, { recursive: true, force: true });
  }
  broadcastTasks(true);
  return { deleted: true };
}

// ---- 执行 ----

const PROGRESS_RE =
  /^\[progress\]\s+done=(\d+)\s+total=(\d+)(?:\s+note=(.*))?$/;

function killGroup(entry: RunningEntry): void {
  const pid = entry.child.pid;
  if (!pid) return;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      entry.child.kill("SIGTERM");
    } catch {
      /* 已退出 */
    }
  }
  // 宽限 3s 后强杀整组
  entry.killTimer = setTimeout(() => {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        entry.child.kill("SIGKILL");
      } catch {
        /* 已退出 */
      }
    }
  }, 3000);
}

function finalize(
  taskId: string,
  entry: RunningEntry,
  code: number | null,
  signal: NodeJS.Signals | null,
  spawnErr: string | null,
): void {
  if (entry.timeoutTimer) clearTimeout(entry.timeoutTimer);
  if (entry.killTimer) clearTimeout(entry.killTimer);
  running.delete(taskId);
  entry.logStream.end();
  if (!db) return; // shutdown 已把记录置 interrupted，退出事件迟到不再覆盖
  let status: TaskRunStatus;
  let err: string | null = spawnErr;
  if (entry.stopping === "timeout") {
    status = "fail";
    err = "执行超时，已终止";
  } else if (entry.stopping === "cancelled") {
    status = "cancelled";
  } else if (spawnErr) {
    status = "fail";
  } else if (code === 0) {
    status = "ok";
  } else {
    status = "fail";
    err =
      entry.stderrTail.join("\n") ||
      `退出码 ${code ?? "null"}${signal ? `（信号 ${signal}）` : ""}`;
  }
  db.prepare(
    "UPDATE task_run SET status=?, finished_at=?, exit_code=?, err=? WHERE id=?",
  ).run(status, nowIso(), code, err, entry.runId);
  broadcastTasks(true);
  emitRunFinished(entry.runId, status, err);
}

export function runTask(
  id: string,
  trigger: "manual" | "schedule" = "manual",
): { runId: number; alreadyRunning: boolean } {
  const existing = running.get(id);
  if (existing) return { runId: existing.runId, alreadyRunning: true };
  const task = getTaskRow(id);
  if (!task) throw new Error(`任务 ${id} 不存在`);
  if (!task.enabled) throw new Error(`任务 ${id} 已停用`);

  const startedAt = nowIso();
  const ins = getDb()
    .prepare(
      "INSERT INTO task_run(task_id,status,trigger,started_at,log_path) VALUES(?,?,?,?,?)",
    )
    .run(id, "running", trigger, startedAt, "");
  const runId = Number(ins.lastInsertRowid);
  // 日志写入任务工作区（<task-id>/logs/，无共享目录冲突）；task_logs 按 db 里的
  // log_path 读取，存量运行记录的老路径不受影响
  const logsDir = join(taskWorkspaceDir(id), "logs");
  mkdirSync(logsDir, { recursive: true });
  const logPath = join(logsDir, `run-${runId}.log`);
  getDb()
    .prepare("UPDATE task_run SET log_path=?, pid=? WHERE id=?")
    .run(logPath, null, runId);

  const logStream = createWriteStream(logPath, { flags: "a" });
  // 日志每行带 ISO 时间戳前缀：活动卡从日志时间戳重建（历史 run 可回放），语义着色解析在时间戳之后
  logStream.write(`${nowIso()} [runner] task=${id} started=${startedAt}\n`);

  const entry: RunningEntry = {
    runId,
    child: null as unknown as ChildProcess,
    logStream,
    timeoutTimer: null,
    killTimer: null,
    stopping: null,
    stderrTail: [],
  };

  let child: ChildProcess;
  try {
    child = spawn(task.command, task.args, {
      cwd: task.cwd ?? TASKS_DIR,
      detached: true, // 独立进程组，停止/超时可整组杀
      stdio: ["ignore", "pipe", "pipe"],
      // PYTHONUNBUFFERED：python 脚本管道输出默认块缓冲（退出才落盘），会让活动卡与实时日志全部滞后到结束；
      // 强制无缓冲使任何 python 任务（含 `python3 - <<PY` 内联）的输出逐行实时可见
      env: { ...process.env, ...getTaskEnvVars(), PYTHONUNBUFFERED: "1" },
    });
  } catch (e) {
    logStream.end();
    getDb()
      .prepare(
        "UPDATE task_run SET status='fail', finished_at=?, err=? WHERE id=?",
      )
      .run(nowIso(), `无法启动进程：${String(e)}`, runId);
    broadcastTasks(true);
    emitRunFinished(runId, "fail", `无法启动进程：${String(e)}`);
    throw e;
  }
  entry.child = child;
  running.set(id, entry);
  getDb()
    .prepare("UPDATE task_run SET pid=? WHERE id=?")
    .run(child.pid ?? null, runId);

  // 行缓冲解析：stdout 提取进度协议，stderr 留尾部供失败取证；全部原样入日志
  const makeParser = (isStderr: boolean) => {
    let buf = "";
    return (chunk: Buffer) => {
      const text = buf + chunk.toString("utf8");
      const lines = text.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        logStream.write(`${nowIso()} ${line}\n`);
        if (isStderr) {
          entry.stderrTail.push(line);
          if (entry.stderrTail.length > 8) entry.stderrTail.shift();
          continue;
        }
        const m = PROGRESS_RE.exec(line);
        if (m && db) {
          db.prepare(
            "UPDATE task_run SET progress_done=?, progress_total=?, progress_note=? WHERE id=?",
          ).run(Number(m[1]), Number(m[2]), m[3] ?? null, runId);
          broadcastTasks();
        }
      }
    };
  };
  child.stdout?.on("data", makeParser(false));
  child.stderr?.on("data", makeParser(true));
  child.on("error", (err) =>
    finalize(id, entry, null, null, `无法启动进程：${err.message}`),
  );
  child.on("exit", (code, signal) => finalize(id, entry, code, signal, null));

  entry.timeoutTimer = setTimeout(() => {
    entry.stopping = "timeout";
    killGroup(entry);
  }, task.timeout_secs * 1000);

  broadcastTasks(true);
  return { runId, alreadyRunning: false };
}

export function stopTask(id: string): { runId: number; stopped: boolean } {
  const entry = running.get(id);
  if (!entry) throw new Error(`任务 ${id} 当前没有在运行`);
  entry.stopping = "cancelled";
  killGroup(entry);
  return { runId: entry.runId, stopped: true };
}

// ---- 定时调度：领取到期任务（调度器 task-scheduler.ts 每 tick 调用） ----

/** tick 容差：错过不超过该值视为「正常到点」（tick 周期内），catchUp=false 也照跑 */
const TICK_TOLERANCE_MS = 90_000;

/**
 * 领取到期的定时任务：把 next_run_at 从到期时刻稳态推进到未来并落库（防同轮重复触发），
 * 返回待触发任务 id 列表。触发由调用方执行（runTask），单飞已在运行的任务自动跳过。
 * catchUp=false 的任务错过超过 tick 容差（应用退出期间）只推进不补跑。
 */
export function claimDueSchedules(now = Date.now()): string[] {
  const rows = getDb()
    .prepare(
      "SELECT id, schedule, next_run_at FROM task WHERE schedule_enabled=1 AND enabled=1 AND next_run_at IS NOT NULL",
    )
    .all() as { id: string; schedule: string | null; next_run_at: string }[];
  const claimed: string[] = [];
  let advanced = false;
  for (const row of rows) {
    const sched = parseSchedule(row.schedule);
    if (!sched) continue;
    const due = Date.parse(row.next_run_at);
    if (!Number.isFinite(due) || due > now) continue;
    // 从上次 due 起稳态推进到未来（interval 保持节奏不漂移），上限防御异常配置
    let next = due;
    for (let i = 0; i < 10000 && next <= now; i++) {
      next = computeNextRun(sched, next);
    }
    if (next <= now) next = computeNextRun(sched, now);
    getDb()
      .prepare("UPDATE task SET next_run_at=? WHERE id=?")
      .run(new Date(next).toISOString(), row.id);
    advanced = true;
    if (sched.catchUp === false && now - due > TICK_TOLERANCE_MS) continue;
    claimed.push(row.id);
  }
  if (advanced) broadcastTasks(); // 推进后的下次执行时间推给 UI（节流）
  return claimed;
}
