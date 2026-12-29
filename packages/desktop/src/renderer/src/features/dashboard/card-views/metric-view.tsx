import type { SqlResult } from "../types";

/**
 * 指标卡：渲染结果首行首列为大数字。
 * 多列/多行结果不报错（聚合 SQL 写多列是常态探索路径），只提示取值口径。
 */
export function MetricView({ data }: { data: SqlResult }) {
  const first = data.rows[0];
  const raw = first ? first[data.columns[0]] : null;

  const text = ((): string => {
    if (raw === null || raw === undefined) return "—";
    if (typeof raw === "number") {
      return Number.isInteger(raw) || Math.abs(raw) >= 1000
        ? raw.toLocaleString("zh-CN")
        : String(raw);
    }
    return String(raw);
  })();

  const extra =
    data.columns.length > 1
      ? "结果多于一列"
      : data.rows.length > 1
        ? "结果多于一行"
        : null;

  return (
    <div className="flex h-full min-h-0 flex-col justify-center px-1">
      <div className="truncate text-3xl font-semibold tracking-tight tabular-nums">
        {text}
      </div>
      {extra ? (
        <div className="mt-1 text-xs text-muted-foreground">{extra}，仅取首行首列</div>
      ) : null}
    </div>
  );
}
