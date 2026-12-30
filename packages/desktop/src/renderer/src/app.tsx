import { useEffect, useMemo, useState } from "react";
import {
  ChevronRightIcon,
  CopyIcon,
  DatabaseIcon,
  BellIcon,
  FlaskConicalIcon,
  MonitorActivityIcon,
  MoonIcon,
  PlusIcon,
  PlugIcon,
  SettingsIcon,
  SquareTerminalIcon,
  SunIcon,
  SunMoonIcon,
} from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@holdwell/ui/components/sidebar";

import { MainLayout } from "./layouts/main-layout";
import DatasourcesView, {
  type NewPromptRequest,
} from "./features/datasources/datasources-view";
import { DashboardView } from "./features/dashboard/dashboard-view";
import { MessagesView } from "./features/messages/messages-view";
import { useUnreadCount } from "./features/messages/use-messages";
import type { MessageLink } from "./features/messages/types";
import { LabStoreProvider, useLabStore } from "./features/lab/lab-store";
import { LabView } from "./features/lab/lab-view";
import { useAppearance } from "./hooks/use-appearance";
import { StableBoldText } from "./components/stable-bold-text";
import {
  CommandPalette,
  type PaletteAction,
} from "./components/command-palette";
import { dispatch } from "./lib/dispatch";
import { APP_SHORTCUTS } from "../../shared/shortcuts";
import type { TaskInfo } from "./features/tasks/types";

// 占位导航：引入路由后替换为真实业务模块
const NAV_ITEMS = [
  { id: "dashboard", label: "仪表盘", icon: MonitorActivityIcon },
  { id: "datasources", label: "数据源", icon: DatabaseIcon },
  { id: "lab", label: "实验室", icon: FlaskConicalIcon },
] as const;

/** 聚焦当前页面的搜索框（有则 true）；无搜索框的页面返回 false 由调用方回退 */
function focusSearchInput(): boolean {
  const el = document.querySelector<HTMLInputElement>("[data-search-input]");
  if (!el) return false;
  el.focus();
  el.select();
  return true;
}

/** 全局兜底 keydown：应用菜单 accelerator 缺失（如某些环境未挂菜单）时也能触发 */
function isAppShortcutKey(e: KeyboardEvent): keyof typeof APP_SHORTCUTS | null {
  if (!(e.metaKey || e.ctrlKey)) return null;
  const key = e.key.toLowerCase();
  if (key === "k") return "commandPalette";
  if (key === "f") return "find";
  if (key === "n") return "newTask";
  return null;
}

function AppShell() {
  const [mcpEndpoint, setMcpEndpoint] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState<string | undefined>();
  const [activeNav, setActiveNav] = useState("dashboard");
  // 实验室二级菜单展开态；null = 未手动操作过，跟随"有无项目"自动展开
  const [labOpenOverride, setLabOpenOverride] = useState<boolean | null>(null);
  const lab = useLabStore();
  // 主题：响应设置窗口切换 / 跟随系统时 OS 变化的广播
  useAppearance();
  // 消息中心未读数（铃铛徽标）：初始拉取 + 主进程 messages:changed 推送
  const unreadCount = useUnreadCount();
  // 应用级入口：命令面板（⌘K）、新建入口信号、通知点击回跳的任务
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteTasks, setPaletteTasks] = useState<TaskInfo[]>([]);
  const [newPrompt, setNewPrompt] = useState<NewPromptRequest>(null);
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null);

  const projects = lab.state?.projects ?? [];
  const labOpen =
    labOpenOverride ?? (lab.state !== null && projects.length > 0);

  /** 新建入口：信号传给数据源工作区，由它打开对应提示词对话框 */
  const openNewPrompt = (kind: "task" | "db"): void => {
    setActiveNav("datasources");
    setNewPrompt({ kind, nonce: Date.now() });
  };

  /** 统一跳转：消息 link（消息中心条目 / 系统通知点击）→ 切页并定位实体 */
  const navigateLink = (link: MessageLink): void => {
    if (link.page === "datasources") {
      setActiveNav("datasources");
      if (link.taskId) setFocusTaskId(link.taskId);
    } else if (
      link.page === "dashboard" ||
      link.page === "lab" ||
      link.page === "messages"
    ) {
      setActiveNav(link.page);
    }
  };

  useEffect(() => {
    void window.holdwell
      ?.mcpStatus()
      .then((status) => setMcpEndpoint(status.endpoint));
    void window.holdwell?.appInfo().then((info) => setAppVersion(info.version));
    // MCP 启停（设置页开关）推送过来时同步 footer 指示点
    const unsubscribe = window.holdwell?.onMcpStatusChanged?.((status) =>
      setMcpEndpoint(status.endpoint),
    );
    // 主进程应用菜单 accelerator / Dock 菜单 / 系统通知点击 → 应用内动作
    const unsubscribeShortcut = window.holdwell?.onAppShortcut?.((action) => {
      if (action === "newTask") openNewPrompt("task");
      else if (action === "find") {
        if (!focusSearchInput()) setPaletteOpen(true);
      } else if (action === "commandPalette") setPaletteOpen(true);
    });
    const unsubscribeNavigate = window.holdwell?.onAppNavigate?.(
      ({ link }) => navigateLink(link),
    );
    // 兜底 keydown（accelerator 未被主进程接住时）
    const onKeyDown = (e: KeyboardEvent) => {
      const action = isAppShortcutKey(e);
      if (!action) return;
      e.preventDefault();
      if (action === "newTask") openNewPrompt("task");
      else if (action === "find") {
        if (!focusSearchInput()) setPaletteOpen(true);
      } else if (action === "commandPalette") setPaletteOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unsubscribe?.();
      unsubscribeShortcut?.();
      unsubscribeNavigate?.();
      window.removeEventListener("keydown", onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 命令面板打开时拉任务列表（打开任务用）
  useEffect(() => {
    if (!paletteOpen) return;
    void dispatch<TaskInfo[]>("task_list")
      .then(setPaletteTasks)
      .catch(() => setPaletteTasks([]));
  }, [paletteOpen]);

  // 命令面板动作清单
  const paletteActions = useMemo<PaletteAction[]>(() => {
    const actions: PaletteAction[] = [
      {
        id: "nav-dashboard",
        label: "打开仪表盘",
        group: "导航",
        icon: <MonitorActivityIcon />,
        run: () => setActiveNav("dashboard"),
      },
      {
        id: "nav-datasources",
        label: "打开数据源",
        group: "导航",
        icon: <DatabaseIcon />,
        run: () => setActiveNav("datasources"),
      },
      {
        id: "nav-lab",
        label: "打开实验室",
        group: "导航",
        icon: <FlaskConicalIcon />,
        run: () => setActiveNav("lab"),
      },
      {
        id: "new-task",
        label: "新建数据任务",
        group: "新建",
        icon: <PlusIcon />,
        shortcut: APP_SHORTCUTS.newTask,
        keywords: "task create 新建任务",
        run: () => openNewPrompt("task"),
      },
      {
        id: "new-db",
        label: "新建数据库",
        group: "新建",
        icon: <PlusIcon />,
        keywords: "database create 新建库",
        run: () => openNewPrompt("db"),
      },
      {
        id: "theme-light",
        label: "外观：浅色",
        group: "外观",
        icon: <SunIcon />,
        keywords: "theme light 浅色主题",
        run: () =>
          void dispatch("set_appearance", { theme: "light" }).catch(() => {}),
      },
      {
        id: "theme-dark",
        label: "外观：深色",
        group: "外观",
        icon: <MoonIcon />,
        keywords: "theme dark 深色主题",
        run: () =>
          void dispatch("set_appearance", { theme: "dark" }).catch(() => {}),
      },
      {
        id: "theme-system",
        label: "外观：跟随系统",
        group: "外观",
        icon: <SunMoonIcon />,
        keywords: "theme system 跟随系统主题",
        run: () =>
          void dispatch("set_appearance", { theme: "system" }).catch(() => {}),
      },
      {
        id: "open-settings",
        label: "打开设置",
        group: "设置",
        icon: <SettingsIcon />,
        shortcut: "CmdOrCtrl+,",
        run: () => void dispatch("open_settings_window").catch(() => {}),
      },
      {
        id: "open-connectors",
        label: "连接器设置",
        group: "设置",
        icon: <PlugIcon />,
        keywords: "mcp connector 连接器",
        run: () =>
          void dispatch("open_settings_window", {
            section: "connectors",
          }).catch(() => {}),
      },
      {
        id: "copy-mcp-config",
        label: "复制 MCP 服务器配置",
        group: "设置",
        icon: <CopyIcon />,
        keywords: "mcp config clipboard 复制配置",
        run: () => void dispatch("copy_mcp_server_config").catch(() => {}),
      },
    ];
    for (const task of paletteTasks) {
      actions.push({
        id: `open-task-${task.id}`,
        label: `打开任务：${task.name}`,
        group: "数据任务",
        icon: <SquareTerminalIcon />,
        keywords: `${task.id} task 打开任务`,
        run: () => {
          setActiveNav("datasources");
          setFocusTaskId(task.id);
        },
      });
    }
    return actions;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteTasks]);

  const sidebar = (
    <>
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            {NAV_ITEMS.map((item) =>
              item.id === "lab" ? (
                // 实验室：二级菜单展示项目（每个添加的目录即一个项目）
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton
                    isActive={activeNav === "lab"}
                    onClick={() => {
                      setActiveNav("lab");
                      setLabOpenOverride(true);
                    }}
                  >
                    <item.icon />
                    <StableBoldText
                      text={item.label}
                      active={activeNav === item.id}
                    />
                    <ChevronRightIcon
                      className={`ml-auto text-muted-foreground transition-transform ${
                        labOpen ? "rotate-90" : ""
                      }`}
                    />
                  </SidebarMenuButton>
                  {labOpen ? (
                    <SidebarMenuSub>
                      {lab.state?.projects.map((project) => (
                        <SidebarMenuSubItem key={project.id}>
                          <SidebarMenuSubButton
                            render={<button type="button" />}
                            isActive={
                              activeNav === "lab" &&
                              project.id === lab.active?.id
                            }
                            onClick={() => {
                              lab.setActive(project.id);
                              setActiveNav("lab");
                            }}
                          >
                            {!project.exists ? (
                              <span
                                aria-hidden
                                className="mx-auto size-1.5 shrink-0 rounded-full bg-destructive"
                              />
                            ) : null}
                            <span title={project.dir}>{project.name}</span>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                      <SidebarMenuSubItem>
                        <SidebarMenuSubButton
                          render={<button type="button" />}
                          onClick={lab.addProject}
                          className="text-muted-foreground"
                        >
                          <PlusIcon />
                          <span>打开项目</span>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    </SidebarMenuSub>
                  ) : null}
                </SidebarMenuItem>
              ) : (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton
                    isActive={activeNav === item.id}
                    onClick={() => setActiveNav(item.id)}
                  >
                    <item.icon />
                    <StableBoldText
                      text={item.label}
                      active={activeNav === item.id}
                    />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ),
            )}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </>
  );

  const sidebarFooter = (
    <div className="flex items-center gap-1">
      <SidebarMenu className="min-w-0 flex-1">
        <SidebarMenuItem>
          {/* hover 才变色，无持久激活态 */}
          {/* 设置是独立窗口功能，走 command 层（与 MCP tool 共用），不是页内导航 */}
          <SidebarMenuButton
            onClick={() =>
              void window.holdwell?.dispatch("open_settings_window")
            }
          >
            <SettingsIcon />
            <span>设置</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      {/* 消息中心入口（连接器按钮左侧）：未读徽标 + 跳转页内导航，无持久激活态 */}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={
          unreadCount > 0 ? `消息中心，${unreadCount} 条未读` : "消息中心"
        }
        className="relative shrink-0 text-muted-foreground"
        onClick={() => setActiveNav("messages")}
      >
        <span className="relative inline-flex">
          <BellIcon />
          {unreadCount > 0 ? (
            <span
              aria-hidden
              className="absolute -right-1 -top-1 size-1.5 rounded-full bg-destructive"
            />
          ) : null}
        </span>
      </Button>
      {/* MCP 连接状态：指示点叠在图标右上角，绿色已连接 / 灰色未连接；点击打开设置的连接器页 */}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="MCP 连接状态，打开连接器设置"
        className="relative shrink-0 text-muted-foreground"
        onClick={() =>
          void window.holdwell?.dispatch("open_settings_window", {
            section: "connectors",
          })
        }
      >
        <span className="relative inline-flex">
          <PlugIcon />
          <span
            aria-hidden
            className={`absolute -right-1 -top-1 size-1.5 rounded-full ${
              mcpEndpoint ? "bg-success" : "bg-muted-foreground/60"
            }`}
          />
        </span>
      </Button>
    </div>
  );

  return (
    <MainLayout
      sidebar={sidebar}
      sidebarFooter={sidebarFooter}
      version={appVersion}
      headerMode={activeNav === "datasources" ? "none" : "global"}
    >
      {activeNav === "dashboard" ? (
        <DashboardView />
      ) : activeNav === "messages" ? (
        <MessagesView onNavigate={navigateLink} />
      ) : activeNav === "datasources" ? (
        <DatasourcesView
          newPrompt={newPrompt}
          focusTaskId={focusTaskId}
          onFocusTaskHandled={() => setFocusTaskId(null)}
        />
      ) : activeNav === "lab" ? (
        <LabView />
      ) : null}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        actions={paletteActions}
      />
    </MainLayout>
  );
}

function App() {
  return (
    <LabStoreProvider>
      <AppShell />
    </LabStoreProvider>
  );
}

export default App;
