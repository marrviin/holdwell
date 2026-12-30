import { existsSync } from "node:fs";
import { join } from "node:path";

import { app, Menu, type MenuItemConstructorOptions } from "electron";

import { onAppearanceChange, getAppearance, setAppearance } from "./appearance";
import { APP_SHORTCUTS, type AppShortcutAction } from "../shared/shortcuts";

/**
 * 中文应用菜单（macOS 标准结构：App / 文件 / 编辑 / 显示 / 窗口 / 帮助）。
 * 默认的 Electron 菜单是英文且没有「设置… ⌘,」；这里显式重建，role 保留标准快捷键
 * （⌘C/V/X/Z/A、⌘W、⌘M、⌃⌘F…），应用专属入口（新建任务、搜索、命令面板、外观）挂在这里，
 * renderer 不重复绑定 accelerator。
 */

const IS_MAC = process.platform === "darwin";

export interface AppMenuDeps {
  /** 发应用级快捷动作给 renderer（newTask 等） */
  sendShortcut: (action: AppShortcutAction) => void;
  showMainWindow: () => void;
  /** 设置命令的 accelerator（来自命令注册表的 shortcut 字段，如 ⌘,） */
  settingsShortcut: string;
  openSettings: () => void;
  openConnectorsSettings: () => void;
}

function buildTemplate(deps: AppMenuDeps): MenuItemConstructorOptions[] {
  const theme = getAppearance().theme;

  const appMenu: MenuItemConstructorOptions = {
    label: "HoldWell",
    submenu: [
      { role: "about", label: "关于 HoldWell" },
      { type: "separator" },
      {
        label: "设置…",
        accelerator: deps.settingsShortcut,
        click: () => deps.openSettings(),
      },
      { type: "separator" },
      { role: "services", label: "服务" },
      { type: "separator" },
      { role: "hide", label: "隐藏 HoldWell" },
      { role: "hideOthers", label: "隐藏其他" },
      { role: "unhide", label: "全部显示" },
      { type: "separator" },
      { role: "quit", label: "退出 HoldWell" },
    ],
  };

  const fileMenu: MenuItemConstructorOptions = {
    label: "文件",
    submenu: [
      {
        label: "新建数据任务",
        accelerator: APP_SHORTCUTS.newTask,
        click: () => deps.sendShortcut("newTask"),
      },
      { type: "separator" },
      { role: "close", label: "关闭窗口" },
    ],
  };

  const editMenu: MenuItemConstructorOptions = {
    label: "编辑",
    submenu: [
      { role: "undo", label: "撤销" },
      { role: "redo", label: "重做" },
      { type: "separator" },
      { role: "cut", label: "剪切" },
      { role: "copy", label: "复制" },
      { role: "paste", label: "粘贴" },
      { role: "delete", label: "删除" },
      { type: "separator" },
      { role: "selectAll", label: "全选" },
    ],
  };

  const devItems: MenuItemConstructorOptions[] = app.isPackaged
    ? []
    : [
        { role: "reload", label: "重新加载" },
        { role: "forceReload", label: "强制重新加载" },
        { role: "toggleDevTools", label: "切换开发者工具" },
        { type: "separator" },
      ];

  const viewMenu: MenuItemConstructorOptions = {
    label: "显示",
    submenu: [
      {
        label: "搜索",
        accelerator: APP_SHORTCUTS.find,
        click: () => deps.sendShortcut("find"),
      },
      {
        label: "命令面板…",
        accelerator: APP_SHORTCUTS.commandPalette,
        click: () => deps.sendShortcut("commandPalette"),
      },
      { type: "separator" },
      {
        label: "外观",
        submenu: [
          {
            label: "浅色",
            type: "radio",
            checked: theme === "light",
            click: () => setAppearance("light"),
          },
          {
            label: "深色",
            type: "radio",
            checked: theme === "dark",
            click: () => setAppearance("dark"),
          },
          {
            label: "跟随系统",
            type: "radio",
            checked: theme === "system",
            click: () => setAppearance("system"),
          },
        ],
      },
      { type: "separator" },
      ...devItems,
      { role: "resetZoom", label: "实际大小" },
      { role: "zoomIn", label: "放大" },
      { role: "zoomOut", label: "缩小" },
      { type: "separator" },
      { role: "togglefullscreen", label: "切换全屏" },
    ],
  };

  const windowMenu: MenuItemConstructorOptions = {
    label: "窗口",
    submenu: [
      { role: "minimize", label: "最小化" },
      { role: "zoom", label: "缩放" },
      { type: "separator" },
      { role: "front", label: "前置全部窗口" },
    ],
  };

  const helpMenu: MenuItemConstructorOptions = {
    role: "help",
    label: "帮助",
    submenu: [
      { label: "连接器设置…", click: () => deps.openConnectorsSettings() },
      { label: "显示主窗口", click: () => deps.showMainWindow() },
    ],
  };

  return IS_MAC
    ? [appMenu, fileMenu, editMenu, viewMenu, windowMenu, helpMenu]
    : [fileMenu, editMenu, viewMenu, windowMenu, helpMenu];
}

export function setupApplicationMenu(deps: AppMenuDeps): void {
  // macOS 关于面板（About HoldWell）：应用名/版本/版权/图标
  const iconPath = join(__dirname, "../../resources/icon.png");
  app.setAboutPanelOptions({
    applicationName: "HoldWell",
    applicationVersion: app.getVersion(),
    version: app.getVersion(),
    copyright: `© ${new Date().getFullYear()} HoldWell`,
    ...(existsSync(iconPath) ? { iconPath } : {}),
  });

  const apply = (): void => {
    Menu.setApplicationMenu(Menu.buildFromTemplate(buildTemplate(deps)));
  };
  apply();
  // 外观切到「浅色/深色/跟随系统」（菜单点击或设置窗口命令）后刷新单选项勾选态；
  // setImmediate 避免在菜单项 click 回调内同步替换当前菜单
  onAppearanceChange(() => setImmediate(apply));
}
