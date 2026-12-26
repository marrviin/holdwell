import { useEffect, useState } from "react";
import { PlugIcon, SearchIcon, SettingsIcon } from "lucide-react";

import { SidebarInput } from "@holdwell/ui/components/sidebar";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@holdwell/ui/components/sidebar";

import { MainLayout } from "../layouts/main-layout";
import ConnectorsPanel from "../features/connectors/settings-panel";
import GeneralPanel from "../features/general/general-panel";

// 设置导航：搜索框按 label 过滤
const SETTINGS_NAV = [
  { id: "general", label: "通用", icon: SettingsIcon },
  { id: "connectors", label: "连接器", icon: PlugIcon },
];

/** 初始选中的设置分类：优先取打开窗口时 URL 上的 ?section=（校验合法值） */
function initialSection(): string | undefined {
  const s = new URLSearchParams(window.location.search).get("section");
  return SETTINGS_NAV.some((item) => item.id === s) ? s! : undefined;
}

/** 设置窗口：固定 sidebar（搜索框 header）+ 右侧设置内容 */
function SettingsApp() {
  const [query, setQuery] = useState("");
  const [activeNav, setActiveNav] = useState(
    () => initialSection() ?? SETTINGS_NAV[0]?.id,
  );

  useEffect(() => {
    // 菜单被过滤空时回退到第一项，避免内容区停在已隐藏的分类上
    if (!SETTINGS_NAV.some((item) => item.id === activeNav)) {
      setActiveNav(SETTINGS_NAV[0]?.id);
    }
  }, [activeNav]);

  useEffect(() => {
    // 其他窗口（如主窗口 sidebar 的连接器入口）要求切换分类
    return window.holdwell?.onSettingsNavigate((section) => {
      if (SETTINGS_NAV.some((item) => item.id === section))
        setActiveNav(section);
    });
  }, []);

  const visibleNav = SETTINGS_NAV.filter((item) =>
    item.label.includes(query.trim()),
  );

  return (
    <MainLayout
      collapsible={false}
      sidebarWidth="13.5rem"
      sidebarHeader={
        // pt-12 = 48px：搜索框顶部对齐线，与内容区固定 header（h-12 = 48px）平齐；
        // 内容面板不再设 padding-top，对齐由布局 header 单点保证
        <div className="app-drag px-2 pt-12 pb-2">
          <div className="relative">
            <SearchIcon className="app-no-drag pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <SidebarInput
              placeholder="搜索设置项"
              className="app-no-drag border-transparent bg-sidebar-accent pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
      }
      sidebar={
        <SidebarGroup>
          <SidebarGroupLabel>设置</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {visibleNav.map((item) => (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton
                    isActive={activeNav === item.id}
                    onClick={() => setActiveNav(item.id)}
                  >
                    <item.icon />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
              {visibleNav.length === 0 ? (
                <li className="px-2 py-1 text-xs text-muted-foreground">
                  无匹配的设置项
                </li>
              ) : null}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      }
    >
      {activeNav === "connectors" ? (
        <ConnectorsPanel />
      ) : activeNav === "general" ? (
        <GeneralPanel />
      ) : (
        <div />
      )}
    </MainLayout>
  );
}

export default SettingsApp;
