import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { motion } from "motion/react";
import { Tooltip } from "radix-ui";
import NumberTicker from "@/components/NumberTicker";
import { LayoutTextFlip } from "@/components/ui/layout-text-flip";
import EquityChart from "@/components/EquityChart";
import { cn } from "@/lib/utils";
import {
  fmtPct,
  fmtYuan,
  type EventLeg,
  type EventItem,
  type StrategyCard as CardData,
} from "@/types";

const UP = "#ef5350"; // 红涨
const DOWN = "#00D492"; // 绿跌
const FLAT = "#71717a";

function fillText(f: {
  date: string;
  side: string;
  name: string;
  qty: number;
  price: number;
}) {
  return `${f.date.slice(5)} ${f.side === "BUY" ? "买入" : "卖出"} ${f.name} ${f.qty}份 ¥${f.price.toFixed(2)}`;
}

export default function StrategyCard({
  card,
  day,
  index = 0,
  ended = false,
}: {
  card: CardData;
  day: string | null;
  index?: number;
  ended?: boolean;
}) {
  // 持仓方块可视数量随容器宽度自适应（预留 +N 指示位）
  const holdingsRef = useRef<HTMLDivElement>(null);
  const [maxVisible, setMaxVisible] = useState(99);
  useEffect(() => {
    const el = holdingsRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const fit = Math.floor((el.clientWidth - 26) / 26);
      setMaxVisible(Math.max(1, fit));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const snap = day
    ? card.daily.filter((d) => d.date <= day).at(-1)
    : card.daily.at(-1);
  if (!snap) return null;

  const pnl = snap.equity - card.startEquity;
  const pnlPct = card.startEquity > 0 ? pnl / card.startEquity : 0;
  const lastFill = card.fills
    .filter((f) => (day ? f.date <= day : true))
    .at(-1);
  const events = card.events
    .filter((e) => (day ? e.date <= day : true) && e.legs?.length)
    .slice(0, 20);

  // 连红/连绿染色：颜色必须和曲线同色（曲线看「相对起始净值」，这里也用同一口径），
  // 强度 = 与它同向的连续天数，连续 3 天起染、7 天到顶
  const series = card.daily.filter((d) => (day ? d.date <= day : true));
  const upColor = pnl >= 0;
  let streak = 0;
  for (let i = series.length - 1; i > 0; i--) {
    const diff = series[i].equity - series[i - 1].equity;
    if (diff === 0) break;
    if ((diff > 0 ? 1 : -1) !== (upColor ? 1 : -1)) break;
    streak++;
  }
  const streakK = Math.min(1, Math.max(0, (streak - 2) / 4));
  const tintRgb = upColor ? "239,83,80" : "0,212,146";

  // 方块：买过的每只股一个，按首次买入顺序；持有中的红涨绿跌，已清仓灰色
  const held = new Map(snap.positions.map((p) => [p.symbol, p]));
  const touched: { symbol: string; name: string }[] = [];
  const seen = new Set<string>();
  for (const f of card.fills) {
    if (day === null || f.date > day || f.side !== "BUY" || seen.has(f.symbol))
      continue;
    seen.add(f.symbol);
    touched.push(f);
  }

  // 溢出时优先从尾部隐藏"已清仓"方块，其次其余方块
  let overflowCount = touched.length - maxVisible;
  // 持仓方块排在前面、已清仓排在后面：这样溢出时先合并的必然是已清仓（灰色）方块
  const sorted = [
    ...touched.filter((f) => held.get(f.symbol)),
    ...touched.filter((f) => !held.get(f.symbol)),
  ];
  const squares = sorted.map((f) => ({
    f,
    p: held.get(f.symbol),
    hidden: false,
  }));
  for (let i = squares.length - 1; i >= 0 && overflowCount > 0; i--) {
    if (!squares[i].p) {
      squares[i].hidden = true;
      overflowCount--;
    }
  }
  for (let i = squares.length - 1; i >= 0 && overflowCount > 0; i--) {
    if (!squares[i].hidden) {
      squares[i].hidden = true;
      overflowCount--;
    }
  }
  const shownSquares = squares.filter((s) => !s.hidden);
  const hiddenCount = squares.length - shownSquares.length;
  const hiddenNames = squares
    .filter((s) => s.hidden)
    .map((s) => `${s.f.symbol} ${s.f.name}`)
    .join("、");

  return (
    <motion.div
      className="h-full"
      initial={{ opacity: 0, y: 28, filter: "blur(8px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.55, delay: index * 0.08, ease: [0.21, 0.47, 0.32, 0.98] }}
    >
    <div className="glass-card relative flex h-full flex-col gap-2 overflow-hidden p-3">
      {streakK > 0.01 && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 transition-opacity duration-500"
          style={{
            background: `radial-gradient(120% 70% at 50% 115%, rgba(${tintRgb},${0.26 * streakK}) 0%, rgba(${tintRgb},${0.08 * streakK}) 45%, rgba(${tintRgb},0) 72%)`,
            boxShadow: `inset 0 0 0 1px rgba(${tintRgb},${0.35 * streakK})`,
          }}
        />
      )}
          {/* 第一行：名称+简介 | 资产+盈亏 */}
          <div className="flex justify-between items-end gap-2 h-[34px]">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className={
                    "w-[7px] h-[7px] rounded-full shrink-0 " +
                    (card.status === "active" && !ended ? "animate-breathe" : "")
                  }
                  style={{
                    background:
                      card.status === "active" && !ended ? "#00D492" : FLAT,
                  }}
                />
                <div className="text-sm font-semibold leading-tight">{card.name}</div>
              </div>
              <div className="text-[10px] leading-tight opacity-60 truncate max-w-[200px]">
                {card.description}
              </div>
            </div>
            <div className="text-right shrink-0 tabular-nums font-mono">
              <div
                className="text-base font-semibold leading-tight"
                style={{ color: pnl >= 0 ? UP : DOWN }}
              >
                <NumberTicker value={snap.equity} />
              </div>
              <div
                className="flex items-baseline justify-end gap-1.5 text-[10px]"
                style={{ color: pnl >= 0 ? UP : DOWN }}
              >
                <span>{(pnl >= 0 ? "+" : "") + fmtYuan(pnl)}</span>
                <span>{(pnlPct >= 0 ? "+" : "") + fmtPct(pnlPct)}</span>
              </div>
            </div>
          </div>

          {/* 第二行：持仓方块 + 最新成交（不换行，右侧文字超出省略） */}
          <div className="flex items-center gap-2 h-[16px]">
            <Tooltip.Provider delayDuration={100}>
              <div
                ref={holdingsRef}
                className="flex flex-nowrap gap-2 items-center min-w-0 flex-1 overflow-hidden"
              >
                {touched.length === 0 && (
                  <span className="text-xs opacity-60">空仓</span>
                )}
                {shownSquares.map(({ f, p }) => {
                  const bg = p
                    ? p.pnlPct > 0
                      ? UP
                      : p.pnlPct < 0
                        ? DOWN
                        : FLAT
                    : FLAT;
                  return (
                    <Tooltip.Root key={f.symbol}>
                      <Tooltip.Trigger asChild>
                        <motion.span
                          initial={{ scale: 0.2, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          transition={{ type: "spring", stiffness: 420, damping: 17 }}
                          className="block w-[18px] h-[18px] rounded cursor-default"
                          style={{ background: bg }}
                        />
                      </Tooltip.Trigger>
                      <Tooltip.Portal>
                        <Tooltip.Content
                          sideOffset={6}
                          collisionPadding={8}
                          className="z-50 w-max max-w-[240px] rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md"
                        >
                          <div className="flex items-baseline gap-2">
                            <span className="text-xs font-semibold">
                              {p ? p.name : f.name}
                            </span>
                            <span className="text-[10px] font-mono opacity-50">
                              {f.symbol}
                            </span>
                          </div>
                          {p ? (
                            <>
                              <div className="mt-1 flex items-baseline gap-2 text-[11px]">
                                <span>持有 {p.qty} 份</span>
                                <span
                                  className="font-semibold font-mono"
                                  style={{ color: bg }}
                                >
                                  {fmtPct(p.pnlPct)}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11px] opacity-60 font-mono tabular-nums">
                                成本 ¥{p.avgCost.toFixed(2)} → 现价 ¥
                                {p.markPrice.toFixed(2)}
                              </div>
                            </>
                          ) : (
                            <div className="mt-1 text-[11px] opacity-60">
                              已清仓
                            </div>
                          )}
                          <Tooltip.Arrow className="fill-popover" />
                        </Tooltip.Content>
                      </Tooltip.Portal>
                    </Tooltip.Root>
                  );
                })}
                {hiddenCount > 0 && (
                  <span
                    title={`另有 ${hiddenCount} 只：${hiddenNames}`}
                    className="shrink-0 rounded bg-zinc-800 px-1 font-mono text-[9px] leading-3.5 text-zinc-400 cursor-default"
                  >
                    +{hiddenCount}
                  </span>
                )}
              </div>
            </Tooltip.Provider>
            <LayoutTextFlip
              value={lastFill ? fillText(lastFill) : "暂无成交"}
              className="ml-auto min-w-0 justify-end text-right text-[10px] opacity-60 truncate"
            />
          </div>

          <div className="min-h-0 flex-1">
            <EquityChart
              fill
              spark
              daily={card.daily}
              startEquity={card.startEquity}
              upTo={snap.date}
            />
          </div>

          {/* 事件流：固定高度滚动，条件单按 列：方向图标 | 目标 | 触发条件 | 数量 */}
          <div className="flex h-[58px] flex-col gap-0.5 overflow-y-auto pr-1">
            {events.length === 0 && (
              <span className="text-[11px] opacity-60">暂无事件</span>
            )}
            {events.flatMap((e, i) => renderEventRows(e, i))}
          </div>
    </div>
    </motion.div>
  );
}

function TriggerText({ leg }: { leg: EventLeg }) {
  if (leg.triggerOp != null && leg.triggerValue != null) {
    return (
      <>
        <span className="inline-block align-middle relative -top-[2px] mr-[3px]">
          {leg.triggerOp === ">=" ? "≥" : "≤"}
        </span>
        ¥{leg.triggerValue.toFixed(2)}
      </>
    );
  }
  if (leg.price != null) return <>¥{leg.price.toFixed(2)}</>;
  return <>—</>;
}

function sizeText(leg: EventLeg) {
  return leg.qty != null ? `${leg.qty}份` : "—";
}

function actionColor(action: string) {
  return action === "创建"
    ? "bg-sky-400"
    : action === "成交"
      ? "bg-emerald-400"
      : "bg-zinc-500";
}

function renderEventRows(e: EventItem, keyBase: number) {
  const meta = (
    <span
      title={e.action}
      className={cn(
        "h-2.5 w-2.5 shrink-0 rounded-[2px]",
        actionColor(e.action),
      )}
    />
  );
  const keyId = `${e.orderId ?? keyBase}-${e.date}-${e.action}`;

  if (!e.legs?.length) {
    return [
      <div
        key={keyId}
        className="flex h-4 shrink-0 items-center gap-1.5 text-[11px]"
        title={e.detail}
      >
        {meta}
        <span className="truncate text-zinc-300">{e.detail}</span>
      </div>,
    ];
  }

  return e.legs.map((leg, li) => (
    <div
      key={`${keyId}-${leg.side}-${leg.symbol}-${li}`}
      className="flex h-4 shrink-0 items-center gap-1.5 text-[11px]"
      title={e.detail}
    >
      {meta}
      {leg.side === "BUY" ? (
        <Plus className="h-3 w-3 shrink-0 text-up" />
      ) : (
        <Minus className="h-3 w-3 shrink-0 text-down" />
      )}
      <span className="flex-1 truncate text-zinc-300">
        {leg.symbol} {leg.name}
      </span>
      <span className="w-14 shrink-0 text-right font-mono text-[10px] tabular-nums text-zinc-400">
        <TriggerText leg={leg} />
      </span>
      <span className="w-12 shrink-0 text-right font-mono text-[10px] tabular-nums text-zinc-300">
        {sizeText(leg)}
      </span>
    </div>
  ));
}
