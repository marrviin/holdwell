import { useMemo } from "react";
import { buildTreemap } from "./treemap";
import type { PulseDay, PulseItem } from "./types";

/** 画布尺寸（导出与页面共用，页面用 transform 缩放适配） */
export const BOARD_W = 1080;
export const BOARD_H = 1440;
export const MAP_X = 40;
export const MAP_Y = 138;
export const MAP_W = 1000;
export const MAP_H = 1150;

const FLAT_BAND = 0.3;

export function fmtPct(v: number): string {
  const a = Math.abs(v).toFixed(2);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${a}`;
}

/** 热力色：红涨绿跌，±0.3% 内落灰（中性色是让红绿有冲击力的前提） */
export function heatStyle(chg: number): string {
  const a = Math.abs(chg);
  if (a < FLAT_BAND) return "linear-gradient(158deg,#232730 0%,#12141a 100%)";
  const t = Math.min(a / 10, 1);
  if (chg > 0) {
    const r = Math.round(92 + t * 150);
    const g = Math.round(18 + t * 42);
    const b = Math.round(18 + t * 32);
    return `linear-gradient(158deg,rgb(${r},${g},${b}) 0%,rgb(${Math.round(r * 0.42)},${Math.round(g * 0.5)},${Math.round(b * 0.55)}) 100%)`;
  }
  const r = Math.round(9 + t * 14);
  const g = Math.round(86 + t * 95);
  const b = Math.round(66 + t * 65);
  return `linear-gradient(158deg,rgb(${r},${g},${b}) 0%,rgb(${Math.round(r * 0.5)},${Math.round(g * 0.45)},${Math.round(b * 0.45)}) 100%)`;
}

export function bloomColor(chg: number): string {
  if (Math.abs(chg) < FLAT_BAND) return "rgba(70,80,95,0.12)";
  if (chg > 0) return `rgba(${Math.min(240, 90 + Math.abs(chg) * 14)},40,34,0.30)`;
  return "rgba(16,160,120,0.30)";
}

/** 迷你走势：用确定性的伪随机 + 动量方向生成形状（真实 20 日序列由导出端按 bars 画） */
export function sparkPath(seed: string, chg: number, w = 100, h = 100): string {
  let s = 0;
  for (const ch of seed) s = (s * 31 + ch.charCodeAt(0)) % 2147483648;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const n = 34;
  const pts: number[] = [];
  let v = 0;
  let drift = 0;
  for (let i = 0; i < n; i++) {
    // 趋势占 7 成、噪声占 3 成：看形状能读出涨跌方向，而不是一团锯齿
    drift += (chg / 100) * 0.11;
    v += drift + (rnd() - 0.5) * 0.055;
    pts.push(v);
  }
  const mn = Math.min(...pts);
  const mx = Math.max(...pts);
  const rg = mx - mn || 1;
  return pts
    .map((p, i) => {
      const x = (i / (n - 1)) * w;
      const y = h - ((p - mn) / rg) * h * 0.7 - h * 0.15;
      return `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

function amountText(amount: number): string {
  if (!amount) return "成交 —";
  const yi = amount / 1e8;
  return yi >= 1 ? `成交 ${yi.toFixed(1)}亿` : `成交 ${(amount / 1e4).toFixed(0)}万`;
}

interface Props {
  day: PulseDay;
  screenName: string;
  /** 导出时传真值以关闭 CSS 动画 */
  staticMode?: boolean;
}

export function PulseBoard({ day, screenName, staticMode }: Props) {
  const rects = useMemo(
    () =>
      buildTreemap(
        day.items.map((i) => ({ key: i.code, amount: i.amount })),
        MAP_W,
        MAP_H,
      ),
    [day],
  );

  const total = day.items.reduce((s, i) => s + i.amount, 0);
  const ups = day.items.filter((i) => i.chg >= FLAT_BAND).length;
  const downs = day.items.filter((i) => i.chg <= -FLAT_BAND).length;
  const flats = day.items.length - ups - downs;

  return (
    <div className={`pb-root${staticMode ? " pb-static" : ""}`} style={{ width: BOARD_W, height: BOARD_H }}>
      <div className="pb-aura" />
      <div className="pb-mesh" />

      <div className="pb-hud">
        <div className="pb-hud-l">
          <h1>选股盘面</h1>
          <span className="pb-tag">PULSE / BOARD</span>
        </div>
        <div className="pb-hud-r">
          <div className="pb-dt">
            <b>{day.date} 收盘</b>
            <i>UNIVERSE · {screenName.toUpperCase()}</i>
          </div>
          <div className="pb-ratio">
            {day.passed}
            <s>/{day.total}</s>
          </div>
        </div>
      </div>

      <div className="pb-ruler">
        {Array.from({ length: 41 }, (_, i) => (
          <i key={i} style={{ left: i * 25 }} />
        ))}
      </div>

      <div className="pb-dist">
        <i style={{ width: `${(ups / day.items.length) * 100}%`, background: "linear-gradient(90deg,#7a1a1a,#e33b31)" }} />
        <i style={{ width: `${(flats / day.items.length) * 100}%`, background: "#2a2f38" }} />
        <i style={{ width: `${(downs / day.items.length) * 100}%`, background: "linear-gradient(90deg,#0a5743,#16ad81)" }} />
      </div>

      <div className="pb-map" style={{ left: MAP_X, top: MAP_Y, width: MAP_W, height: MAP_H }}>
        {day.items.map((item) => {
          const r = rects.get(item.code);
          if (!r) return null;
          return <Tile key={item.code} item={item} rect={r} totalAmount={total} />;
        })}
      </div>

      <div className="pb-bot">
        <div className="pb-rules">
          <span>
            <em>R1</em>块面积 ∝ 20日均成交额
          </span>
          <span>
            <em>R2</em>色 = 当日涨跌，±0.3% 为平
          </span>
          <span>
            <em>R3</em>金边 + 排名 = 通过筛选
          </span>
          <span>
            <em>R4</em>点阵 = 被淘汰
          </span>
        </div>
        <div className="pb-line">
          <div className="pb-legend">
            <s>
              <u style={{ background: "linear-gradient(90deg,#5c1414,#e33b31)" }} />涨
            </s>
            <s>
              <u style={{ background: "#1d2027" }} />平 ±0.3%
            </s>
            <s>
              <u style={{ background: "linear-gradient(90deg,#0a5743,#16ad81)" }} />跌
            </s>
            <s style={{ color: "#eab449" }}>◈ 金边 = 通过筛选</s>
          </div>
          <div>
            {screenName} · {day.passed}/{day.total} 通过
          </div>
        </div>
      </div>
    </div>
  );
}

function Tile({
  item,
  rect,
  totalAmount,
}: {
  item: PulseItem;
  rect: { x: number; y: number; w: number; h: number };
  totalAmount: number;
}) {
  const { w, h } = rect;
  const txt = fmtPct(item.chg);
  const len = txt.length + 0.4;
  const byW = (w - 46) / (len * 0.74);
  const byH = h * 0.46;
  const scale = Math.sqrt(w * h);
  // 大块按高度判定：数字贴名称下方，底下留给走势；小而矮的块居中，避免上下都空
  const big = h > 430;
  const mid = scale > 330 || h > 300;
  const tiny = scale <= 230 || h < 130;
  const fs = Math.max(15, Math.min(big ? 180 : mid ? 112 : 72, byW, byH));

  const pad = tiny ? 10 : 16;
  const showCode = w > 160;
  const showFoot = h > 150 && w > 130;
  const showSub = h > 210 && w > 150;

  return (
    <div
      className={`pb-tile ${item.passed ? "pb-ok" : "pb-no"}`}
      style={{
        left: rect.x,
        top: rect.y,
        width: Math.max(2, w - 4),
        height: Math.max(2, h - 4),
        background: heatStyle(item.chg),
      }}
    >
      <i className="pb-bloom" style={{ background: bloomColor(item.chg) }} />
      {item.passed && (
        <svg className="pb-spark" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ height: Math.min(h * 0.66, 460) }}>
          <path
            d={`${sparkPath(item.code, item.chg)} L100,100 L0,100 Z`}
            fill={item.chg >= 0 ? "rgba(255,110,100,.10)" : "rgba(60,200,155,.10)"}
          />
          <path
            d={sparkPath(item.code, item.chg)}
            fill="none"
            stroke={item.chg >= 0 ? "rgba(255,170,160,.55)" : "rgba(130,235,200,.55)"}
            strokeWidth={1.1}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      {!item.passed && <i className="pb-veil" />}
      {!item.passed && <i className="pb-dots" />}
      <i className="pb-scanline" />
      <i className="pb-glowline" />

      <div className="pb-in" style={{ padding: `${pad}px ${pad + 2}px` }}>
        <div className="pb-hd">
          <span className="pb-nm" style={{ fontSize: tiny ? 10.5 : big ? 24 : mid ? 17 : 14 }}>
            {item.name}
          </span>
          {showCode && <span className="pb-cd">{item.code}</span>}
          {big && totalAmount > 0 && (
            <span className="pb-wt">权重 {((item.amount / totalAmount) * 100).toFixed(1)}%</span>
          )}
        </div>
        <div className="pb-body" style={big ? { justifyContent: "flex-start", paddingTop: "2.5%" } : undefined}>
          <div className="pb-ch" style={{ fontSize: fs }}>
            {txt}
            {w > 190 && <s>%</s>}
          </div>
          {showSub && (
            <div className="pb-sub">
              距MA20 {item.distMA20 === null ? "—" : `${item.distMA20 > 0 ? "+" : ""}${item.distMA20.toFixed(1)}%`} · 动量{" "}
              {item.mom20 === null ? "—" : `${item.mom20 > 0 ? "+" : ""}${item.mom20.toFixed(1)}%`}
            </div>
          )}
        </div>
        {showFoot && (
          <div className="pb-foot">
            <span>
              {item.passed ? amountText(item.amount) : <span style={{ color: "rgba(255,255,255,.55)" }}>✕ {item.reason ?? "未通过"}</span>}
            </span>
            <span>{item.passed && item.vol20 !== null ? `波动 ${item.vol20.toFixed(0)}%` : ""}</span>
          </div>
        )}
      </div>

      {item.passed ? (
        <div className="pb-rank">
          <b>{String(item.rank ?? 0).padStart(2, "0")}</b>
          <u />
        </div>
      ) : (
        <div className="pb-out">OUT</div>
      )}
    </div>
  );
}
