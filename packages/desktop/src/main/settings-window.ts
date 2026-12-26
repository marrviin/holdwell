import { join } from "node:path";
import { BrowserWindow } from "electron";

let settingsWindow: BrowserWindow | null = null;

/** 打开（或聚焦已存在的）设置窗口；section 指定要选中的设置分类（如 connectors）。
 *  窗口配置与主窗口保持一致的无边框规范。 */
export function openSettingsWindow(section?: string): void {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    if (section) settingsWindow.webContents.send("settings:navigate", section);
    return;
  }

  const win = new BrowserWindow({
    // 宽度不得低于 768px：shadcn sidebar 在 <768px 视口走移动端抽屉模式，左侧栏会消失
    width: 820,
    height: 580,
    minWidth: 768,
    minHeight: 480,
    show: false,
    autoHideMenuBar: true,
    title: "设置 - HoldWell",
    titleBarStyle: process.platform === "darwin" ? "hidden" : "default",
    trafficLightPosition: { x: 16, y: 21 },
    webPreferences: {
      preload: join(__dirname, "../preload/index.mjs"),
      sandbox: false,
    },
  });

  win.on("ready-to-show", () => win.show());
  win.on("closed", () => {
    settingsWindow = null;
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    const search = section ? `?section=${encodeURIComponent(section)}` : "";
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/settings.html${search}`);
  } else {
    void win.loadFile(join(__dirname, "../renderer/settings.html"), {
      query: section ? { section } : undefined,
    });
  }

  settingsWindow = win;
}
