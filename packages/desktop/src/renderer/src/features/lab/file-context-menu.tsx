import type { ReactElement } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@holdwell/ui/components/context-menu";

import { dispatchStarToggle } from "./star-button";

/**
 * 文件右键菜单（Claude Code 式）：复制路径（绝对/相对/文件名）、加/取消星标、
 * 打开方式（仅文件）、Finder 显示。
 * 树行与产物卡片共用；trigger 传完整渲染好的触发元素（行按钮 / Card）。
 * starred / onStarToggle 都传时才显示星标项；切换经 lab_star_file，回包后通知父级更新。
 */
export function FileContextMenu({
  rootDir,
  path,
  name,
  kind,
  starred,
  onStarToggle,
  trigger,
}: {
  rootDir: string;
  path: string;
  name: string;
  kind: "file" | "dir";
  /** 当前星标状态（与 onStarToggle 成对出现才显示菜单项） */
  starred?: boolean;
  /** lab_star_file 成功后的回传：starred 为切换后的新状态 */
  onStarToggle?: (starred: boolean) => void;
  trigger: ReactElement;
}) {
  const copyPath = (text: string): void => {
    void navigator.clipboard.writeText(text);
  };
  const toggleStar = (): void => {
    void dispatchStarToggle(path)
      .then(onStarToggle)
      .catch(() => {});
  };
  const openInSystem = (): void => {
    void window.holdwell?.dispatch("lab_open_file", { path }).catch(() => {});
  };
  const revealInFinder = (): void => {
    void window.holdwell?.dispatch("lab_reveal_file", { path }).catch(() => {});
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger render={trigger} />
      <ContextMenuContent>
        <ContextMenuSub>
          <ContextMenuSubTrigger>复制路径</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onClick={() => copyPath(`${rootDir}/${path}`)}>
              绝对路径
            </ContextMenuItem>
            <ContextMenuItem onClick={() => copyPath(path)}>
              相对路径
            </ContextMenuItem>
            <ContextMenuItem onClick={() => copyPath(name)}>
              文件名
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        {starred !== undefined && onStarToggle ? (
          <ContextMenuItem onClick={toggleStar}>
            {starred ? "取消星标" : "加星标"}
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        {kind === "file" ? (
          <ContextMenuSub>
            <ContextMenuSubTrigger>打开方式</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem onClick={openInSystem}>
                系统默认应用
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        ) : null}
        <ContextMenuItem onClick={revealInFinder}>
          在 Finder 中显示
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
