import { useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  FlaskConicalIcon,
  FolderOpenIcon,
  FolderTreeIcon,
  ScrollTextIcon,
  SquarePaddingRightIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@holdwell/ui/components/empty";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@holdwell/ui/components/tooltip";

import { HeaderActions } from "../../layouts/main-layout";
import { ArtifactBoard } from "./artifact-board";
import { FilePreview } from "./file-preview";
import { FileTree } from "./file-tree";
import { LogDetail, LogPanel, writeLogPrompt } from "./log-panel";
import { useLabStore } from "./lab-store";
import {
  tabGroupForFile,
  type LabLogMeta,
  type LabProjectInfo,
  type PreviewTab,
} from "./types";

/**
 * 实验室：用户自选的系统文件夹作为实验项目（每个添加的目录即一个项目，
 * 展示在左侧实验室二级菜单）。无项目时展示空状态引导（shadcn Empty，
 * 与其他页面统一）；激活目录被外部删除时提示，可另添加新目录；
 * 其余进入工作区，右上角按钮开关右侧文件树侧栏。
 */
export function LabView() {
  const { state, active, addProject } = useLabStore();
  // 文件侧栏默认展开（Claude Code Desktop 式），顶栏按钮可关
  const [panelOpen, setPanelOpen] = useState(true);

  if (state === null) return null;
  if (state.projects.length === 0) {
    return <LabOnboarding onPick={addProject} />;
  }
  if (active === null || !active.exists) {
    return <LabMissingDir project={active} onPick={addProject} />;
  }
  return (
    <LabWorkspace
      key={active.id}
      project={active}
      panelOpen={panelOpen}
      onTogglePanel={() => setPanelOpen((o) => !o)}
    />
  );
}

/** 首次引导：与其他页面空状态统一的 shadcn Empty 结构 */
function LabOnboarding({ onPick }: { onPick: () => void }) {
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FlaskConicalIcon />
        </EmptyMedia>
        <EmptyTitle>添加第一个实验项目</EmptyTitle>
        <EmptyDescription>选择一个文件夹作为实验工作区</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={onPick}>
          <FolderOpenIcon />
          添加文件夹
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** 激活项目的目录被外部删除：给出目录路径，引导添加新目录 */
function LabMissingDir({
  project,
  onPick,
}: {
  project: LabProjectInfo | null;
  onPick: () => void;
}) {
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FlaskConicalIcon />
        </EmptyMedia>
        <EmptyTitle>实验项目目录已不存在</EmptyTitle>
        {project !== null ? (
          <EmptyDescription>
            <span className="text-destructive">目录：{project.dir}</span>
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={onPick}>
          <FolderOpenIcon />
          添加文件夹
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/**
 * 工作区 + 右侧文件侧栏。
 * 侧栏与左侧 Sidebar 同构：独立 fixed 全高面板（不在内容区内）、自带两行
 * header（拖拽行含收起钮 / 项目名行）、offcanvas 滑入滑出（transition-[right]
 * duration-200 ease-linear，与 shadcn Sidebar 数据侧栏同款动效）；图标成对镜像
 * 左侧（收起 SquarePaddingRight ↔ 展开 PanelRight，左侧为 SquarePaddingLeft）。
 */
/** 文件侧栏宽度档位：拖拽钳制范围与默认值（= w-64）；上限取窗口宽一半——
 * 拖到极限时内容区与侧栏各占一半 */
const PANEL_MIN_W = 240;
const panelMaxW = (): number =>
  Math.max(PANEL_MIN_W, Math.floor(window.innerWidth / 2));
const PANEL_DEFAULT_W = 480;

function LabWorkspace({
  project,
  panelOpen,
  onTogglePanel,
}: {
  project: LabProjectInfo;
  panelOpen: boolean;
  onTogglePanel: () => void;
}) {
  const { state } = useLabStore();
  // 本地媒体预览服务基址（127.0.0.1 + token，lab_get_dir 附带）
  const previewOrigin = state?.previewOrigin ?? null;
  // 侧栏宽度：拖左缘手柄调整（仅内存态，重开应用回默认）
  const [panelWidth, setPanelWidth] = useState(PANEL_DEFAULT_W);
  // 拖拽中：关闭面板 right / 内容 margin 的过渡动画，跟手不滞后
  const [resizing, setResizing] = useState(false);
  // 侧栏内容模式：文件树/预览 or 实验日志（header 日志钮切换）
  const [mode, setMode] = useState<"files" | "logs">("files");

  // 侧栏预览标签页：activeTabPath 为 null = 文件树视图
  const [tabs, setTabs] = useState<PreviewTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const activeTab = tabs.find((t) => t.path === activeTabPath) ?? null;

  const openFile = (file: { path: string; name: string }): void => {
    setMode("files");
    setTabs((prev) =>
      prev.some((t) => t.path === file.path)
        ? prev
        : [...prev, { ...file, group: tabGroupForFile(file.name) }],
    );
    setActiveTabPath(file.path);
    // 侧栏收起时点产物卡片：自动展开侧栏展示预览（LabView 把开合提升到了上层）
    if (!panelOpen) onTogglePanel();
  };

  /** 点日志列表条目：日志也开成侧栏标签页（path = log:<logId>），与文件标签同轨 */
  const openLog = (log: LabLogMeta): void => {
    const path = `log:${log.id}`;
    setTabs((prev) =>
      prev.some((t) => t.path === path)
        ? prev
        : [...prev, { path, name: log.title, group: "log" }],
    );
    setActiveTabPath(path);
  };
  const closeTab = (path: string): void => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.path === path);
      const next = prev.filter((t) => t.path !== path);
      // 关掉的是激活标签：激活相邻右标签（最右时取新末尾），无标签回文件树
      if (activeTabPath === path) {
        setActiveTabPath(
          next.length > 0 ? next[Math.min(idx, next.length - 1)].path : null,
        );
      }
      return next;
    });
  };

  // 用 window 级 pointermove/up 监听而非 setPointerCapture——拖出手柄后
  // 事件仍可靠送达，指针释放即解绑
  const startResize = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setResizing(true);
    const onMove = (ev: PointerEvent): void => {
      // 光标到窗口右缘的距离即目标宽度（面板贴右缘）
      setPanelWidth(
        Math.min(
          panelMaxW(),
          Math.max(PANEL_MIN_W, Math.round(window.innerWidth - ev.clientX)),
        ),
      );
    };
    const onUp = (): void => {
      setResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // 标签条横向滚动：垂直滚轮映射为横向（触控板横扫本身即原生滚动）。
  // 整条容器 app-no-drag——app-drag 区域内滚轮会被窗口拖拽判定吞掉
  // （滑动不顺、滑不到头的根因）；拖拽仍在条外区域与行2 可用
  const onTabStripWheel = (e: React.WheelEvent<HTMLDivElement>): void => {
    if (e.deltaY !== 0) e.currentTarget.scrollLeft += e.deltaY;
  };

  return (
    // 挤占式：面板 fixed 全高不动，内容区用 margin-right 让出侧栏宽度。
    // 拖拽中两侧都关过渡（width/margin 逐帧更新，动画会造成滞后拖影），
    // 开合切换时保留 200ms 过渡与侧栏动画一致
    <div
      className={`h-full select-none ${
        resizing
          ? "transition-none"
          : "transition-[margin] duration-200 ease-linear"
      }`}
      style={{ marginRight: panelOpen ? panelWidth : 0 }}
    >
      {/* header 左槽：项目名，title 悬浮看完整路径；
          ml-2 让标题与左侧图标（左侧栏收起态的展开钮）留出间距 */}
      <HeaderActions side="left">
        <span
          className="ml-2 text-sm font-bold leading-5 text-foreground/90"
          title={project.dir}
        >
          {project.name}
        </span>
      </HeaderActions>

      {/* 展开钮与日志钮：镜像左侧栏——两者都在面板自身 header 内时
          （面板展开），全局 header 右缘不显示（左侧为 SidebarTrigger）；
          面板收起时全局 header 右缘为 [实验日志] [展开侧栏] */}
      {!panelOpen ? (
        <HeaderActions side="right">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="实验日志"
                  onClick={() => {
                    setMode("logs");
                    onTogglePanel();
                  }}
                  className="text-muted-foreground"
                >
                  <ScrollTextIcon />
                </Button>
              }
            />
            <TooltipContent side="bottom">实验日志</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="打开文件侧栏"
                  onClick={onTogglePanel}
                  className="text-muted-foreground"
                >
                  <SquarePaddingRightIcon />
                </Button>
              }
            />
            <TooltipContent side="bottom">打开文件侧栏</TooltipContent>
          </Tooltip>
        </HeaderActions>
      ) : null}

      <div className="h-full">
        {/* 主内容：按类型分类展示工作区产物（md/html/图片/视频），点卡片开预览标签 */}
        <ArtifactBoard
          key={project.dir}
          dir={project.dir}
          onOpenFile={openFile}
        />
      </div>

      {/* key = dir：更换工作区后重挂，缓存与展开态归零。
          宽度走内联样式：拖拽调宽与 offcanvas 共用 right 过渡，拖拽中关过渡 */}
      <aside
        data-state={panelOpen ? "open" : "closed"}
        className={`fixed inset-y-0 z-10 flex h-svh flex-col border-l border-border bg-background ease-linear ${
          resizing ? "transition-none" : "transition-[right] duration-200"
        }`}
        style={{ width: panelWidth, right: panelOpen ? 0 : -panelWidth }}
      >
        {/* 拖拽调宽手柄：盖住左边框 ±6px；双击恢复默认宽 */}
        <div
          aria-label="调整文件侧栏宽度"
          className="app-no-drag absolute inset-y-0 -left-1.5 z-20 w-3 cursor-ew-resize"
          onPointerDown={startResize}
          onDoubleClick={() => setPanelWidth(PANEL_DEFAULT_W)}
        />
        {/* 行1（56px titlebar）：左侧视图切换（文件列表/实验日志）+ 预览标签
            （files 模式且有标签时出现），右侧收起钮；整条可拖拽，按钮均为 app-no-drag */}
        <div className="app-drag flex h-14 shrink-0 items-center border-b border-border pr-2.5">
          {tabs.length > 0 || mode === "logs" ? (
            <div
              className="no-scrollbar app-no-drag flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-contain px-2.5"
              onWheel={onTabStripWheel}
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="查看文件列表"
                      className={`app-no-drag ${
                        mode === "files" && activeTab === null
                          ? "bg-sidebar-accent"
                          : "text-muted-foreground"
                      }`}
                      onClick={() => {
                        setMode("files");
                        setActiveTabPath(null);
                      }}
                    >
                      <FolderTreeIcon />
                    </Button>
                  }
                />
                <TooltipContent side="bottom">文件列表</TooltipContent>
              </Tooltip>
              {tabs.map((t) => (
                <div
                  key={t.path}
                  role="tab"
                  aria-selected={t.path === activeTabPath}
                  tabIndex={0}
                  onClick={() => setActiveTabPath(t.path)}
                  className={`app-no-drag flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-xs ${
                    t.path === activeTabPath
                      ? "bg-sidebar-accent text-foreground"
                      : "text-muted-foreground hover:bg-sidebar-accent/60"
                  }`}
                >
                  <span className="max-w-28 truncate">{t.name}</span>
                  <button
                    type="button"
                    aria-label={`关闭 ${t.name}`}
                    className="rounded-sm p-0.5 hover:bg-foreground/10"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.path);
                    }}
                  >
                    <XIcon className="size-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="ml-auto flex items-center gap-1">
            {/* 日志钮：收起钮左侧（展开时入口随面板走，与展开/收起钮镜像同款） */}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="实验日志"
                    className={`app-no-drag ${
                      mode === "logs"
                        ? "bg-sidebar-accent"
                        : "text-muted-foreground"
                    }`}
                    onClick={() => {
                      setMode("logs");
                      setActiveTabPath(null);
                    }}
                  >
                    <ScrollTextIcon />
                  </Button>
                }
              />
              <TooltipContent side="bottom">实验日志</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="收起文件侧栏"
                    onClick={onTogglePanel}
                    className="app-no-drag text-muted-foreground"
                  >
                    <SquarePaddingRightIcon />
                  </Button>
                }
              />
              <TooltipContent side="bottom">收起文件侧栏</TooltipContent>
            </Tooltip>
          </div>
        </div>
        {/* 行2：项目名（镜像左侧栏的应用名行，14px/700），路径悬停可见；
            日志模式由 LogPanel 自带标题行 */}
        {mode === "files" && activeTab === null ? (
          <div className="app-drag px-4 pt-3 pb-1">
            <div
              className="truncate text-sm font-bold leading-5 text-foreground/90"
              title={project.dir}
            >
              {project.name}
            </div>
          </div>
        ) : null}
        {/* 预览/文件树/日志是阅读面：放开文本选择（外层 select-none 只为防拖拽误选）；
            有激活标签一律显示标签内容（日志标签 = LogDetail），无标签按模式分流 */}
        <div className="min-h-0 flex-1 select-text">
          {activeTab !== null ? (
            activeTab.group === "log" ? (
              <LogDetail
                key={activeTab.path}
                logId={activeTab.path.slice("log:".length)}
                projectId={project.id}
                previewOrigin={previewOrigin}
              />
            ) : (
              <FilePreview
                key={activeTab.path}
                tab={activeTab}
                projectId={project.id}
                previewOrigin={previewOrigin}
              />
            )
          ) : mode === "logs" ? (
            <LogPanel
              key={project.id}
              promptText={writeLogPrompt(project)}
              onOpen={openLog}
            />
          ) : (
            <FileTree
              key={project.dir}
              rootDir={project.dir}
              onFileOpen={openFile}
            />
          )}
        </div>
      </aside>
    </div>
  );
}
