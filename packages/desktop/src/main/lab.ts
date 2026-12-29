/**
 * 实验室：用户自选的实验项目（系统文件夹）集合。
 * 目录经原生对话框选择（macOS 对话框内可直接新建），每个目录即一个"项目"，
 * 持久化 ~/.holdwell/lab.json：{ projects: [{id,name,dir}], activeId }，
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
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { BrowserWindow, dialog, shell } from "electron";

const FILE_PATH = join(homedir(), ".holdwell", "lab.json");

export interface LabEntry {
  name: string;
  /** 相对工作区目录的路径（POSIX 风格 / 分隔，树展开时回传作 path） */
  path: string;
  kind: "file" | "dir";
  /** 文件字节大小（目录为 null） */
  size: number | null;
  modifiedAt: string;
}

export interface LabProject {
  id: string;
  /** 项目名（默认取目录名），侧边栏二级菜单展示用 */
  name: string;
  dir: string;
}

export interface LabProjectInfo extends LabProject {
  /** 目录是否仍存在（false = 被外部删除，需重新添加） */
  exists: boolean;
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

function loadRaw(): { projects: LabProject[]; activeId: string | null } {
  if (!existsSync(FILE_PATH)) return { projects: [], activeId: null };
  try {
    const raw = JSON.parse(readFileSync(FILE_PATH, "utf8")) as {
      projects?: unknown;
      activeId?: unknown;
      dir?: unknown;
    };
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
        .map(({ id, name, dir }) => ({ id, name, dir }));
      const activeId =
        typeof raw.activeId === "string" &&
        projects.some((p) => p.id === raw.activeId)
          ? raw.activeId
          : (projects[0]?.id ?? null);
      return { projects, activeId };
    }
    // 旧格式迁移：单目录 { dir } → 单项目列表（写回新格式）
    if (typeof raw.dir === "string" && raw.dir !== "") {
      const project: LabProject = {
        id: randomUUID(),
        name: basename(raw.dir),
        dir: raw.dir,
      };
      const next = { projects: [project], activeId: project.id };
      persist(next);
      return next;
    }
    return { projects: [], activeId: null };
  } catch (err) {
    const bak = `${FILE_PATH}.bak-${Date.now()}`;
    renameSync(FILE_PATH, bak);
    console.warn(`lab.json 解析失败，已备份到 ${bak}`, err);
    return { projects: [], activeId: null };
  }
}

function persist(state: { projects: LabProject[]; activeId: string | null }): void {
  mkdirSync(join(homedir(), ".holdwell"), { recursive: true });
  const tmp = `${FILE_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
  renameSync(tmp, FILE_PATH);
}

function withExists(projects: LabProject[]): LabProjectInfo[] {
  return projects.map((p) => ({ ...p, exists: existsSync(p.dir) }));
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

/** 解析路径类命令作用的项目根目录：projectId 缺省时取激活项目（协议 handler 亦用） */
export function resolveRoot(projectId?: string): string {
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
  return root;
}

/** 列出项目目录（或其相对子目录）下的条目：目录在前、名称排序，跳过 .DS_Store */
export function listLabDir(
  relPath: string,
  projectId?: string,
): { entries: LabEntry[] } {
  const root = resolveRoot(projectId);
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
      });
    } catch {
      // 失效符号链接/无权限条目：跳过，不让单条坏项拖垮整列
    }
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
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
      });
    }
  }
}

/** 按类型列出项目全部产物，按修改时间倒序（最近在前） */
export function listLabArtifacts(projectId?: string): {
  artifacts: LabArtifact[];
  truncated: boolean;
} {
  const root = resolveRoot(projectId);
  const out: LabArtifact[] = [];
  const state = { truncated: false };
  walkArtifacts(root, "", 0, out, state);
  out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return { artifacts: out, truncated: state.truncated };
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
