/**
 * 实验室：用户自选的实验项目（系统文件夹）集合。
 * 目录经原生对话框选择（macOS 对话框内可直接新建），每个目录即一个"项目"，
 * 持久化 ~/.holdwell/lab.json：{ projects: [{id,name,dir}], activeId, starred: {projectId: [相对路径]} }，
 * 另为每个项目维护专属数据目录 ~/.holdwell/lab/<项目名>/（目录名分配后随
 * lab.json 持久化，冲突回退 <名>-<id>；恒存在，存该项目相关的应用生成内容）。
 * 旧的单目录格式 { dir } 在加载时自动迁移；文件树按目录懒加载列出。
 * 所有路径操作限制在激活项目（或指定项目）目录内，防越界读取。
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { BrowserWindow, dialog, shell } from "electron";

const FILE_PATH = join(homedir(), ".holdwell", "lab.json");

/** 项目专属数据目录根：每个项目一个子目录，目录名取项目名（分配后持久化） */
const DATA_ROOT = join(homedir(), ".holdwell", "lab");

/** 确保数据目录存在（幂等），返回路径 */
function ensureDataDir(dir: string): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

/** 项目名 → 可作文件名的目录名（剔除 / \ : 等；清完为空回退空串） */
function sanitizeDirName(name: string): string {
  const s = name.replace(/[/\\:]/g, "-").trim();
  return s === "" || s === "." || s === ".." ? "" : s;
}

/** 目录是否已有真实内容（仅系统垃圾文件如 .DS_Store 视为空） */
function dirHasContent(dir: string): boolean {
  try {
    return readdirSync(dir).some((e) => e !== ".DS_Store" && e !== ".localized");
  } catch {
    return false;
  }
}

/** 目录存在但只有垃圾文件时清掉，腾出目录名 */
function removeIfJunkDir(dir: string): void {
  if (existsSync(dir) && !dirHasContent(dir)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * 为缺 dataDirName 的项目分配唯一数据目录名：取净化后的项目名；
 * 已被其他项目占用或磁盘上已有同名目录（非空）时，回退 `<名>-<id>`（仍冲突再加序号）。
 * 旧版按 id 建的目录（lab/<id>）若存在则整体改名迁移。
 * 另做正名迁移：数据目录因当时项目名目录非空而回退成 `<名>-<id>`，如今该名
 * 已腾空（仅剩垃圾文件或不存在）→ 清掉残留目录整体改名回 `<名>`。
 */
function allocateDataDirNames(state: LabStore): boolean {
  let changed = false;
  const claimed = new Set(
    state.projects
      .map((p) => p.dataDirName)
      .filter((n): n is string => typeof n === "string" && n !== ""),
  );
  // 正名迁移：`<名>-<id>`（或带序号）→ `<名>`，前提是 `<名>` 没有真实内容
  for (const p of state.projects) {
    if (!p.dataDirName) continue;
    const base = sanitizeDirName(p.name);
    if (!base || p.dataDirName === base) continue;
    if (!p.dataDirName.startsWith(`${base}-`)) continue;
    const preferred = join(DATA_ROOT, base);
    if (dirHasContent(preferred)) continue;
    removeIfJunkDir(preferred);
    renameSync(join(DATA_ROOT, p.dataDirName), preferred);
    p.dataDirName = base;
    claimed.delete(`${base}-${p.id}`);
    claimed.add(base);
    changed = true;
  }
  for (const p of state.projects) {
    if (p.dataDirName) continue;
    const base = sanitizeDirName(p.name);
    let candidate = base || p.id;
    const taken = (name: string): boolean =>
      claimed.has(name) || dirHasContent(join(DATA_ROOT, name));
    if (taken(candidate)) {
      candidate = `${base || p.id}-${p.id}`;
      let n = 2;
      while (taken(candidate)) {
        candidate = `${base || p.id}-${p.id}-${n}`;
        n++;
      }
    }
    // 旧版按 id 建的数据目录迁移到项目名目录下（id 与项目名相同则无需动；
    // 新名已被占用时上面的 candidate 已避开，不会覆盖）
    const legacy = join(DATA_ROOT, p.id);
    const target = join(DATA_ROOT, candidate);
    if (base && candidate !== p.id && existsSync(legacy) && !existsSync(target)) {
      renameSync(legacy, target);
    }
    p.dataDirName = candidate;
    claimed.add(candidate);
    changed = true;
  }
  return changed;
}

/** lab.json 持久化结构：项目列表 + 激活项 + 每项目的星标相对路径集合 */
interface LabStore {
  projects: LabProject[];
  activeId: string | null;
  /** 项目 id → 加星标的相对路径数组 */
  starred: Record<string, string[]>;
}

export interface LabEntry {
  name: string;
  /** 相对工作区目录的路径（POSIX 风格 / 分隔，树展开时回传作 path） */
  path: string;
  kind: "file" | "dir";
  /** 文件字节大小（目录为 null） */
  size: number | null;
  modifiedAt: string;
  /** 是否加星标（lab_star_file 维护，按项目持久化） */
  starred: boolean;
}

export interface LabProject {
  id: string;
  /** 项目名（默认取目录名），侧边栏二级菜单展示用 */
  name: string;
  dir: string;
  /** 项目数据目录名（~/.holdwell/lab/ 下的子目录名，分配后持久化，恒稳定） */
  dataDirName?: string;
}

export interface LabProjectInfo extends LabProject {
  /** 目录是否仍存在（false = 被外部删除，需重新添加） */
  exists: boolean;
  /** 项目专属数据目录（~/.holdwell/lab/<id>/），恒存在；存放该项目相关的应用生成内容 */
  dataDir: string;
}

export interface LabFullState {
  projects: LabProjectInfo[];
  /** 当前激活项目 id；null = 无激活项目（UI 引导添加） */
  activeId: string | null;
}

// ---- 产物扫描：按扩展名分类，供实验室主页按类型展示 ----

export type ArtifactGroup = "markdown" | "html" | "image" | "video";

export interface LabArtifact {
  name: string;
  /** 相对工作区目录的路径 */
  path: string;
  group: ArtifactGroup;
  size: number;
  modifiedAt: string;
  /** 是否加星标（加星的排在最前） */
  starred: boolean;
}

const EXT_GROUPS: Record<string, ArtifactGroup> = {
  md: "markdown",
  markdown: "markdown",
  html: "html",
  htm: "html",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  avif: "image",
  bmp: "image",
  ico: "image",
  mp4: "video",
  mov: "video",
  webm: "video",
  m4v: "video",
  avi: "video",
  mkv: "video",
};

/** 扩展名 → MIME（lab_read_file / holdwell-lab 协议共用） */
export const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  m4v: "video/x-m4v",
  avi: "video/x-msvideo",
  mkv: "video/x-matroska",
  html: "text/html",
  htm: "text/html",
};

// 扫描范围约束：跳过噪音目录，深度与数量封顶防大目录拖垮
const SKIP_DIRS = new Set([
  "node_modules",
  "__pycache__",
  ".venv",
  "venv",
  "dist",
  "out",
  "build",
  ".trash",
]);
const MAX_DEPTH = 6;
const MAX_ARTIFACTS = 2000;

function loadRaw(): LabStore {
  const state = loadRawInner();
  // 补分配数据目录名（新项目/旧格式文件），有变更即写回，保证分配恒定
  if (allocateDataDirNames(state)) persist(state);
  return state;
}

function loadRawInner(): LabStore {
  if (!existsSync(FILE_PATH)) {
    return { projects: [], activeId: null, starred: {} };
  }
  try {
    const raw = JSON.parse(readFileSync(FILE_PATH, "utf8")) as {
      projects?: unknown;
      activeId?: unknown;
      dir?: unknown;
      starred?: unknown;
    };
    const starred: Record<string, string[]> = {};
    if (typeof raw.starred === "object" && raw.starred !== null) {
      for (const [id, paths] of Object.entries(raw.starred)) {
        if (Array.isArray(paths)) {
          const valid = paths.filter((p): p is string => typeof p === "string");
          if (valid.length > 0) starred[id] = valid;
        }
      }
    }
    if (Array.isArray(raw.projects)) {
      const projects = raw.projects
        .filter(
          (p): p is LabProject =>
            typeof p === "object" &&
            p !== null &&
            typeof (p as LabProject).id === "string" &&
            typeof (p as LabProject).name === "string" &&
            typeof (p as LabProject).dir === "string",
        )
        .map((p) =>
          typeof p.dataDirName === "string" && p.dataDirName !== ""
            ? { id: p.id, name: p.name, dir: p.dir, dataDirName: p.dataDirName }
            : { id: p.id, name: p.name, dir: p.dir },
        );
      const activeId =
        typeof raw.activeId === "string" &&
        projects.some((p) => p.id === raw.activeId)
          ? raw.activeId
          : (projects[0]?.id ?? null);
      return { projects, activeId, starred };
    }
    // 旧格式迁移：单目录 { dir } → 单项目列表（写回新格式）
    if (typeof raw.dir === "string" && raw.dir !== "") {
      const project: LabProject = {
        id: randomUUID(),
        name: basename(raw.dir),
        dir: raw.dir,
      };
      const next = { projects: [project], activeId: project.id, starred };
      persist(next);
      return next;
    }
    return { projects: [], activeId: null, starred };
  } catch (err) {
    const bak = `${FILE_PATH}.bak-${Date.now()}`;
    renameSync(FILE_PATH, bak);
    console.warn(`lab.json 解析失败，已备份到 ${bak}`, err);
    return { projects: [], activeId: null, starred: {} };
  }
}

function persist(state: LabStore): void {
  mkdirSync(join(homedir(), ".holdwell"), { recursive: true });
  const tmp = `${FILE_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
  renameSync(tmp, FILE_PATH);
}

function withExists(projects: LabProject[]): LabProjectInfo[] {
  // 顺带确保每个项目的数据目录存在（幂等，兜住旧项目/外部删目录的情况）
  return projects.map((p) => ({
    ...p,
    exists: existsSync(p.dir),
    dataDir: ensureDataDir(join(DATA_ROOT, p.dataDirName ?? p.id)),
  }));
}

export function getLabState(): LabFullState {
  const { projects, activeId } = loadRaw();
  return { projects: withExists(projects), activeId };
}

/** 原生目录选择对话框（macOS 对话框内可直接新建文件夹）；取消时状态不变 */
export async function pickLabDir(): Promise<LabFullState> {
  const win = BrowserWindow.getAllWindows()[0] ?? null;
  const result = await dialog.showOpenDialog(win, {
    title: "选择实验文件夹",
    buttonLabel: "选择文件夹",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) return getLabState();
  const dir = result.filePaths[0];
  const state = loadRaw();
  // 同一目录重复添加不产生重复项目，只切换激活
  const existing = state.projects.find((p) => p.dir === dir);
  if (existing) {
    state.activeId = existing.id;
  } else {
    const project: LabProject = { id: randomUUID(), name: basename(dir), dir };
    state.projects.push(project);
    state.activeId = project.id;
    allocateDataDirNames(state);
  }
  persist(state);
  return getLabState();
}

/** 切换激活的实验项目：后续路径类命令（lab_list_dir 等）默认作用于该项目 */
export function setLabActive(id: string): LabFullState {
  const state = loadRaw();
  if (!state.projects.some((p) => p.id === id)) {
    throw new Error(`实验项目不存在: ${id}（用 lab_get_dir 查看项目列表）`);
  }
  state.activeId = id;
  persist(state);
  return getLabState();
}

/** 解析路径类命令作用的项目与根目录：projectId 缺省时取激活项目 */
function resolveProject(projectId?: string): { project: LabProject; root: string } {
  const { projects, activeId } = loadRaw();
  const project = projectId
    ? projects.find((p) => p.id === projectId)
    : (projects.find((p) => p.id === activeId) ?? projects[0]);
  if (!project) {
    throw new Error(
      projectId
        ? `实验项目不存在: ${projectId}`
        : "尚未添加实验项目（用 lab_pick_dir 选择目录）",
    );
  }
  const root = resolve(project.dir);
  if (!existsSync(root)) {
    throw new Error(`实验项目目录不存在: ${root}`);
  }
  return { project, root };
}

/** 解析路径类命令作用的项目根目录（协议 handler 亦用） */
export function resolveRoot(projectId?: string): string {
  return resolveProject(projectId).root;
}

/** 列出项目目录（或其相对子目录）下的条目：目录在前，同类中加星在前、名称排序，跳过 .DS_Store */
export function listLabDir(
  relPath: string,
  projectId?: string,
): { entries: LabEntry[] } {
  const { project, root } = resolveProject(projectId);
  const starredSet = new Set(loadRaw().starred[project.id] ?? []);
  const abs = relPath === "" ? root : resolve(root, relPath);
  // 越界防护：解析后的绝对路径必须仍在工作区内（resolve 已消化 ../ 等写法）
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new Error("路径越出实验工作区目录");
  }

  let names: string[];
  try {
    names = readdirSync(abs);
  } catch (err) {
    throw new Error(`读取目录失败: ${abs}`, { cause: err });
  }

  const entries: LabEntry[] = [];
  for (const name of names) {
    if (name === ".DS_Store") continue;
    const rel = relPath === "" ? name : `${relPath.replaceAll("\\", "/")}/${name}`;
    try {
      const st = statSync(join(abs, name));
      entries.push({
        name,
        path: rel,
        kind: st.isDirectory() ? "dir" : "file",
        size: st.isDirectory() ? null : st.size,
        modifiedAt: st.mtime.toISOString(),
        starred: starredSet.has(rel),
      });
    } catch {
      // 失效符号链接/无权限条目：跳过，不让单条坏项拖垮整列
    }
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    if (a.starred !== b.starred) return a.starred ? -1 : 1;
    return a.name.localeCompare(b.name, "zh-Hans-CN");
  });
  return { entries };
}

/** 递归收集产物：跳过隐藏项与噪音目录，深度 6、上限 2000 个 */
function walkArtifacts(
  root: string,
  rel: string,
  depth: number,
  out: LabArtifact[],
  state: { truncated: boolean },
): void {
  let names: string[];
  try {
    names = readdirSync(join(root, rel));
  } catch {
    return; // 无权限/已消失的子目录：跳过
  }
  for (const name of names) {
    if (out.length >= MAX_ARTIFACTS) {
      state.truncated = true;
      return;
    }
    if (name.startsWith(".")) continue; // 隐藏文件/目录（含 .DS_Store、.git）
    const abs = join(root, rel, name);
    const relPath = rel === "" ? name : `${rel}/${name}`;
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(abs);
    } catch {
      continue; // 失效符号链接等：跳过
    }
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(name) || depth >= MAX_DEPTH) continue;
      walkArtifacts(root, relPath, depth + 1, out, state);
    } else if (st.isFile()) {
      const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
      const group = EXT_GROUPS[ext];
      if (!group) continue;
      out.push({
        name,
        path: relPath,
        group,
        size: st.size,
        modifiedAt: st.mtime.toISOString(),
        starred: false,
      });
    }
  }
}

/** 按类型列出项目全部产物：加星的排在最前，其余按修改时间倒序（最近在前） */
export function listLabArtifacts(projectId?: string): {
  artifacts: LabArtifact[];
  truncated: boolean;
} {
  const { project, root } = resolveProject(projectId);
  const starredSet = new Set(loadRaw().starred[project.id] ?? []);
  const out: LabArtifact[] = [];
  const state = { truncated: false };
  walkArtifacts(root, "", 0, out, state);
  for (const a of out) a.starred = starredSet.has(a.path);
  out.sort((a, b) => {
    if (a.starred !== b.starred) return a.starred ? -1 : 1;
    return b.modifiedAt.localeCompare(a.modifiedAt);
  });
  return { artifacts: out, truncated: state.truncated };
}

/** 切换（或强制设置 starred）文件/目录的星标：按项目持久化到 lab.json，
 *  lab_list_dir / lab_list_artifacts 返回条目带 starred 字段且加星的排在前面 */
export function toggleLabStar(
  relPath: string,
  starred?: boolean,
  projectId?: string,
): { path: string; starred: boolean } {
  if (relPath === "") throw new Error("不能对项目根目录加星标");
  const { project, root } = resolveProject(projectId);
  const abs = resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new Error("路径越出实验工作区目录");
  }
  if (!existsSync(abs)) throw new Error(`文件不存在: ${relPath}`);

  const state = loadRaw();
  const set = new Set(state.starred[project.id] ?? []);
  const next = starred ?? !set.has(relPath);
  if (next) set.add(relPath);
  else set.delete(relPath);
  if (set.size > 0) state.starred[project.id] = [...set];
  else delete state.starred[project.id];
  persist(state);
  return { path: relPath, starred: next };
}

// ---- 实验日志：按项目存于项目数据目录（logs.json 索引 + logs/<日志id>/log.md 正文） ----
// 每篇日志一个独立文件夹（logs/<日志id>/），markdown 与其引用的图片等资源同目录存放

export interface LabLogMeta {
  id: string;
  title: string;
  /** 实验日期 YYYY-MM-DD（同一实验日可多篇） */
  date: string;
  createdAt: string;
  updatedAt: string;
}

function logIndexPath(projectId?: string): string {
  const { project } = resolveProject(projectId);
  const dataDir = ensureDataDir(join(DATA_ROOT, project.dataDirName ?? project.id));
  return join(dataDir, "logs.json");
}

function loadLogIndex(indexPath: string): LabLogMeta[] {
  if (!existsSync(indexPath)) return [];
  try {
    const raw = JSON.parse(readFileSync(indexPath, "utf8")) as { logs?: unknown };
    if (!Array.isArray(raw.logs)) return [];
    return raw.logs.filter(
      (l): l is LabLogMeta =>
        typeof l === "object" &&
        l !== null &&
        typeof (l as LabLogMeta).id === "string" &&
        typeof (l as LabLogMeta).title === "string",
    );
  } catch {
    return []; // 索引损坏按空处理：正文文件仍在，重写日志即恢复
  }
}

function saveLogIndex(indexPath: string, logs: LabLogMeta[]): void {
  const tmp = `${indexPath}.tmp`;
  writeFileSync(tmp, JSON.stringify({ logs }, null, 2) + "\n");
  renameSync(tmp, indexPath);
}

/** 日志排序：实验日期倒序，同日按更新时间倒序（最近在前） */
function sortLogs(logs: LabLogMeta[]): LabLogMeta[] {
  return logs.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

/** 本地时区今天，YYYY-MM-DD */
function todayLocal(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function listLabLogs(projectId?: string): { logs: LabLogMeta[] } {
  return { logs: sortLogs(loadLogIndex(logIndexPath(projectId))) };
}

/** 数据目录下 logs 根目录 */
function logsRootDir(dataDir: string): string {
  return join(dataDir, "logs");
}

/** 某篇日志的资源目录（正文 log.md 与图片等同目录）；旧扁平 <id>.md 布局自动迁入 */
function logAssetDir(dataDir: string, logId: string): string {
  const dir = join(logsRootDir(dataDir), logId);
  const flat = join(logsRootDir(dataDir), `${logId}.md`);
  if (existsSync(flat) && !existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    renameSync(flat, join(dir, "log.md"));
  }
  return dir;
}

/** 解析某篇日志的资源目录绝对路径（供文件服务给日志正文引用的图片等）；
 *  logId 必须存在于该项目日志索引，防路径注入 */
export function resolveLogAssetDir(projectId: string, logId: string): string {
  const { project } = resolveProject(projectId);
  const dataDir = ensureDataDir(join(DATA_ROOT, project.dataDirName ?? project.id));
  if (!loadLogIndex(join(dataDir, "logs.json")).some((l) => l.id === logId)) {
    throw new Error(`实验日志不存在: ${logId}`);
  }
  return ensureDataDir(logAssetDir(dataDir, logId));
}

export function readLabLog(
  logId: string,
  projectId?: string,
): { log: LabLogMeta; content: string } {
  const indexPath = logIndexPath(projectId);
  const log = loadLogIndex(indexPath).find((l) => l.id === logId);
  if (!log) {
    throw new Error(`实验日志不存在: ${logId}（用 lab_list_logs 查看日志列表）`);
  }
  const bodyPath = join(logAssetDir(dirname(indexPath), log.id), "log.md");
  const content = existsSync(bodyPath) ? readFileSync(bodyPath, "utf8") : "";
  return { log, content };
}

/** 创建（logId 缺省）或更新实验日志：正文为 markdown，按项目持久化；
 *  agent 汇总当日改动与产物后调用，同一实验日已有日志时传其 logId 更新 */
export function writeLabLog(
  input: { title: string; content: string; date?: string; logId?: string },
  projectId?: string,
): { log: LabLogMeta } {
  const indexPath = logIndexPath(projectId);
  const logs = loadLogIndex(indexPath);
  const now = new Date().toISOString();
  const date = input.date ?? todayLocal();
  let meta: LabLogMeta;
  if (input.logId) {
    const existing = logs.find((l) => l.id === input.logId);
    if (!existing) {
      throw new Error(`实验日志不存在: ${input.logId}（用 lab_list_logs 查看）`);
    }
    existing.title = input.title;
    existing.date = date;
    existing.updatedAt = now;
    meta = existing;
  } else {
    meta = {
      id: randomUUID(),
      title: input.title,
      date,
      createdAt: now,
      updatedAt: now,
    };
    logs.push(meta);
  }
  const assetDir = ensureDataDir(
    logAssetDir(dirname(indexPath), meta.id),
  );
  writeFileSync(join(assetDir, "log.md"), input.content);
  saveLogIndex(indexPath, sortLogs(logs));
  return { log: meta };
}

/** 用系统默认应用打开项目内的产物文件（路径限制在项目内、仅限文件） */
export async function openLabFile(
  relPath: string,
  projectId?: string,
): Promise<{ opened: boolean }> {
  const root = resolveRoot(projectId);
  const abs = resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new Error("路径越出实验工作区目录");
  }
  const st = statSync(abs); // 不存在时抛错
  if (!st.isFile()) throw new Error("只能打开文件，不能打开目录");
  const err = await shell.openPath(abs);
  if (err) throw new Error(err);
  return { opened: true };
}

/** 在 Finder 中显示项目内的文件/目录并选中（shell.showItemInFolder） */
export function revealLabFile(
  relPath: string,
  projectId?: string,
): { revealed: boolean } {
  const root = resolveRoot(projectId);
  const abs = resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new Error("路径越出实验工作区目录");
  }
  if (!existsSync(abs)) throw new Error(`文件不存在: ${relPath}`);
  shell.showItemInFolder(abs);
  return { revealed: true };
}

// ---- 文件读取（侧栏预览标签页） ----

export interface LabFileContent {
  name: string;
  /** utf8 = 文本内容；base64 = 二进制（data URL 拼装用） */
  encoding: "utf8" | "base64";
  /** base64 时为对应 MIME 类型，text 时为 "text/plain" */
  mime: string;
  content: string;
  /** 原始字节大小 */
  size: number;
  /** 超过上限被截断（文本按字符数、二进制按字节） */
  truncated: boolean;
}

const TEXT_MAX_CHARS = 400_000;
const BINARY_MAX_BYTES = 20 * 1024 * 1024;

/** 读取项目内文件供 UI 预览：文本（含 \0 判定二进制）返回 utf8，二进制返回 base64；
 *  各自封顶（文本 40 万字符、二进制 20MB），超限截断并标记 */
export function readLabFile(
  relPath: string,
  projectId?: string,
): LabFileContent {
  const root = resolveRoot(projectId);
  const abs = resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + sep)) {
    throw new Error("路径越出实验工作区目录");
  }
  const st = statSync(abs); // 不存在时抛错
  if (!st.isFile()) throw new Error("只能读取文件，不能读取目录");

  const ext = abs.slice(abs.lastIndexOf(".") + 1).toLowerCase();
  const mime = MIME_BY_EXT[ext] ?? "text/plain";
  const buf = readFileSync(abs);
  const name = basename(abs);

  // 二进制判定：文本文件不含 NUL；SVG 等文本型 MIME 也按文本走
  const isBinary =
    !mime.startsWith("text/") &&
    mime !== "image/svg+xml" &&
    buf.subarray(0, 8000).includes(0);
  if (isBinary) {
    if (buf.length > BINARY_MAX_BYTES) {
      throw new Error(
        `文件过大（${(buf.length / 1024 / 1024).toFixed(1)} MB），预览上限 20 MB`,
      );
    }
    return {
      name,
      encoding: "base64",
      mime,
      content: buf.toString("base64"),
      size: buf.length,
      truncated: false,
    };
  }
  const text = buf.toString("utf8");
  return {
    name,
    encoding: "utf8",
    mime: "text/plain",
    content: text.slice(0, TEXT_MAX_CHARS),
    size: buf.length,
    truncated: text.length > TEXT_MAX_CHARS,
  };
}
