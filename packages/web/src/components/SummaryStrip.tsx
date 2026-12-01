import { fmtPct, fmtYuan, type StrategyCard as CardData } from "@/types";
import { cn } from "@/lib/utils";

const UP = "#ef5350";
const DOWN = "#00D492";

/** 画框底部的组合总览条：四张策略卡加总，导出视频时也是一屏内的结论 */
export default function SummaryStrip({
  cards,
  day,
}: {
  cards: readonly CardData[];
  day: string | null;
}) {
  const rows = cards.map((c) => {
    const snap = day
      ? c.daily.filter((d) => d.date <= day).at(-1)
      : c.daily.at(-1);
    const equity = snap?.equity ?? c.startEquity;
    const pnl = equity - c.startEquity;
    return {
      card: c,
      equity,
      pnl,
      pnlPct: c.startEquity > 0 ? pnl / c.startEquity : 0,
      mdd: c.maxDrawdown,
    };
  });

  const equity = rows.reduce((s, r) => s + r.equity, 0);
  const start = rows.reduce((s, r) => s + r.card.startEquity, 0);
  const pnl = equity - start;
  const pnlPct = start > 0 ? pnl / start : 0;
  const best = rows.reduce(
    (a, b) => (!a || b.pnlPct > a.pnlPct ? b : a),
    rows[0],
  );
  const worst = rows.reduce(
    (a, b) => (!a || b.pnlPct < a.pnlPct ? b : a),
    rows[0],
  );
  const mdd = rows.reduce((m, r) => Math.max(m, r.mdd), 0);

  const cells: { label: string; value: string; color?: string; sub?: string }[] =
    [
      {
        label: "组合权益",
        value: fmtYuan(equity),
        color: pnl >= 0 ? UP : DOWN,
        sub: `${rows.length} 策略 · ${day ?? "—"}`,
      },
      {
        label: "累计盈亏",
        value: (pnl >= 0 ? "+" : "") + fmtYuan(pnl),
        color: pnl >= 0 ? UP : DOWN,
        sub: (pnlPct >= 0 ? "+" : "") + fmtPct(pnlPct),
      },
      {
        label: "最佳策略",
        value: best?.card.name ?? "—",
        color: UP,
        sub: best ? (best.pnlPct >= 0 ? "+" : "") + fmtPct(best.pnlPct) : undefined,
      },
      {
        label: "最差策略",
        value: worst?.card.name ?? "—",
        color: DOWN,
        sub: worst
          ? (worst.pnlPct >= 0 ? "+" : "") + fmtPct(worst.pnlPct)
          : undefined,
      },
      {
        label: "最大回撤",
        value: fmtPct(mdd),
        color: "#a1a1aa",
        sub: "单策略口径",
      },
    ];

  return (
    <div className="glass-card flex h-full items-stretch px-2 py-4">
      {cells.map((c, i) => (
        <div
          key={c.label}
          className={cn(
            "flex min-w-0 flex-1 flex-col justify-center px-4",
            i > 0 && "border-l border-border",
          )}
        >
          <div className="text-[11px] tracking-wide opacity-55">{c.label}</div>
          <div
            className="mt-1 truncate font-mono text-[17px] font-semibold tabular-nums"
            style={c.color ? { color: c.color } : undefined}
          >
            {c.value}
          </div>
          {c.sub && (
            <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums opacity-50">
              {c.sub}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
