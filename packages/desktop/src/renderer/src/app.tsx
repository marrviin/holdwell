import { useEffect, useState } from "react";
import {
  ChevronRightIcon,
  DatabaseIcon,
  FlaskConicalIcon,
  MonitorActivityIcon,
  PlusIcon,
  PlugIcon,
  SettingsIcon,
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
import DatasourcesView from "./features/datasources/datasources-view";
import { DashboardView } from "./features/dashboard/dashboard-view";
import { LabStoreProvider, useLabStore } from "./features/lab/lab-store";
import { LabView } from "./features/lab/lab-view";
import { useAppearance } from "./hooks/use-appearance";
import { StableBoldText } from "./components/stable-bold-text";

// 占位导航：引入路由后替换为真实业务模块
const NAV_ITEMS = [
  { id: "dashboard", label: "仪表盘", icon: MonitorActivityIcon },
  { id: "datasources", label: "数据源", icon: DatabaseIcon },
  { id: "lab", label: "实验室", icon: FlaskConicalIcon },
] as const;

function AppShell() {
  const [mcpEndpoint, setMcpEndpoint] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState<string | undefined>();
  const [activeNav, setActiveNav] = useState("dashboard");
  // 实验室二级菜单展开态；null = 未手动操作过，跟随"有无项目"自动展开
  const [labOpenOverride, setLabOpenOverride] = useState<boolean | null>(null);
  const lab = useLabStore();
  // 主题：响应设置窗口切换 / 跟随系统时 OS 变化的广播
  useAppearance();

  const projects = lab.state?.projects ?? [];
  const labOpen =
    labOpenOverride ?? (lab.state !== null && projects.length > 0);

  useEffect(() => {
    void window.holdwell
      ?.mcpStatus()
      .then((status) => setMcpEndpoint(status.endpoint));
    void window.holdwell?.appInfo().then((info) => setAppVersion(info.version));
    // MCP 启停（设置页开关）推送过来时同步 footer 指示点
    const unsubscribe = window.holdwell?.onMcpStatusChanged?.((status) =>
      setMcpEndpoint(status.endpoint),
    );
    return () => unsubscribe?.();
  }, []);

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
      ) : activeNav === "datasources" ? (
        <DatasourcesView />
      ) : activeNav === "lab" ? (
        <LabView />
      ) : null}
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
