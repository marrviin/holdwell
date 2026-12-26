import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  type ColumnDef,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { CheckIcon, CopyIcon } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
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
/** 单元格 px-2 内边距 + 1px 余量 */
const CELL_PAD = 17;
/** 超过这个长度的值点击后弹底部完整值面板 */
const LONG_VALUE = 60;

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
        meta: { numeric: NUMERIC_TYPE.test(types?.[i] ?? "") } satisfies GridMeta,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columnsKey],
  );
  const table = useReactTable({
    data: rows,
    columns: columnDefs,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
  });

  // 列宽自适应：按表头（中文名与原列名取宽者）与当前页内容量宽（canvas
  // measureText），翻页不重算；元数据加载后重算一次
  const [widths, setWidths] = useState<number[]>([]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const metaKey = columns.map((c) => columnMeta?.[c]?.title ?? "").join("|");
  useLayoutEffect(() => {
    if (columns.length === 0) {
      setWidths([]);
      return;
    }
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return;
    ctx.font =
      '13px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
    setWidths(
      columns.map((c) => {
        const meta = columnMeta?.[c];
        let w = Math.max(
          ctx.measureText(c).width,
          ctx.measureText(meta?.title ?? "").width,
        );
        for (const row of rowsRef.current) {
          const v = row[c];
          if (v !== null && v !== undefined) {
            w = Math.max(w, ctx.measureText(displayValue(v)).width);
            if (w > MAX_COL_W - CELL_PAD) break;
          }
        }
        return Math.min(MAX_COL_W, Math.max(MIN_COL_W, Math.ceil(w) + CELL_PAD));
      }),
    );
  }, [columnsKey, metaKey]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const minWidth = GUTTER_W + widths.reduce((a, b) => a + b, 0);
  const selectedValue = selected
    ? rows[selected.row - offset]?.[selected.col]
    : undefined;
  const selectedRaw =
    selectedValue === null || selectedValue === undefined
      ? ""
      : String(selectedValue);
  const showValuePanel =
    selected !== null &&
    (selectedRaw.length > LONG_VALUE || selectedRaw.includes("\n"));
  const [copied, setCopied] = useState(false);

  return (
    <>
      {/* table-container 默认 overflow-x-auto 会截获横向滚动、破坏粘性行号，
          这里改为由外层滚动容器统一承担两个方向 */}
      <div
        ref={scrollRef}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto bg-card outline-none focus-visible:ring-1 focus-visible:ring-ring/40 [&_[data-slot=table-container]]:overflow-visible"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
            copySelected();
          }
        }}
      >
        <Table className="table-fixed" style={{ minWidth }}>
          <colgroup>
            <col style={{ width: GUTTER_W }} />
            {widths.map((w, i) => (
              <col key={columns[i]} style={{ width: w }} />
            ))}
          </colgroup>
          <TableHeader>
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id} className="hover:bg-transparent">
                {/* 序号列表头：吸顶 + 横向吸左 */}
                <TableHead className="sticky left-0 top-0 z-20 w-14 min-w-14 bg-card text-right text-[13px] font-medium text-muted-foreground">
                  #
                </TableHead>
                {hg.headers.map((h) => {
                  const numeric = (h.column.columnDef.meta as GridMeta)
                    .numeric;
                  const meta = columnMeta?.[h.column.id];
                  return (
                    <TableHead
                      key={h.id}
                      className={`sticky top-0 z-10 bg-card px-0 text-[13px] font-medium text-muted-foreground ${
                        numeric ? "text-right" : ""
                      }`}
                      title={meta?.description || undefined}
                    >
                      <button
                        className={`flex h-10 w-full items-center gap-1 px-2 text-left hover:bg-sidebar-accent ${
                          numeric ? "justify-end" : ""
                        }`}
                        onClick={() => onSort?.(h.column.id)}
                      >
                        {meta?.title ? (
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
                          <span className="truncate">{h.column.id}</span>
                        )}
                        {orderBy === h.column.id ? (
                          <span aria-hidden>
                            {orderDir === "asc" ? "↑" : "↓"}
                          </span>
                        ) : null}
                      </button>
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => {
              const abs = offset + row.index;
              return (
                <TableRow key={row.id} className="group/row">
                  {/* 行号列：吸顶表头下滑时被盖住、横向滚动时固定在左侧 */}
                  <TableCell className="sticky left-0 z-[1] w-14 min-w-14 border-b border-border/50 bg-card p-0">
                    <div
                      className={`flex h-9 w-full items-center justify-end px-2 text-xs tabular-nums text-muted-foreground/50 group-hover/row:bg-muted/50 ${
                        selected?.row === abs ? "text-foreground" : ""
                      }`}
                    >
                      {abs + 1}
                    </div>
                  </TableCell>
                  {row.getVisibleCells().map((cell) => {
                    const numeric = (
                      cell.column.columnDef.meta as GridMeta
                    ).numeric;
                    const isSel =
                      selected?.row === abs &&
                      selected.col === cell.column.id;
                    const v = row.original[cell.column.id];
                    return (
                      <TableCell
                        key={cell.id}
                        className={`h-9 overflow-hidden px-2 py-0 text-[13px] text-foreground/80 ${
                          numeric ? "text-right tabular-nums" : ""
                        } ${isSel ? "ring-1 ring-ring ring-inset" : ""}`}
                        onClick={() => {
                          setSelected({ row: abs, col: cell.column.id });
                          scrollRef.current?.focus({ preventScroll: true });
                          setCopied(false);
                        }}
                      >
                        <div className="truncate">
                          {v === null || v === undefined ? (
                            <span className="italic text-muted-foreground/40">
                              NULL
                            </span>
                          ) : (
                            displayValue(v)
                          )}
                        </div>
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
            {rows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length + 1}
                  className="h-9 px-4 py-3 text-sm text-foreground/50"
                >
                  空表
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      {/* 长值查看面板：点击超长单元格时展示完整原始值 */}
      {showValuePanel ? (
        <div className="flex h-24 shrink-0 flex-col border-t border-border bg-card">
          <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-1">
            <span className="text-xs text-muted-foreground">
              第 {selected!.row + 1} 行 · {selected!.col}
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                copySelected();
                setCopied(true);
              }}
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
              {copied ? "已复制" : "复制"}
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-3 py-1.5 text-sm whitespace-pre-wrap text-foreground/80">
            {selectedRaw}
          </div>
        </div>
      ) : null}
    </>
  );
}

export default TableGrid;
