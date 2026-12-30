/** 实验室功能类型：与主进程 lab.ts 的 LabEntry / LabProject / LabFullState 对齐 */

/** 工作区目录下的一条文件/文件夹 */
export interface LabEntry {
  name: string;
  /** 相对工作区目录的路径（POSIX 风格 / 分隔，树展开时回传作 path） */
  path: string;
  kind: "file" | "dir";
  /** 文件字节大小（目录为 null） */
  size: number | null;
  modifiedAt: string;
  /** 是否加星标（加星的排在同类最前） */
  starred: boolean;
}

/** 实验项目：一个用户选择的目录即一个项目 */
export interface LabProjectInfo {
  id: string;
  /** 项目名（默认取目录名），侧边栏二级菜单展示用 */
  name: string;
  dir: string;
  /** 目录是否仍存在（false = 被外部删除） */
  exists: boolean;
  /** 项目专属数据目录（~/.holdwell/lab/<项目名>/，主进程保证存在） */
  dataDir: string;
}

/** 实验室整体状态：项目列表 + 激活项目 id（null = 无激活项目） */
export interface LabFullState {
  projects: LabProjectInfo[];
  activeId: string | null;
  /** 本地媒体预览服务基址（含 token，主进程 lab_get_dir 附带）；null = 未就绪 */
  previewOrigin: string | null;
}

/** 产物类型分组（与主进程 lab.ts 的 ArtifactGroup 对齐） */
export type ArtifactGroup = "markdown" | "html" | "image" | "video";

/** 工作区内的一件产物（加星的排在最前，其余修改时间倒序返回） */
export interface LabArtifact {
  name: string;
  /** 相对工作区目录的路径 */
  path: string;
  group: ArtifactGroup;
  size: number;
  modifiedAt: string;
  /** 是否加星标 */
  starred: boolean;
}

/** 实验日志元数据（与主进程 lab.ts 的 LabLogMeta 对齐；正文经 lab_read_log 取） */
export interface LabLogMeta {
  id: string;
  title: string;
  /** 实验日期 YYYY-MM-DD */
  date: string;
  createdAt: string;
  updatedAt: string;
}

// ---- 侧栏预览标签页 ----

/** 预览分组：产物四类 + 其余文件按文本预览 + 实验日志（path 为 log:<logId>） */
export type TabGroup = ArtifactGroup | "text" | "log";

/** 侧栏打开的一个预览标签 */
export interface PreviewTab {
  /** 相对项目目录的路径（标签 id） */
  path: string;
  name: string;
  group: TabGroup;
}

/** lab_read_file 返回的文件内容（与主进程 LabFileContent 对齐） */
export interface LabFileContent {
  name: string;
  encoding: "utf8" | "base64";
  mime: string;
  content: string;
  size: number;
  truncated: boolean;
}

const TAB_EXT_GROUPS: Record<string, ArtifactGroup> = {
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

/** 按扩展名推断预览分组（与主进程 EXT_GROUPS 同表；未知扩展名按文本） */
export function tabGroupForFile(name: string): TabGroup {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return TAB_EXT_GROUPS[ext] ?? "text";
}
