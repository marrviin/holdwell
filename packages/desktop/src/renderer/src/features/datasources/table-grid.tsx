import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  type ColumnDef,
  type ColumnSizingState,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpDownIcon,
  CheckIcon,
  CopyIcon,
} from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@holdwell/ui/components/resizable";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@holdwell/ui/components/table";

const GUTTER_W = 56;
const MIN_COL_W = 56;
const MAX_COL_W = 320;
/** 单元格 px-3 内边距 + 1px 余量 */
const CELL_PAD = 25;
/** 表头 px-3 两侧 24 + 排序图标 12 + gap 4 + 字体渲染偏差余量 */
const HEADER_PAD = 52;
const SANS_13 =
  '13px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO_10 = "10px ui-monospace, SFMono-Regular, Menlo, monospace";

interface GridColumnMeta {
  title?: string;
  description?: string;
}

interface TableGridProps {
  columns: string[];
  /** 与 columns 一一对应的 SQLite 列类型（INT/TEXT/...） */
  types?: string[];
  rows: Record<string, unknown>[];
  /** 列中文名/说明（来自 sidecar 元数据），表头展示中文名 + 原列名 */
  columnMeta?: Record<string, GridColumnMeta>;
  /** 当前页起始绝对行号（0 基），行号列显示 offset + index + 1 */
  offset?: number;
  orderBy?: string | null;
  orderDir?: "asc" | "desc";
  onSort?: (column: string) => void;
}

const NUMERIC_TYPE = /^(INT|REAL|NUMERIC|FLOAT|DOUBLE|DECIMAL)/i;

/** ISO 时间串的展示格式化（仅展示层，复制仍是原始值） */
function displayValue(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "string") {
    const m = v.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?/);
    if (m) return `${m[1]} ${m[2]}`;
    return v;
  }
  return String(v);
}

interface GridMeta {
  numeric: boolean;
}

type Row = Record<string, unknown>;

/** 数据网格（shadcn Data Table）：行号列 + 列宽自适应 + 单元格选中复制。
 *  排序/分页均为服务端命令驱动（manual），行号列为粘性首列。 */
function TableGrid({
  columns,
  types,
  rows,
  columnMeta,
  offset = 0,
  orderBy,
  orderDir,
  onSort,
}: TableGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  // 列定义（列模型）：数值列带 meta，供表头/单元格右对齐使用
  const columnsKey = columns
    .map((c, i) => `${c}:${types?.[i] ?? ""}`)
    .join("|");
  const columnDefs = useMemo<ColumnDef<Row>[]>(
    () =>
      columns.map((c, i) => ({
        id: c,
        accessorKey: c,
        meta: {
          numeric: NUMERIC_TYPE.test(types?.[i] ?? ""),
        } satisfies GridMeta,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnsKey],
  );
  // 列宽自适应：按表头（中文名与原列名取宽者）与当前页内容量宽（canvas
  // measureText），翻页不重算。结果直接种进 TanStack 的 columnSizing——
  // 拖拽以此为基准增量更新；换列/换表时重算，用户拖过的宽度随之重置
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>({});
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const measureCol = (c: string): number => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return MIN_COL_W;
    const meta = columnMeta?.[c];
    // 内容量宽（13px sans）
    ctx.font = SANS_13;
    let content = 0;
    for (const row of rowsRef.current) {
      const v = row[c];
      if (v !== null && v !== undefined) {
        content = Math.max(content, ctx.measureText(displayValue(v)).width);
        if (content > MAX_COL_W - CELL_PAD) break;
      }
    }
    // 表头量宽：中文名 13px / 原列名 10px mono 取宽者，须完整展示不截断
    const titleW = ctx.measureText(meta?.title ?? "").width;
    ctx.font = MONO_10;
    const idW = ctx.measureText(c).width;
    const header = Math.max(titleW, idW) + HEADER_PAD;
    return Math.min(
      MAX_COL_W,
      Math.max(MIN_COL_W, Math.ceil(content) + CELL_PAD, Math.ceil(header)),
    );
  };
  const metaKey = columns.map((c) => columnMeta?.[c]?.title ?? "").join("|");
  useLayoutEffect(() => {
    if (columns.length === 0) {
      setColumnSizing({});
      return;
    }
    setColumnSizing(Object.fromEntries(columns.map((c) => [c, measureCol(c)])));
  }, [columnsKey, metaKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const table = useReactTable({
    data: rows,
    columns: columnDefs,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    columnResizeMode: "onChange",
    defaultColumn: { minSize: MIN_COL_W },
    state: { columnSizing },
    onColumnSizingChange: setColumnSizing,
  });

  // 选中的单元格（绝对行索引 + 列名）
  const [selected, setSelected] = useState<{
    row: number;
    col: string;
  } | null>(null);
  useLayoutEffect(() => setSelected(null), [offset, columnsKey]);

  const copySelected = () => {
    if (!selected) return;
    const v = rows[selected.row - offset]?.[selected.col];
    void navigator.clipboard.writeText(
      v === null || v === undefined ? "" : String(v),
    );
  };

  // 生效列宽：TanStack columnSizing（自适应初值 + 用户拖拽）
  const effWidths = columns.map((c) => columnSizing[c] ?? MIN_COL_W);
  const minWidth = GUTTER_W + effWidths.reduce((a, b) => a + b, 0);
  const selectedValue = selected
    ? rows[selected.row - offset]?.[selected.col]
    : undefined;
  const selectedRaw =
    selectedValue === null || selectedValue === undefined
      ? ""
      : String(selectedValue);
  const showValuePanel = selected !== null;
  const [copied, setCopied] = useState(false);

  return (
    <ResizablePanelGroup
      orientation="vertical"
      className="min-h-0 flex-1 items-stretch"
    >
      {/* 表格面板；value 面板出现后可拖拽分割线调整高度。
          table-container 默认 overflow-x-auto 会截获横向滚动、破坏粘性行号，
          这里改为由外层滚动容器统一承担两个方向 */}
      <ResizablePanel minSize="30">
        <div
          ref={scrollRef}
          tabIndex={0}
          className="h-full overflow-auto bg-card outline-none focus-visible:ring-1 focus-visible:ring-ring/40 [&_[data-slot=table-container]]:overflow-visible"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
              copySelected();
            }
          }}
        >
          <Table className="table-fixed" style={{ minWidth }}>
            <colgroup>
              <col style={{ width: GUTTER_W }} />
              {effWidths.map((w, i) => (
                <col key={columns[i]} style={{ width: w }} />
              ))}
            </colgroup>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow
                  key={hg.id}
                  className="hover:bg-transparent border-b-0"
                >
                  {/* 序号列表头：吸顶 + 横向吸左。表头底色实底 bg-muted（粘性滚动的
                    内容必须从实底下穿过），下边框压过数据行的发丝线形成层级 */}
                  <TableHead className="sticky left-0 top-0 z-20 w-14 min-w-14 border-b border-r border-border/60 bg-muted px-0 pr-3 text-right text-[13px] font-medium text-muted-foreground">
                    <span className="flex flex-col justify-center leading-tight">
                      <span>序号</span>
                      <span className="font-mono text-[10px] font-normal leading-4 text-muted-foreground/70">
                        #
                      </span>
                    </span>
                  </TableHead>
                  {hg.headers.map((h) => {
                    const numeric = (h.column.columnDef.meta as GridMeta)
                      .numeric;
                    const meta = columnMeta?.[h.column.id];
                    return (
                      <TableHead
                        key={h.id}
                        className={`sticky top-0 z-10 border-b border-r border-border/60 bg-muted px-0 text-[13px] font-medium text-muted-foreground last:border-r-0 ${
                          numeric ? "text-right" : ""
                        }`}
                        title={meta?.description || undefined}
                      >
                        <button
                          className={`group/th flex h-10 w-full items-center gap-1 px-3 text-left hover:bg-sidebar-accent ${
                            numeric ? "justify-end" : ""
                          }`}
                          onClick={() => onSort?.(h.column.id)}
                        >
                          {/* 排序图标：数值列放文字左侧（贴右边缘，表头与单元格对齐），
                          文本列放右侧（文字贴左边缘不受影响）；未排序时透明占位 */}
                          {(() => {
                            const sortIcon =
                              orderBy === h.column.id ? (
                                orderDir === "asc" ? (
                                  <ArrowUpIcon className="size-3 shrink-0 text-primary" />
                                ) : (
                                  <ArrowDownIcon className="size-3 shrink-0 text-primary" />
                                )
                              ) : (
                                <ArrowUpDownIcon className="size-3 shrink-0 text-muted-foreground/50 opacity-0 transition-opacity group-hover/th:opacity-100" />
                              );
                            const titleSpan = meta?.title ? (
                              <span
                                className={`flex min-w-0 flex-col justify-center leading-tight ${
                                  numeric ? "items-end" : "items-start"
                                }`}
                              >
                                <span className="truncate">{meta.title}</span>
                                <span className="truncate font-mono text-[10px] font-normal text-muted-foreground/70">
                                  {h.column.id}
                                </span>
                              </span>
                            ) : (
                              <span
                                className={`truncate ${
                                  numeric ? "text-right" : ""
                                }`}
                              >
                                {h.column.id}
                              </span>
                            );
                            return (
                              <>
                                {numeric ? (
                                  <>
                                    {sortIcon}
                                    {titleSpan}
                                  </>
                                ) : (
                                  <>
                                    {titleSpan}
                                    {sortIcon}
                                  </>
                                )}
                              </>
                            );
                          })()}
                        </button>
                        {/* 列宽拖拽把手：压住右边框，hover/拖拽时高亮，双击恢复自适应宽。
                          touch-none + mousedown preventDefault（TanStack 内部处理）防文字选中 */}
                        <div
                          aria-label="调整列宽"
                          role="separator"
                          aria-orientation="vertical"
                          className={`absolute inset-y-0 right-0 z-20 w-2 cursor-col-resize touch-none select-none after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-transparent after:transition-colors hover:after:bg-primary/40 ${
                            h.column.getIsResizing() ? "after:bg-primary" : ""
                          }`}
                          onMouseDown={h.getResizeHandler()}
                          onTouchStart={h.getResizeHandler()}
                          onDoubleClick={() => {
                            setColumnSizing((prev) => ({
                              ...prev,
                              [h.column.id]: measureCol(h.column.id),
                            }));
                          }}
                        />
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            {/* shadcn TableBody 默认去掉最后一行的 border，这里恢复成闭合网格 */}
            <TableBody className="[&_tr:last-child]:border-b">
              {table.getRowModel().rows.map((row) => {
                const abs = offset + row.index;
                return (
                  <TableRow
                    key={row.id}
                    className="group/row border-border/50 hover:bg-sidebar-accent/40"
                  >
                    {/* 行号列：吸顶表头下滑时被盖住、横向滚动时固定在左侧 */}
                    <TableCell className="sticky left-0 z-[1] w-14 min-w-14 border-b border-r border-border/50 bg-card p-0">
                      <div
                        className={`flex h-9 w-full items-center justify-end px-3 text-xs tabular-nums text-muted-foreground/50 transition-colors group-hover/row:bg-sidebar-accent/40 ${
                          selected?.row === abs ? "text-foreground" : ""
                        }`}
                      >
                        {abs + 1}
                      </div>
                    </TableCell>
                    {row.getVisibleCells().map((cell) => {
                      const numeric = (cell.column.columnDef.meta as GridMeta)
                        .numeric;
                      const isSel =
                        selected?.row === abs &&
                        selected.col === cell.column.id;
                      const v = row.original[cell.column.id];
                      return (
                        <TableCell
                          key={cell.id}
                          className={`h-9 overflow-hidden border-r border-border/40 px-3 py-0 text-[13px] text-foreground/85 last:border-r-0 ${
                            numeric ? "text-right tabular-nums" : ""
                          } ${isSel ? "bg-info/10" : ""}`}
                          onClick={() => {
                            setSelected({ row: abs, col: cell.column.id });
                            scrollRef.current?.focus({ preventScroll: true });
                            setCopied(false);
                          }}
                        >
                          {/* 数值列内容右贴齐（td 的 text-right 管不到 flex 子项），
                            截断同样必须放在文本元素上——flex 容器上 text-ellipsis 不生效 */}
                          <div
                            className={`flex h-9 items-center ${
                              numeric ? "justify-end" : ""
                            }`}
                          >
                            {v === null || v === undefined ? (
                              <span className="truncate italic text-muted-foreground/35">
                                NULL
                              </span>
                            ) : (
                              <span className="truncate">
                                {displayValue(v)}
                              </span>
                            )}
                          </div>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
              {rows.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell
                    colSpan={columns.length + 1}
                    className="py-10 text-center text-sm text-muted-foreground"
                  >
                    空表
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
      </ResizablePanel>

      {/* 值预览面板：选中任意单元格即展示完整原始值，高度可拖拽调整 */}
      {showValuePanel ? (
        <>
          <ResizableHandle className="h-1.5 w-full rounded-none border-t border-border bg-transparent transition-colors aria-[orientation=horizontal]:h-1.5 hover:bg-sidebar-accent/60" />
          <ResizablePanel defaultSize="25" minSize="10" maxSize="70">
            <div className="flex h-full flex-col bg-card">
              <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-1">
                <span className="text-xs text-muted-foreground">
                  第 {selected!.row + 1} 行 · {selected!.col}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={copied ? "已复制" : "复制"}
                  title={copied ? "已复制" : "复制"}
                  onClick={() => {
                    copySelected();
                    setCopied(true);
                  }}
                >
                  {copied ? <CheckIcon /> : <CopyIcon />}
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto px-3 py-1.5 text-sm whitespace-pre-wrap text-foreground/80">
                {selectedValue === null || selectedValue === undefined ? (
                  <span className="italic text-muted-foreground/35">NULL</span>
                ) : (
                  selectedRaw
                )}
              </div>
            </div>
          </ResizablePanel>
        </>
      ) : null}
    </ResizablePanelGroup>
  );
}

export default TableGrid;
