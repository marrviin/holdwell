import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { sfxNotify } from "@/lib/sfx";
import { fmtPct, type StrategyCard as CardData } from "@/types";

const UP = "#ef5350"; // 红涨
const DOWN = "#00D492"; // 绿跌

const RANK_DEBOUNCE_MS = 500; // 排名动画防抖：换位动画最多按此频率触发

function MiniSpark({ values, color }: { values: number[]; color: string }) {
  const W = 80;
  const H = 28;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1e-9, max - min);
  const pts = values
    .map(
      (_, i) =>
        `${(i / Math.max(1, values.length - 1)) * W},${
          H - 2 - ((values[i] - min) / span) * (H - 4)
        }`,
    )
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="w-20 h-5 shrink-0"
    >
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export default function Leaderboard({
  cards,
  day,
}: {
  cards: CardData[];
  day: string | null;
}) {
  const rows = cards
    .map((c) => {
      const snap = day
        ? c.daily.filter((d) => d.date <= day).at(-1)
        : c.daily.at(-1);
      const equity = snap?.equity ?? c.startEquity;
      const pnlPct =
        c.startEquity > 0 ? (equity - c.startEquity) / c.startEquity : 0;
      const series = (day ? c.daily.filter((d) => d.date <= day) : c.daily).map(
        (d) => d.equity,
      );
      return { card: c, equity, pnlPct, series };
    })
    .sort((a, b) => b.pnlPct - a.pnlPct);

  const byId = useMemo(
    () => new Map(rows.map((r) => [r.card.strategy, r])),
    [rows],
  );
  const sortedIds = useMemo(() => rows.map((r) => r.card.strategy), [rows]);
  const idKey = sortedIds.join(",");

  // 动画节流：排名变化后延迟合并应用，短时间内多次换位只播最后一次
  const [order, setOrder] = useState<string[]>(sortedIds);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOrder(sortedIds), RANK_DEBOUNCE_MS);
    return () => window.clearTimeout(timer.current);
  }, [idKey]);

  const shown = order
    .map((id) => byId.get(id))
    .filter((r) => r !== undefined)
    .concat(rows.filter((r) => !order.includes(r.card.strategy)));

  // 第一名更换 → 提示音（首次挂载不响）
  // 跟随实际渲染的榜首（防抖后的 order），声音与换位动画同步，避免 pct 咬近时的来回翻转空响
  const topId = shown[0]?.card.strategy;
  const prevTopRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (topId === undefined) return;
    if (prevTopRef.current === undefined) {
      prevTopRef.current = topId;
      return;
    }
    if (prevTopRef.current !== topId) {
      prevTopRef.current = topId;
      sfxNotify();
    }
  }, [topId]);

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-sm font-semibold tracking-wide mb-2">排名</div>
      <div className="flex flex-col gap-1">
        {shown.map((r, i) => (
          <motion.div
            key={r.card.strategy}
            layout
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className="flex items-center gap-1.5 h-9 rounded-lg hover:bg-white/[0.03]"
          >
            <span
              className={cn(
                "w-4 shrink-0 text-center font-mono text-xs",
                i === 0 && "font-bold",
              )}
            >
              {i + 1}
            </span>
            <span className="flex-1 min-w-0 truncate text-xs font-medium">
              {r.card.name}
            </span>
            <div className="flex items-center gap-0.5 shrink-0">
              {r.series.length >= 2 ? (
                <MiniSpark
                  values={r.series}
                  color={r.pnlPct >= 0 ? UP : DOWN}
                />
              ) : (
                <span className="w-20 shrink-0 text-center text-[10px] text-zinc-600">
                  数据累积中
                </span>
              )}
              <span
                className="w-16 shrink-0 text-right font-mono text-xs tabular-nums"
                style={{ color: r.pnlPct >= 0 ? UP : DOWN }}
              >
                {(r.pnlPct >= 0 ? "+" : "") + fmtPct(r.pnlPct)}
              </span>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
