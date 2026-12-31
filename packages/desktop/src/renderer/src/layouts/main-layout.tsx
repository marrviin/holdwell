import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { SquarePaddingLeftIcon } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@holdwell/ui/components/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@holdwell/ui/components/tooltip";
import { TooltipProvider } from "@holdwell/ui/components/tooltip";
import { ShortcutKbd } from "../components/shortcut-kbd";
import { handleListKeyDown } from "@/hooks/use-list-keyboard";

export interface MainLayoutProps {
  /** 应用名，展示在 sidebar 顶部与内容区头 */
  title?: string;
  /** 应用版本号，展示在 sidebar 顶部名称旁 */
  version?: string;
  /** 侧边栏主体内容（菜单组等）。布局只管骨架，业务导航由调用方注入 */
  sidebar?: ReactNode;
  /** 侧边栏底部内容 */
  sidebarFooter?: ReactNode;
  /** 自定义 sidebar 顶部 header（整体替换默认的应用名两行结构） */
  sidebarHeader?: ReactNode;
  /** sidebar 是否可整体收起；false = 固定显示（无收起/展开按钮），适用于设置等工具窗口 */
  collapsible?: boolean;
  /** sidebar 宽度（CSS 长度），默认 16rem；工具窗口可调窄（如设置窗口 13.5rem） */
  sidebarWidth?: string;
  /** 内容区顶部：global = 布局渲染一条全宽拖拽 header（两端带页面槽位，
   *  经 HeaderActions 填充）；none = 布局不出 header，页面自持
   *  各列独立 header（WorkBuddy 式多列工作区，如数据源）。 */
  headerMode?: "global" | "none";
  /** 内容区 header 底部是否显示分隔线，默认 true（设置等工具窗口可关闭） */
  headerBorder?: boolean;
  children: ReactNode;
}

// macOS 无边框窗口下红绿灯叠在窗口左上角；快捷键提示文案随平台
const IS_MAC =
  typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");

// ---- 页面级 header 槽位：页面把内容放进顶部 header 的左/右缘 ----

interface HeaderSlots {
  left: HTMLDivElement | null;
  right: HTMLDivElement | null;
}
const HeaderSlotsContext = createContext<HeaderSlots>({
  left: null,
  right: null,
});

/** 页面级内容放进顶部 header（portal 到布局预留的挂载点）。容器 app-no-drag，
 *  内部控件可正常点击；header 不存在（headerMode="none" 的页面）时什么都不渲染。
 *  注意：槽位在拖拽区内，不要放 tooltip 等 hover 弹层。 */
export function HeaderActions({
  side,
  children,
}: {
  side: "left" | "right";
  children: ReactNode;
}) {
  const slots = useContext(HeaderSlotsContext);
  const target = side === "left" ? slots.left : slots.right;
  return target ? createPortal(children, target) : null;
}

/** 容器（overflow:hidden）上可能残留程序化滚动，收起前复位，避免内容左移越过红绿灯 */
function resetSidebarScroll() {
  document
    .querySelector('[data-slot="sidebar-container"]')
    ?.scrollTo({ left: 0 });
}

/** 整体收起/展开 sidebar 的按钮，必须在 SidebarProvider 内渲染。
 *  位于 sidebar 顶部行右端（对齐 WorkBuddy 的 actions 右对齐）。 */
function SidebarCollapseButton() {
  const { toggleSidebar } = useSidebar();

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="收起侧边栏"
            onClick={() => {
              resetSidebarScroll();
              toggleSidebar();
            }}
            className="app-no-drag text-muted-foreground"
          >
            <SquarePaddingLeftIcon />
          </Button>
        }
      />
      <TooltipContent side="bottom">
        收起侧边栏
        <ShortcutKbd accelerator={IS_MAC ? "CmdOrCtrl+B" : "Ctrl+B"} />
      </TooltipContent>
    </Tooltip>
  );
}

/** 右侧内容区：global 模式下顶部渲染一条全宽拖拽 header（收起态含展开按钮），
 *  两端带页面槽位（HeaderActions portal 目标）；none 模式不出 header，
 *  由页面渲染各列独立的 header（含拖拽区）。 */
function MainLayoutInset({
  children,
  fixedSidebar,
  headerMode = "global",
  headerBorder = true,
  mountLeft,
  mountRight,
}: {
  children: ReactNode;
  fixedSidebar?: boolean;
  headerMode?: "global" | "none";
  headerBorder?: boolean;
  /** 稳定的 ref 回调（identity 不随渲染变化，否则 ref 反复重挂导致 setState 循环） */
  mountLeft: (el: HTMLDivElement | null) => void;
  mountRight: (el: HTMLDivElement | null) => void;
}) {
  const { state } = useSidebar();
  const headerLeftPad =
    state === "collapsed" ? "pl-[calc(var(--mac-safe)+16px)]" : "pl-4";
  const slots = (
    <>
      <div
        ref={mountLeft}
        className="app-no-drag flex min-w-0 items-center gap-1"
      />
      <div
        ref={mountRight}
        className="app-no-drag ml-auto flex items-center gap-1"
      />
    </>
  );

  const header = (() => {
    if (headerMode === "none") return null;
    if (fixedSidebar) {
      return (
        <header
          className={`app-drag flex h-12 shrink-0 items-center pr-2.5 ${headerBorder ? "border-b border-border" : ""}`}
        >
          {slots}
        </header>
      );
    }
    const collapsed = state === "collapsed";
    return (
      <header
        className={`app-drag flex h-14 shrink-0 items-center transition-[padding-left] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${headerBorder ? "border-b border-border" : ""} ${headerLeftPad} ${
          collapsed ? "pr-4" : "pr-2.5"
        }`}
      >
        {/* 展开按钮常驻挂载，展开态收窄到 0 宽并淡出（与 sidebar 宽度动画同曲线）：
            若按状态卸载按钮，标题会先左跳（失去按钮占位）再右滑，观感上
            从红绿灯下方钻出；常驻 + 收窄让标题全程单调右移，不回撤 */}
        <span
          className={`shrink-0 overflow-hidden transition-[width,opacity] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
            collapsed ? "w-8 opacity-100" : "w-0 opacity-0"
          }`}
        >
          <SidebarTrigger
            className="app-no-drag"
            tabIndex={collapsed ? 0 : -1}
            onClick={resetSidebarScroll}
            aria-label="展开侧边栏"
          />
        </span>
        {slots}
      </header>
    );
  })();

  return (
    <SidebarInset>
      {header}
      <main className="flex-1 overflow-hidden">{children}</main>
    </SidebarInset>
  );
}

/**
 * 默认布局：左侧 sidebar（可整体收起，WorkBuddy 式）+ 右侧内容区。
 * 其他布局也放在本目录（layouts/）下，应用在入口处选择。
 */
export function MainLayout({
  title = "HoldWell",
  version,
  sidebar,
  sidebarFooter,
  sidebarHeader,
  collapsible = true,
  sidebarWidth,
  headerMode = "global",
  headerBorder = true,
  children,
}: MainLayoutProps) {
  // header 两端的页面槽位元素；ref 回调必须稳定（不能每次渲染新建，否则
  // ref 反复 detach→attach 会触发 setState 无限循环）
  const [headerSlots, setHeaderSlots] = useState<HeaderSlots>({
    left: null,
    right: null,
  });
  const mountLeft = useCallback(
    (el: HTMLDivElement | null) => {
      setHeaderSlots((prev) =>
        prev.left === el ? prev : { ...prev, left: el },
      );
    },
    [],
  );
  const mountRight = useCallback(
    (el: HTMLDivElement | null) => {
      setHeaderSlots((prev) =>
        prev.right === el ? prev : { ...prev, right: el },
      );
    },
    [],
  );

  return (
    // hover 400ms 后才显示 tooltip，避免扫过即弹（对齐 WorkBuddy 的节流习惯）
    <TooltipProvider delay={400}>
      <HeaderSlotsContext.Provider value={headerSlots}>
      {/* h-svh：给 wrapper 确定高度，否则固定 sidebar（collapsible="none"）的 h-full 解析不出、塌成内容高度 */}
      <SidebarProvider
        className="h-svh"
        style={
          sidebarWidth
            ? ({ "--sidebar-width": sidebarWidth } as React.CSSProperties)
            : undefined
        }
      >
        <Sidebar collapsible={collapsible ? "offcanvas" : "none"}>
          {sidebarHeader !== undefined ? (
            <SidebarHeader className="p-0">{sidebarHeader}</SidebarHeader>
          ) : (
            <SidebarHeader className="gap-2 p-0">
              {/* 行1（56px titlebar）：图标按钮右对齐（右边距 10px），红绿灯区留空拖拽 */}
              <div className="app-drag flex h-14 items-center justify-end pr-2.5">
                {collapsible ? <SidebarCollapseButton /> : null}
              </div>
              {/* 行2：应用名 14px/700 + 版本 10px/50% 紧贴其下（对齐 WorkBuddy logo 区，x=24） */}
              <div className="app-drag px-4 pb-2">
                <div className="text-sm font-bold leading-5 text-foreground/90">
                  {title}
                </div>
                {version ? (
                  <div className="text-[10px] leading-[18px] text-foreground/50">
                    v{version}
                  </div>
                ) : null}
              </div>
            </SidebarHeader>
          )}
          <SidebarContent className="gap-2" onKeyDown={handleListKeyDown}>
            {sidebar}
          </SidebarContent>
          {sidebarFooter !== undefined ? (
            <SidebarFooter>{sidebarFooter}</SidebarFooter>
          ) : null}
          {collapsible ? <SidebarRail /> : null}
        </Sidebar>
        <MainLayoutInset
          fixedSidebar={!collapsible}
          headerMode={headerMode}
          headerBorder={headerBorder}
          mountLeft={mountLeft}
          mountRight={mountRight}
        >
          {children}
        </MainLayoutInset>
      </SidebarProvider>
      </HeaderSlotsContext.Provider>
    </TooltipProvider>
  );
}
