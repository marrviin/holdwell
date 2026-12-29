import {
  cloneElement,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@holdwell/ui/components/context-menu";

/**
 * 文本右键菜单（只读预览等可选择区域用）：复制 / 全选。
 * 打开时快照选区（菜单聚焦后 DOM 选区可能被浏览器收起，不能点的时候再取）。
 * 快捷键为展示提示：⌘C / ⌘A 由 Chromium 原生处理（选区存在即生效）。
 */
export function TextContextMenu({ trigger }: { trigger: ReactElement }) {
  const [selection, setSelection] = useState("");
  const containerRef = useRef<HTMLElement | null>(null);

  const snapshot = (open: boolean): void => {
    if (!open) return;
    setSelection(window.getSelection()?.toString() ?? "");
  };

  const copy = (): void => {
    void navigator.clipboard.writeText(selection);
  };

  const selectAll = (): void => {
    const el = containerRef.current;
    if (!el) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  };

  return (
    <ContextMenu onOpenChange={snapshot}>
      <ContextMenuTrigger
        render={cloneElement(
          trigger as ReactElement<{ ref?: Ref<HTMLElement> }>,
          { ref: containerRef },
        )}
      />
      <ContextMenuContent>
        <ContextMenuItem disabled={!selection} onClick={copy}>
          复制
          <ContextMenuShortcut>⌘C</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={selectAll}>
          全选
          <ContextMenuShortcut>⌘A</ContextMenuShortcut>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
