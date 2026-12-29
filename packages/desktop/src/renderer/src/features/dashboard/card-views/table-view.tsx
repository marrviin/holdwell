import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@holdwell/ui/components/table";
import { ScrollArea } from "@holdwell/ui/components/scroll-area";

import type { SqlResult } from "../types";

/** 展示层格式化：NULL / ISO 时间串收敛，复制仍取原始值 */
function displayValue(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "string") {
    const m = v.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?/);
    if (m) return `${m[1]} ${m[2]}`;
    return v;
  }
  return String(v);
}

/** 明细表卡：全部行列，卡内滚动；数值列右对齐（按首个非空值判断） */
export function TableView({ data }: { data: SqlResult }) {
  const numericCol = new Set(
    data.columns.filter((c) =>
      data.rows.some((r) => typeof r[c] === "number"),
    ),
  );

  return (
    <ScrollArea className="h-full">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow>
            {data.columns.map((c) => (
              <TableHead
                key={c}
                className={
                  numericCol.has(c)
                    ? "text-right font-mono text-xs"
                    : "text-xs"
                }
              >
                {c}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.rows.map((row, i) => (
            <TableRow key={i}>
              {data.columns.map((c) => (
                <TableCell
                  key={c}
                  className={
                    numericCol.has(c)
                      ? "text-right font-mono text-xs tabular-nums"
                      : "text-xs"
                  }
                >
                  {displayValue(row[c])}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {data.truncated ? (
        <div className="px-2 py-1.5 text-xs text-muted-foreground">
          已截断，仅显示前 {data.rowCount} 行
        </div>
      ) : null}
    </ScrollArea>
  );
}
