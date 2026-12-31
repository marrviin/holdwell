import { useEffect, useState } from "react";
import {
  DatabaseIcon,
  HardDriveIcon,
  InfoIcon,
  PaletteIcon,
  PlugIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
} from "lucide-react";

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
import SkillsPanel from "../features/skills/settings-panel";
import AppearancePanel from "../features/appearance/appearance-panel";
import GeneralPanel from "../features/general/general-panel";
import DataSourcesPanel from "../features/datasources/settings-panel";
import DataPanel from "../features/data-sync/data-panel";
import AboutPanel from "../features/about/about-panel";
import { useAppearance } from "../hooks/use-appearance";

// 设置导航：搜索框按 label 过滤
const SETTINGS_NAV = [
  { id: "general", label: "通用", icon: SettingsIcon },
  { id: "appearance", label: "外观", icon: PaletteIcon },
  { id: "skills", label: "技能", icon: SparklesIcon },
  { id: "connectors", label: "连接器", icon: PlugIcon },
];

// 功能导航：叶子菜单；页面内部用页签承载子配置（如数据源→数据任务）
const FEATURE_NAV = [
  { id: "datasources", label: "数据源", icon: DatabaseIcon },
];

// 数据与安全导航：数据目录同步等
const SECURITY_NAV = [{ id: "data", label: "数据管理", icon: HardDriveIcon }];

/** 所有可选中页面 id（含侧栏底部固定入口「关于」） */
const ALL_SECTION_IDS = [
  ...SETTINGS_NAV.map((i) => i.id),
  ...FEATURE_NAV.map((i) => i.id),
  ...SECURITY_NAV.map((i) => i.id),
  "about",
];

/** 初始选中的设置分类：优先取打开窗口时 URL 上的 ?section=（校验合法值） */
function initialSection(): string | undefined {
  const s = new URLSearchParams(window.location.search).get("section");
  return s && ALL_SECTION_IDS.includes(s) ? s : undefined;
}

/** 设置窗口：固定 sidebar（搜索框 header）+ 右侧设置内容 */
function SettingsApp() {
  const [query, setQuery] = useState("");
  const [activeNav, setActiveNav] = useState(
    () => initialSection() ?? SETTINGS_NAV[0]?.id,
  );
  // 停在其他分类时也要响应主题变化（主窗口切换 / OS 变化经广播过来）
  useAppearance();

  useEffect(() => {
    // 菜单被过滤空时回退到第一项，避免内容区停在已隐藏的分类上
    if (!ALL_SECTION_IDS.includes(activeNav)) {
      setActiveNav(SETTINGS_NAV[0]?.id);
    }
  }, [activeNav]);

  useEffect(() => {
    // 其他窗口（如主窗口 sidebar 的连接器入口）要求切换分类
    return window.holdwell?.onSettingsNavigate((section: any) => {
      if (ALL_SECTION_IDS.includes(section)) setActiveNav(section);
    });
  }, []);

  useEffect(() => {
    // 应用菜单 ⌘F：聚焦设置搜索框（⌘F 在设置窗口聚焦时由主进程转发到这里）
    return window.holdwell?.onAppShortcut?.((action: any) => {
      if (action !== "find") return;
      const el = document.querySelector<HTMLInputElement>(
        "[data-search-input]",
      );
      el?.focus();
      el?.select();
    });
  }, []);

  const q = query.trim();
  const visibleNav = SETTINGS_NAV.filter((item) => item.label.includes(q));
  const visibleFeatures = FEATURE_NAV.filter((item) => item.label.includes(q));
  const visibleSecurity = SECURITY_NAV.filter((item) => item.label.includes(q));

  return (
    <MainLayout
      collapsible={false}
      headerBorder={false}
      sidebarWidth="13.5rem"
      sidebarHeader={
        // pt-12 = 48px：搜索框顶部对齐线，与内容区固定 header（h-12 = 48px）平齐；
        // 内容面板不再设 padding-top，对齐由布局 header 单点保证
        <div className="app-drag px-2 pt-12 pb-2">
          <div className="relative">
            <SearchIcon className="app-no-drag pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <SidebarInput
              placeholder="搜索设置项"
              data-search-input
              className="app-no-drag border-transparent bg-sidebar-accent pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
      }
      sidebar={
        <>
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
                {visibleNav.length === 0 &&
                visibleFeatures.length === 0 &&
                visibleSecurity.length === 0 ? (
                  <li className="px-2 py-1 text-xs text-muted-foreground">
                    无匹配的设置项
                  </li>
                ) : null}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          {visibleFeatures.length > 0 ? (
            <SidebarGroup>
              <SidebarGroupLabel>功能</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {visibleFeatures.map((item) => (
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
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}

          {visibleSecurity.length > 0 ? (
            <SidebarGroup>
              <SidebarGroupLabel>数据与安全</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {visibleSecurity.map((item) => (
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
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
        </>
      }
      sidebarFooter={
        <div className="flex flex-col gap-2">
          <div className="border-t border-border" />
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={activeNav === "about"}
                onClick={() => setActiveNav("about")}
              >
                <InfoIcon />
                <span>关于</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </div>
      }
    >
      {activeNav === "connectors" ? (
        <ConnectorsPanel />
      ) : activeNav === "skills" ? (
        <SkillsPanel />
      ) : activeNav === "appearance" ? (
        <AppearancePanel />
      ) : activeNav === "general" ? (
        <GeneralPanel />
      ) : activeNav === "datasources" ? (
        <DataSourcesPanel />
      ) : activeNav === "data" ? (
        <DataPanel />
      ) : activeNav === "about" ? (
        <AboutPanel />
      ) : (
        <div />
      )}
    </MainLayout>
  );
}

export default SettingsApp;
