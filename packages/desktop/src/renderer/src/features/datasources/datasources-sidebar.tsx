import { useState } from "react";
import { ChevronRightIcon, DatabaseIcon, SearchIcon } from "lucide-react";

import {
  SidebarInput,
  SidebarTrigger,
  useSidebar,
} from "@holdwell/ui/components/sidebar";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@holdwell/ui/components/sidebar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@holdwell/ui/components/collapsible";

import type { DbInfo, TableLite } from "./types";

interface DatasourcesSidebarProps {
  dbs: DbInfo[] | null;
  tablesByDb: Record<string, TableLite[]>;
  selected: { db: string; table: string } | null;
  onSelect: (sel: { db: string; table: string }) => void;
  /** 面板开合（内容区 header 的常驻按钮控制），关闭时宽度动画归零 */
  open: boolean;
}

/** 二级 sidebar：标题「数据源」+ 搜索 + 按数据库分组的表列表（WorkBuddy 资料库式） */
function DatasourcesSidebar({
  dbs,
  tablesByDb,
  selected,
  onSelect,
  open,
}: DatasourcesSidebarProps) {
  const [query, setQuery] = useState("");
  // 记录被手动折叠的库，默认全部展开；搜索时强制展开以便命中可见
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const { state } = useSidebar();
  const kw = query.trim().toLowerCase();

  return (
    // 宽度动画与 sidebar 收展同曲线；宽度只在 [--panel-w] 定义一次，内外共用，
    // 内层固定宽度是为了动画过程中内容不重排
    <aside
      aria-hidden={!open}
      className={`[--panel-w:17.5rem] flex shrink-0 flex-col overflow-hidden bg-card transition-[width,border-width] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
        open ? "w-(--panel-w) border-r border-border" : "w-0 border-r-0"
      }`}
    >
      <div className="flex h-full w-(--panel-w) min-w-(--panel-w) flex-col">
        {/* 二级 sidebar 自己的 header。收起/展开时一级 sidebar 的宽度动画（0.3s
          cubic-bezier，见 main.css）会推动本列左右滑动，padding-left 必须用
          同曲线同步过渡（收起态让位红绿灯 +16px、展开态 pl-4），两个动画叠加
          后标题/按钮的绝对位置全程 ≥ var(--mac-safe)+16px，不会滑进红绿灯区。 */}
        <header
          className={`app-drag flex h-14 shrink-0 items-center gap-2 transition-[padding-left] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
            state === "collapsed" ? "pl-[calc(var(--mac-safe)+16px)]" : "pl-4"
          } pr-3`}
        >
          {/* 一级 sidebar 收起后，展开按钮放在二级 sidebar 标题左侧 */}
          {state === "collapsed" ? (
            <SidebarTrigger className="app-no-drag" aria-label="展开侧边栏" />
          ) : null}
          <span className="text-sm font-semibold">数据源</span>
          {dbs ? (
            <span className="ml-auto text-xs text-muted-foreground">
              {dbs.length} 个库
            </span>
          ) : null}
        </header>
        <div className="px-2 pb-1">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <SidebarInput
              placeholder="搜索"
              className="border-transparent bg-sidebar-accent pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <SidebarGroup className="p-0">
            <SidebarMenu>
              {dbs?.map((db) => {
                const tables = (tablesByDb[db.name] ?? []).filter((t) =>
                  t.name.toLowerCase().includes(kw),
                );
                // 搜索时隐藏没有匹配表的库
                if (kw && tables.length === 0) return null;
                return (
                  <Collapsible
                    key={db.name}
                    className="group/collapsible"
                    open={!collapsed.has(db.name) || !!kw}
                    onOpenChange={(o) =>
                      setCollapsed((prev) => {
                        const next = new Set(prev);
                        if (o) next.delete(db.name);
                        else next.add(db.name);
                        return next;
                      })
                    }
                  >
                    <SidebarMenuItem>
                      {/* 一级：库 */}
                      <CollapsibleTrigger
                        render={
                          <SidebarMenuButton className="text-muted-foreground hover:text-foreground" />
                        }
                      >
                        <DatabaseIcon className="size-3.5 shrink-0" />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">
                          {db.name}
                        </span>
                        <ChevronRightIcon className="shrink-0 text-muted-foreground/70 transition-transform group-data-[open]/collapsible:rotate-90" />
                      </CollapsibleTrigger>
                      {/* 二级：表 */}
                      <CollapsibleContent>
                        <SidebarMenuSub className="mr-0 ml-4 border-sidebar-border/60">
                          {tables.length === 0 ? (
                            <li className="py-1 text-xs text-foreground/40">
                              空数据库
                            </li>
                          ) : (
                            tables.map((t) => (
                              <SidebarMenuSubItem key={t.name}>
                                <SidebarMenuSubButton
                                  isActive={
                                    selected?.db === db.name &&
                                    selected.table === t.name
                                  }
                                  render={
                                    <button
                                      type="button"
                                      className="flex w-full items-center justify-between gap-2 text-left"
                                    />
                                  }
                                  onClick={() =>
                                    onSelect({ db: db.name, table: t.name })
                                  }
                                >
                                  <span className="min-w-0 flex-1 truncate">
                                    {t.name}
                                  </span>
                                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                    {t.rowCount < 0
                                      ? "?"
                                      : t.rowCount.toLocaleString()}
                                  </span>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                            ))
                          )}
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </SidebarMenuItem>
                  </Collapsible>
                );
              })}
              {dbs && dbs.length === 0 ? (
                <li className="px-2 py-4 text-sm text-foreground/50">
                  还没有数据库，在右侧「总览」创建
                </li>
              ) : null}
            </SidebarMenu>
          </SidebarGroup>
        </nav>
      </div>
    </aside>
  );
}

export default DatasourcesSidebar;
