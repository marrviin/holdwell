#!/usr/bin/env node
/**
 * macOS 上给本地 Electron.app 补 ad-hoc 签名。
 *
 * 原因：macOS 的 UNUserNotificationCenter（Electron Notification 底层）要求 app bundle
 * 有封套 Info.plist 的代码签名；electron npm 包自带的 Electron.app 是 linker-signed
 * （`Info.plist=not bound`），系统通知会直接失败（UNErrorDomain Code=1）且不弹权限提示。
 * `codesign --force --deep --sign -` 重签后通知即可正常投递（dev 下来源显示为 Electron）。
 *
 * 由 package.json 的 postinstall / predev 调用；非 macOS 或未安装 electron 时直接跳过。
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

if (process.platform !== "darwin") process.exit(0);

const require = createRequire(import.meta.url);
let electronDir;
try {
  electronDir = dirname(require.resolve("electron"));
} catch {
  process.exit(0);
}
const appPath = join(electronDir, "dist", "Electron.app");
if (!existsSync(appPath)) process.exit(0);

const info = spawnSync("codesign", ["-dv", "--verbose=2", appPath], { encoding: "utf8" });
const infoText = `${info.stdout ?? ""}${info.stderr ?? ""}`;
// 已封装 Info.plist（无论是真实证书还是之前的 ad-hoc 签名）则无需重复签
if (info.status === 0 && !infoText.includes("Info.plist=not bound")) process.exit(0);

const sign = spawnSync("codesign", ["--force", "--deep", "--sign", "-", appPath], {
  encoding: "utf8",
});
if (sign.status !== 0) {
  console.warn(`[sign-electron] ad-hoc 签名失败：${sign.stderr?.trim() ?? "unknown error"}`);
  process.exit(0);
}
console.log("[sign-electron] 已为 Electron.app 补 ad-hoc 签名（macOS 系统通知可用）");
