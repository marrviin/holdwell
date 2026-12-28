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
  readFileSync,
  renameSync,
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
  /** 任务类别：data=数据任务，后续形态（策略/筛选等）用新类别，引擎不变 */
  category: string;
  command: string;
  args: string[];
  cwd: string | null;
  timeoutSecs: number;
  enabled: boolean;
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS task_run(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL,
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

const nowIso = (): string => new Date().toISOString();

function getDb(): DatabaseSync {
  if (!db) throw new Error("任务系统未初始化");
  return db;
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
  mkdirSync(SCRIPTS_DIR, { recursive: true });
  mkdirSync(LOGS_DIR, { recursive: true });
  db = new DatabaseSync(DB_PATH, { timeout: 5000 });
  db.exec("PRAGMA journal_mode=WAL;");
  db.exec(SCHEMA);
  // 旧库升级：补 category 列（已存在则忽略）
  try {
    db.exec("ALTER TABLE task ADD COLUMN category TEXT NOT NULL DEFAULT 'data'");
  } catch {
    /* 列已存在 */
  }
  recoverOrphans();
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
}

interface RunRow {
  id: number;
  task_id: string;
  status: TaskRunStatus;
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
      `SELECT t.*, r.id AS r_id, r.task_id AS r_task_id, r.status AS r_status,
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
    running: running.has(row.id),
    lastRun:
      row.r_id == null
        ? null
        : rowToRun({
            id: row.r_id as number,
            task_id: row.r_task_id as string,
            status: row.r_status as TaskRunStatus,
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

/**
 * 写任务脚本到白名单目录 ~/.holdwell/tasks/scripts/（不允许路径穿越/绝对路径）。
 * 返回 path + envKeys：脚本内以 $KEY（bash）/ os.environ["KEY"]（python）读取注入的环境变量。
 */
export function writeTaskScript(opts: {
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
  mkdirSync(SCRIPTS_DIR, { recursive: true });
  const path = join(SCRIPTS_DIR, opts.name);
  if (existsSync(path) && !opts.overwrite) {
    throw new Error(`脚本已存在：${path}（覆盖需 overwrite=true）`);
  }
  const tmp = path + ".tmp";
  writeFileSync(tmp, opts.content);
  renameSync(tmp, path);
  chmodSync(path, 0o755);
  return { path, envKeys: envKeys() };
}

/** 注册新任务（command+args 指向解释器与脚本/参数）；id 冲突报错，不做更新 */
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
}): {
  id: string;
  name: string;
  category: string;
  command: string;
  args: string[];
  cwd: string | null;
  timeoutSecs: number;
  enabled: boolean;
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
  const now = new Date().toISOString();
  const row = {
    id: opts.id,
    name: opts.name,
    description: opts.description ?? "",
    category: opts.category ?? "data",
    command: opts.command,
    args: opts.args ?? [],
    cwd: opts.cwd ?? null,
    timeoutSecs: opts.timeoutSecs ?? 3600,
    enabled: opts.enabled ?? true,
  };
  getDb()
    .prepare(
      `INSERT INTO task (id,name,description,category,command,args,cwd,timeout_secs,enabled,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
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

/** 删除任务：移除注册记录与运行历史；运行中拒绝（先 stop），脚本文件保留在磁盘 */
export function deleteTask(id: string): { deleted: boolean } {
  if (!getTaskRow(id)) throw new Error(`任务 ${id} 不存在`);
  if (running.has(id)) throw new Error(`任务 ${id} 正在运行，请先停止再删除`);
  getDb().prepare("DELETE FROM task_run WHERE task_id=?").run(id);
  getDb().prepare("DELETE FROM task WHERE id=?").run(id);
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
}

export function runTask(id: string): { runId: number; alreadyRunning: boolean } {
  const existing = running.get(id);
  if (existing) return { runId: existing.runId, alreadyRunning: true };
  const task = getTaskRow(id);
  if (!task) throw new Error(`任务 ${id} 不存在`);
  if (!task.enabled) throw new Error(`任务 ${id} 已停用`);

  const startedAt = nowIso();
  const ins = getDb()
    .prepare(
      "INSERT INTO task_run(task_id,status,started_at,log_path) VALUES(?,?,?,?)",
    )
    .run(id, "running", startedAt, "");
  const runId = Number(ins.lastInsertRowid);
  const logPath = join(LOGS_DIR, `run-${runId}.log`);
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
