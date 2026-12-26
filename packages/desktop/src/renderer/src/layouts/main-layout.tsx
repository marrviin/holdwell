import { type ReactNode } from "react";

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
  /** 内容区顶部：global = 布局渲染一条全宽拖拽 header（HeaderActions 已移除，
   *  现仅作拖拽带 + 收起态展开按钮）；none = 布局不出 header，页面自持
   *  各列独立 header（WorkBuddy 式多列工作区，如数据源）。 */
  headerMode?: "global" | "none";
  children: ReactNode;
}

// macOS 无边框窗口下红绿灯叠在窗口左上角；快捷键提示文案随平台
const IS_MAC =
  typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");
const TOGGLE_SHORTCUT = IS_MAC ? "⌘B" : "Ctrl+B";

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
        <kbd
          data-slot="kbd"
          className="bg-white/20 px-1 py-0.5 text-[10px] font-medium"
        >
          {TOGGLE_SHORTCUT}
        </kbd>
      </TooltipContent>
    </Tooltip>
  );
}

/** 右侧内容区：global 模式下顶部渲染一条全宽拖拽 header（收起态含展开按钮）；
 *  none 模式不出 header，由页面渲染各列独立的 header（含拖拽区）。 */
function MainLayoutInset({
  children,
  fixedSidebar,
  headerMode = "global",
}: {
  children: ReactNode;
  fixedSidebar?: boolean;
  headerMode?: "global" | "none";
}) {
  const { state } = useSidebar();
  const headerLeftPad =
    state === "collapsed" ? "pl-[calc(var(--mac-safe)+16px)]" : "pl-4";

  const header = (() => {
    if (headerMode === "none") return null;
    if (state === "collapsed") {
      return (
        <header
          className={`app-drag flex h-14 shrink-0 items-center border-b pr-4 ${headerLeftPad}`}
        >
          <SidebarTrigger
            className="app-no-drag"
            onClick={resetSidebarScroll}
            aria-label="展开侧边栏"
          />
        </header>
      );
    }
    if (fixedSidebar) {
      return (
        <header className="app-drag flex h-12 shrink-0 items-center pr-2.5" />
      );
    }
    return (
      <header
        className={`app-drag flex h-14 shrink-0 items-center pr-2.5 ${headerLeftPad}`}
      />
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
  children,
}: MainLayoutProps) {
  return (
    // hover 400ms 后才显示 tooltip，避免扫过即弹（对齐 WorkBuddy 的节流习惯）
    <TooltipProvider delay={400}>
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
          <SidebarContent className="gap-2">{sidebar}</SidebarContent>
          {sidebarFooter !== undefined ? (
            <SidebarFooter>{sidebarFooter}</SidebarFooter>
          ) : null}
          {collapsible ? <SidebarRail /> : null}
        </Sidebar>
        <MainLayoutInset fixedSidebar={!collapsible} headerMode={headerMode}>
          {children}
        </MainLayoutInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
