import { useEffect, useMemo, useState } from "react";

import { Card, CardContent } from "@holdwell/ui/components/card";
import {
  HeatmapChart,
  HeatmapCells,
  HeatmapInteractionBoundary,
  HeatmapInteractionProvider,
  HeatmapTooltip,
  type HeatmapColumn,
} from "@holdwell/ui/components/charts";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import type { TaskInfo } from "./types";

interface HeatmapDay {
  /** 本地日期 YYYY-MM-DD */
  date: string;
  total: number;
  ok: number;
  fail: number;
  stopped: number;
}

const DAYS = 365;

/** 每日成败明细（tooltip 文案用）：date → 明细 */
function dayKey(date: Readonly<Date>): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/**
 * 任务执行热力图（shadcn.io chart-kit HeatmapChart）：近一年每日执行次数，
 * 列=周（周日起始）、行=星期几，强度=当日执行次数（levelColors 五档色阶）。
 * 全部失败的日子以破坏色标记（单元格级 color 覆盖）。
 * 无任何执行记录时不渲染。
 */
function TaskHeatmap({ task }: { task: TaskInfo }) {
  const [days, setDays] = useState<HeatmapDay[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dispatch<{ days: HeatmapDay[] }>("task_heatmap", { id: task.id, days: DAYS })
      .then((r) => {
        setDays(r.days);
        setError(null);
      })
      .catch((e) => {
        setDays([]);
        setError(cleanDispatchError(e));
      });
  }, [task.id, task.lastRun?.id, task.lastRun?.status]);

  const columns: HeatmapColumn[] = useMemo(() => {
    if (!days || days.length === 0) return [];
    // 周日对齐补头、补齐尾周；count 小数位编码全部失败（引擎色阶阈值 1/4 不受影响）
    const start = new Date(`${days[0].date}T00:00:00`);
    const bins: { count: number; date: Date }[] = [];
    for (let i = start.getDay(); i > 0; i--) {
      const d = new Date(start);
      d.setDate(d.getDate() - i);
      bins.push({ count: 0, date: d });
    }
    for (const d of days) {
      const date = new Date(`${d.date}T00:00:00`);
      // 全部失败的日子以破坏色标记（单元格级 color 覆盖，色阶阈值不参与）
      const allFail = d.total > 0 && d.ok === 0;
      bins.push({
        count: d.total,
        date,
        ...(allFail
          ? {
              color:
                "color-mix(in oklab, var(--destructive) 70%, transparent)",
            }
          : {}),
      });
    }
    const end = new Date(`${days[days.length - 1].date}T00:00:00`);
    let next = end;
    while (bins.length % 7 !== 0) {
      next = new Date(next);
      next.setDate(next.getDate() + 1);
      bins.push({ count: 0, date: next });
    }
    const cols: HeatmapColumn[] = [];
    for (let w = 0; w * 7 < bins.length; w++) {
      cols.push({
        bin: w,
        bins: bins
          .slice(w * 7, w * 7 + 7)
          .map((b, row) => ({ ...b, bin: row })),
      });
    }
    return cols;
  }, [days]);

  const byDate = useMemo(
    () => new Map((days ?? []).map((d) => [d.date, d])),
    [days],
  );

  // 强度色阶：chart-1 五档（与执行详情 waffle 活动卡同语言）；全部失败日破坏色
  const colorScale = useMemo(
    () => (count: number | null | undefined): string => {
      if (count == null || count <= 0) return "var(--bkm-muted)";
      if (!Number.isInteger(count)) {
        return "color-mix(in oklab, var(--destructive) 70%, transparent)";
      }
      if (count >= 8) return "var(--bkm-scale-top)";
      const pct = count >= 4 ? 80 : count >= 2 ? 60 : 35;
      return `color-mix(in oklab, var(--bkm-scale-top) ${pct}%, var(--bkm-muted))`;
    },
    [],
  );

  const formatLabel = useMemo(
    () => (count: number, date: Readonly<Date>): string => {
      const d = byDate.get(dayKey(date));
      if (!d || d.total === 0) return "无执行";
      // 括号中只展示异常数量（失败/停止），全成功时不带括号
      const parts: string[] = [];
      if (d.fail > 0) parts.push(`失败 ${d.fail}`);
      if (d.stopped > 0) parts.push(`停止/中断 ${d.stopped}`);
      const detail = parts.length > 0 ? `（${parts.join(" · ")}）` : "";
      return `执行 ${d.total}${detail}`;
    },
    [byDate],
  );

  const hasRuns = days?.some((d) => d.total > 0) ?? false;
  if (!days || !hasRuns || columns.length === 0) {
    return error ? <p className="text-xs text-destructive">{error}</p> : null;
  }

  return (
    <Card className="shrink-0 gap-1 py-3">
      <CardContent className="flex flex-col px-3">
        <HeatmapInteractionProvider>
          <HeatmapInteractionBoundary>
            {/* 高度随列数自适应（fill 布局下格子铺满且保持方形） */}
            <div style={{ aspectRatio: `${columns.length} / 7` }}>
              <HeatmapChart
                ariaLabel={`${task.name} 每日执行热力图`}
                data={columns}
                colorScale={colorScale}
                levelColors={[
                  "var(--muted)",
                  "var(--chart-scale-02)",
                  "var(--chart-scale-03)",
                  "var(--chart-scale-04)",
                  "var(--bkm-scale-top)",
                ]}
                layout="fill"
                gap={3}
                margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
                animate={false}
              >
              {/* hideGhostCells=false：画出补齐的窗口前方与今天之后的未来日期方块 */}
              <HeatmapCells
                hideGhostCells={false}
                inactiveOpacity={1}
                inactiveScale={1}
              />
              <HeatmapTooltip instant formatLabel={formatLabel} />
              </HeatmapChart>
            </div>
          </HeatmapInteractionBoundary>
        </HeatmapInteractionProvider>
      </CardContent>
    </Card>
  );
}

export default TaskHeatmap;
