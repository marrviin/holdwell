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

/**
 * 文件右键菜单（Claude Code 式）：复制路径（绝对/相对/文件名）、打开方式（仅文件）、Finder 显示。
 * 树行与产物卡片共用；trigger 传完整渲染好的触发元素（行按钮 / Card）。
 */
export function FileContextMenu({
  rootDir,
  path,
  name,
  kind,
  trigger,
}: {
  rootDir: string;
  path: string;
  name: string;
  kind: "file" | "dir";
  trigger: ReactElement;
}) {
  const copyPath = (text: string): void => {
    void navigator.clipboard.writeText(text);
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
