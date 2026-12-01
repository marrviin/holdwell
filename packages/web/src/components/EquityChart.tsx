import { useEffect, useId, useRef, useState } from "react";
import { fmtYuan } from "@/types";

const W = 400;
const H = 130;
const PAD = 10;

export default function EquityChart({
  daily,
  startEquity,
  upTo,
  fill = false,
  spark = false,
}: {
  daily: { date: string; equity: number }[];
  startEquity: number;
  upTo: string;
  /** true = 撑满父容器高度（画布节点内等分剩余空间），false = 固定 110px */
  fill?: boolean;
  /** true = 215 高的紧凑卡：不铺渐变面积，只留细线，避免小高度下变成色块 */
  spark?: boolean;
}) {
  const gradId = useId();
  const [hover, setHover] = useState<number | null>(null);
  // 首次渲染整体描线；之后只绘制最新一段，避免整条线消失重画
  const isInitial = useRef(true);
  useEffect(() => {
    isInitial.current = false;
  });
  const series = daily.filter((d) => d.date <= upTo);

  if (series.length < 2) {
    return (
      <div className="h-[110px] flex items-center text-xs opacity-60">
        交易日数据累积中…
      </div>
    );
  }

  const total = daily.length - 1;
  const min = Math.min(...daily.map((d) => d.equity), startEquity);
  const max = Math.max(...daily.map((d) => d.equity), startEquity);
  const span = Math.max(1e-9, max - min);
  const x = (i: number) => (i / total) * W;
  const y = (v: number) =>
    H - PAD - ((v - min) / span) * (H - PAD * 2);

  const last = series.at(-1)!;
  // 涨红跌绿
  const rising = last.equity >= startEquity;
  const color = rising ? "#ef5350" : "#00D492";

  const line = series
    .map((d, i) => `${i ? "L" : "M"}${x(i)},${y(d.equity)}`)
    .join(" ");
  const area = `${line} L${x(series.length - 1)},${H - PAD} L${x(0)},${H - PAD} Z`;
  const baseY = y(startEquity);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = (e.clientX - rect.left) / rect.width;
    setHover(Math.max(0, Math.min(series.length - 1, Math.round(frac * total))));
  };

  const hp = hover != null ? series[hover] : null;

  const prev = series[series.length - 2];
  const segLen = Math.hypot(
    x(series.length - 1) - x(series.length - 2),
    y(last.equity) - y(prev.equity),
  );
  // 基线不含最新一段（由延伸动画负责），首帧除外
  const baseLine = isInitial.current
    ? line
    : series
        .slice(0, -1)
        .map((d, i) => `${i ? "L" : "M"}${x(i)},${y(d.equity)}`)
        .join(" ");

  return (
    <div
      className={
        fill ? "relative h-full min-h-[34px] overflow-hidden" : "relative h-[110px]"
      }
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className={
          "block w-full [overflow:visible] " + (fill ? "h-full" : "h-[110px]")
        }
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.35" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line
          x1={0}
          y1={baseY}
          x2={W}
          y2={baseY}
          stroke="currentColor"
          strokeOpacity="0.15"
          strokeDasharray="3 3"
        />
        {!spark && <path d={area} fill={`url(#${gradId})`} />}
        <path
          key={isInitial.current ? "initial" : "static"}
          d={baseLine}
          fill="none"
          stroke={color}
          strokeWidth={spark ? 1.2 : 1.6}
          className={isInitial.current ? "chart-draw" : undefined}
        />
        {!isInitial.current && (
          <path
            key={`${series.length}-${last.equity}`}
            d={`M${x(series.length - 2)},${y(prev.equity)} L${x(series.length - 1)},${y(last.equity)}`}
            fill="none"
            stroke={color}
            strokeWidth={spark ? 1.2 : 1.6}
            strokeLinecap="round"
            className="chart-draw-seg"
            style={{ "--seg-len": segLen } as React.CSSProperties}
          />
        )}
        {/* 头部光晕：当前点位是整条线上最亮的点 */}
        <circle
          cx={x(series.length - 1)}
          cy={y(last.equity)}
          r={spark ? 7 : 10}
          fill={color}
          opacity="0.10"
        />
        <circle
          cx={x(series.length - 1)}
          cy={y(last.equity)}
          r={spark ? 4 : 5.5}
          fill={color}
          opacity="0.28"
        />
        <circle
          cx={x(series.length - 1)}
          cy={y(last.equity)}
          r={spark ? 2.2 : 3.2}
          fill={color}
        />
        <circle
          cx={x(series.length - 1)}
          cy={y(last.equity)}
          r={spark ? 0.9 : 1.3}
          fill="#fff"
          opacity="0.85"
        />
        {hp && hover != null && (
          <>
            <line
              x1={x(hover)}
              y1={PAD}
              x2={x(hover)}
              y2={H - PAD}
              stroke={color}
              strokeOpacity="0.4"
            />
            <circle cx={x(hover)} cy={y(hp.equity)} r="3" fill={color} />
          </>
        )}
      </svg>
      {hp && hover != null && (
        <div
          className="absolute top-0 pointer-events-none rounded border border-border bg-popover px-2 py-0.5 whitespace-nowrap font-mono text-[11px]"
          style={{
            left: `${Math.min(85, Math.max(0, (x(hover) / W) * 100))}%`,
          }}
        >
          {hp.date} · {fmtYuan(hp.equity)}
        </div>
      )}
    </div>
  );
}
