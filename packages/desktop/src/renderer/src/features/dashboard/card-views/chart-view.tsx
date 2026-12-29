import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";

import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@holdwell/ui/components/chart";

import type { DashboardDisplay, SqlResult } from "../types";

/**
 * 图表卡：首列为 x 轴（日期/类目），次列为值，单系列主色 --chart-1。
 * x 展示层收敛 ISO 时间串，值统一转数字（非数字跳过该行）。
 */

interface Point {
  x: string;
  value: number;
}

function toPoints(data: SqlResult): Point[] {
  const [xCol, yCol] = data.columns;
  const points: Point[] = [];
  for (const row of data.rows) {
    const rawX = xCol ? row[xCol] : null;
    const rawY = yCol ? row[yCol] : null;
    if (rawX === null || rawX === undefined || rawY === null || rawY === undefined)
      continue;
    const v = Number(rawY);
    if (!Number.isFinite(v)) continue;
    const m =
      typeof rawX === "string"
        ? rawX.match(/^(\d{4}-\d{2}-\d{2})T/)
        : null;
    points.push({ x: m ? m[1] : String(rawX), value: v });
  }
  return points;
}

const yTickFormatter = (v: number): string =>
  new Intl.NumberFormat("zh-CN", { notation: "compact" }).format(v);

function ChartViewInner({
  display,
  data,
}: {
  display: DashboardDisplay;
  data: SqlResult;
}) {
  const points = toPoints(data);
  const yCol = data.columns[1] ?? "value";
  const config = {
    value: { label: yCol, color: "var(--chart-1)" },
  } satisfies ChartConfig;

  return (
    <ChartContainer
      config={config}
      className="aspect-auto h-full w-full min-h-0"
    >
      {display === "line" ? (
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="x"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={32}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={48}
            tickFormatter={yTickFormatter}
          />
          <ChartTooltip
            content={<ChartTooltipContent labelKey="x" nameKey="value" />}
          />
          <Line
            dataKey="value"
            type="monotone"
            stroke="var(--color-value)"
            strokeWidth={2}
            dot={false}
          />
        </LineChart>
      ) : (
        <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="x"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={32}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={48}
            tickFormatter={yTickFormatter}
          />
          <ChartTooltip
            content={<ChartTooltipContent labelKey="x" nameKey="value" />}
          />
          <Bar dataKey="value" fill="var(--color-value)" radius={4} />
        </BarChart>
      )}
    </ChartContainer>
  );
}

export function ChartView(props: {
  display: DashboardDisplay;
  data: SqlResult;
}) {
  const points = toPoints(props.data);
  if (points.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
        无可绘制的数值行（需首列为类目/日期、次列为数字）
      </div>
    );
  }
  return <ChartViewInner {...props} />;
}
