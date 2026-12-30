import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  FolderOpenIcon,
  LoaderCircleIcon,
} from "lucide-react";

import { ScrollArea } from "@holdwell/ui/components/scroll-area";

import { handleListKeyDown } from "@/hooks/use-list-keyboard";
import { FileContextMenu } from "./file-context-menu";
import type { LabEntry } from "./types";

type ChildrenState =
  | { status: "loading" }
  | { status: "ok"; entries: LabEntry[] }
  | { status: "error"; message: string };

/**
 * 实验工作区文件树（Claude Code Desktop 式右栏）：目录懒加载——
 * 首次展开时经 lab_list_dir 取子项并缓存；根目录挂载即取。
 * key 传 rootDir：更换工作区后整体重挂、缓存与展开态归零。
 */
export function FileTree({
  rootDir,
  onFileOpen,
}: {
  rootDir: string;
  /** 点击文件行：在侧栏打开预览标签 */
  onFileOpen?: (file: { path: string; name: string }) => void;
}) {
  const [children, setChildren] = useState<Record<string, ChildrenState>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([""]));
  // 已发起过加载的路径：并发去重（StrictMode 双调 useEffect 也只发一次）
  const requested = useRef(new Set<string>());

  const loadChildren = useCallback((path: string): void => {
    if (requested.current.has(path)) return;
    requested.current.add(path);
    setChildren((prev) => ({ ...prev, [path]: { status: "loading" } }));
    void window.holdwell
      ?.dispatch("lab_list_dir", { path })
      .then((r) => {
        const entries = (r as { entries: LabEntry[] }).entries;
        setChildren((prev) => ({ ...prev, [path]: { status: "ok", entries } }));
      })
      .catch((err: unknown) => {
        // 出错的目录允许重试：从去重集移除，再展开会重新请求
        requested.current.delete(path);
        setChildren((prev) => ({
          ...prev,
          [path]: {
            status: "error",
            message: err instanceof Error ? err.message : String(err),
          },
        }));
      });
  }, []);

  useEffect(() => {
    loadChildren("");
  }, [loadChildren]);

  const toggleDir = (entry: LabEntry): void => {
    const isOpen = expanded.has(entry.path);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (isOpen) next.delete(entry.path);
      else next.add(entry.path);
      return next;
    });
    if (!isOpen) loadChildren(entry.path);
  };

  return (
    <ScrollArea className="h-full">
      <div className="p-1.5" onKeyDown={handleListKeyDown}>
        {/* 根行与子项同层渲染：面板 header 已展示目录名，树从顶格条目开始 */}
        <TreeLevel
          depth={0}
          rootDir={rootDir}
          state={children[""] ?? { status: "loading" }}
          childrenMap={children}
          expanded={expanded}
          onToggle={toggleDir}
          onFileOpen={onFileOpen}
        />
      </div>
    </ScrollArea>
  );
}

/** 一层目录子项：递归渲染已展开目录的下一级 */
function TreeLevel({
  depth,
  rootDir,
  state,
  childrenMap,
  expanded,
  onToggle,
  onFileOpen,
}: {
  depth: number;
  rootDir: string;
  state: ChildrenState;
  childrenMap: Record<string, ChildrenState>;
  expanded: Set<string>;
  onToggle: (entry: LabEntry) => void;
  onFileOpen?: (file: { path: string; name: string }) => void;
}) {
  if (state.status === "loading") {
    return (
      <div
        className="flex h-7 items-center gap-1.5 text-xs text-muted-foreground"
        style={{ paddingLeft: depth * 14 + 6 }}
      >
        <LoaderCircleIcon className="size-3.5 animate-spin" />
        加载中…
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div
        className="px-1.5 py-1 text-xs text-destructive"
        style={{ paddingLeft: depth * 14 + 6 }}
      >
        读取失败：{state.message}
      </div>
    );
  }
  if (state.entries.length === 0) {
    return (
      <div
        className="h-7 leading-7 text-xs text-muted-foreground/70"
        style={{ paddingLeft: depth * 14 + 6 }}
      >
        空文件夹
      </div>
    );
  }
  return (
    <>
      {state.entries.map((entry) => (
        <TreeEntry
          key={entry.path}
          entry={entry}
          depth={depth}
          rootDir={rootDir}
          childrenMap={childrenMap}
          expanded={expanded}
          onToggle={onToggle}
          onFileOpen={onFileOpen}
        />
      ))}
    </>
  );
}

function TreeEntry({
  entry,
  depth,
  rootDir,
  childrenMap,
  expanded,
  onToggle,
  onFileOpen,
}: {
  entry: LabEntry;
  depth: number;
  rootDir: string;
  childrenMap: Record<string, ChildrenState>;
  expanded: Set<string>;
  onToggle: (entry: LabEntry) => void;
  onFileOpen?: (file: { path: string; name: string }) => void;
}) {
  const isOpen = entry.kind === "dir" && expanded.has(entry.path);
  return (
    <div>
      <FileContextMenu
        rootDir={rootDir}
        path={entry.path}
        name={entry.name}
        kind={entry.kind}
        trigger={
          <button
            type="button"
            onClick={() => {
              if (entry.kind === "dir") onToggle(entry);
              else onFileOpen?.({ path: entry.path, name: entry.name });
            }}
            className="flex h-7 w-full items-center gap-1 rounded-md px-1.5 text-left text-sm text-foreground/90 hover:bg-sidebar-accent"
            style={{ paddingLeft: depth * 14 + 6 }}
          >
            {entry.kind === "dir" ? (
              <ChevronRightIcon
                className={`size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ${
                  isOpen ? "rotate-90" : ""
                }`}
              />
            ) : (
              // 文件与目录名对齐：占掉目录行 chevron 的宽度
              <span className="size-3.5 shrink-0" />
            )}
            {entry.kind === "dir" ? (
              isOpen ? (
                <FolderOpenIcon className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
              )
            ) : (
              <FileIcon className="size-4 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{entry.name}</span>
          </button>
        }
      />
      {isOpen ? (
        <TreeLevel
          depth={depth + 1}
          rootDir={rootDir}
          state={childrenMap[entry.path] ?? { status: "loading" }}
          childrenMap={childrenMap}
          expanded={expanded}
          onToggle={onToggle}
          onFileOpen={onFileOpen}
        />
      ) : null}
    </div>
  );
}
