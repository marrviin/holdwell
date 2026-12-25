import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  app,
  BrowserWindow,
  Menu,
  nativeImage,
  Tray,
  type NativeImage,
} from "electron";

import { trayIcon16Base64, trayIcon32Base64 } from "./tray-icon";

let tray: Tray | null = null;

/**
 * 托盘图标：优先用 resources/template@2x.png（纯灰阶 + alpha 的 template 规格，
 * 按 16pt 逻辑尺寸自适应倍率加载）；文件缺失时回退到内嵌的 H 字形。
 * template image：系统自动随菜单栏深浅色反色。
 */
function loadTrayIcon(): NativeImage {
  try {
    const buf = readFileSync(
      join(__dirname, "../../resources/template@2x.png"),
    );
    // 按 16pt 逻辑尺寸自动推算倍率（32px→2x、64px→4x…），源图尺寸变化无需改代码
    const pixelSize = nativeImage.createFromBuffer(buf).getSize().width;
    const scaleFactor = Math.max(1, Math.round(pixelSize / 16));
    const img = nativeImage.createFromBuffer(buf, { scaleFactor });
    if (!img.isEmpty()) {
      img.setTemplateImage(true);
      return img;
    }
  } catch {
    // 文件不存在，走内嵌兜底
  }
  console.log("[tray] resources/template@2x.png 不可用，使用内嵌兜底图标");
  let fallback: NativeImage;
  if (process.platform === "darwin") {
    fallback = nativeImage.createFromBuffer(
      Buffer.from(trayIcon32Base64, "base64"),
      {
        scaleFactor: 2,
      },
    );
    fallback.setTemplateImage(true);
  } else {
    fallback = nativeImage.createFromBuffer(
      Buffer.from(trayIcon16Base64, "base64"),
    );
  }
  return fallback;
}

/** 左键点击主窗口的显示/隐藏切换（点了菜单项同样走这里）。 */
function toggleMainWindow(getMainWindow: () => BrowserWindow | null): void {
  const win = getMainWindow();
  if (!win || win.isDestroyed()) return;
  if (win.isVisible() && win.isFocused()) {
    win.hide();
  } else {
    win.show();
    win.focus();
  }
}

/**
 * 系统托盘：左键切换主窗口，右键菜单（主窗口 / 设置 / 退出）。
 * macOS 用 template image，随系统深浅色自动反色；Windows/Linux 用普通 16px 图标。
 */
export function createTray(
  getMainWindow: () => BrowserWindow | null,
  openSettingsWindow: () => void,
): Tray {
  const icon = loadTrayIcon();

  const t = new Tray(icon);
  t.setToolTip("HoldWell");

  const menu = Menu.buildFromTemplate([
    { label: "打开主窗口", click: () => toggleMainWindow(getMainWindow) },
    { label: "设置", click: openSettingsWindow },
    { type: "separator" },
    { label: "退出 HoldWell", click: () => app.quit() },
  ]);
  t.on("click", () => toggleMainWindow(getMainWindow));
  t.on("right-click", () => t.popUpContextMenu(menu));

  tray = t;
  return t;
}

export function destroyTray(): void {
  tray?.destroy();
  tray = null;
}
