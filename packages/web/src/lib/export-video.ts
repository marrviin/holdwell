/**
 * 3:4 视频导出（1080×1440 / 30fps / MP4）
 *
 * 为什么不截 DOM：卡片里有 motion 动画、SVG 图表和逐日重绘，逐帧栅格化一帧要几百毫秒，
 * 120 个交易日跑不完。这里按 world 坐标（canvas/layout.ts）用 Canvas2D 重画同一套版面：
 * 帧率、时长、画面完全确定，导出速度只受编码器限制。
 *
 * 编码主路径 WebCodecs(VideoEncoder) + mp4-muxer 逐帧写 MP4；不支持时回退 MediaRecorder 实时录制。
 */
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import {
  CORRIDOR_X,
  EXPORT_FRAME,
  buildLayout,
  type BoardLayout,
} from "@/canvas/layout";
import { buildBoardEdges, pointOnPath } from "@/canvas/edges";
import { alignIndexToDays } from "@/lib/index-align";
import { clawdDust, clawdPose } from "@/lib/clawd-motion";
import type { Rect } from "@/canvas/viewport";
import type { CardsData, DailySnap, StrategyCard } from "@/types";

const FPS = 30;
/** 开场即全量：第一帧所有卡片、连线、页眉都已就位，不再逐个淡入 */
const INTRO_S = 0;
const DAY_S = 0.15;
const HOLD_S = 1.2;

const BG = "#0c0c0e";
const CARD = "#161619";
const BORDER = "rgba(255,255,255,0.10)";
const TEXT = "#f4f4f5";
const MUTED = "rgba(244,244,245,0.55)";
const FAINT = "rgba(244,244,245,0.34)";
const UP = "#ef5350";
const DOWN = "#00D492";
const FLAT = "#8a8a92";

const SANS = '"Geist Variable", ui-sans-serif, system-ui, sans-serif';
const MONO = '"Geist Mono Variable", ui-monospace, Menlo, monospace';

const W = 1080;
const H = 1440;

/* ---------- 导出里的动画（对齐页面上的 motion 过渡） ---------- */
/** 排行榜每一行按策略 id 记录弹簧状态，换位时从旧位置滑到新位置 */
const rowAnim = new Map<string, { y: number; vy: number }>();
const ROW_K = 1250;
const ORDER_HOLD_S = 2.4; // 榜单换位最短停留：23 周（109 天）成片里约 3 秒才动一次
const ORDER_MAX_LAG_PP = 0.0150; // 只有倒挂超过 1.5pp（明显排错了）才立刻纠正，否则交给停留计时
const ROW_C = 52;

export function resetExportAnim() {
  rowAnim.clear();
}

/** 单帧推进一个弹簧（4 次子步积分，30fps 下稳定） */
function springRowY(id: string, target: number, dt: number): number {
  let st = rowAnim.get(id);
  if (!st) {
    st = { y: target, vy: 0 };
    rowAnim.set(id, st);
  }
  if (Math.abs(target - st.y) < 0.05 && Math.abs(st.vy) < 0.05) {
    st.y = target;
    st.vy = 0;
    return st.y;
  }
  const h = dt / 4;
  for (let i = 0; i < 4; i++) {
    st.vy += (target - st.y) * ROW_K * h - st.vy * ROW_C * h;
    st.y += st.vy * h;
  }
  return st.y;
}

/** 回弹曲线（0→1，末端轻微过冲），用于持仓方块出现 */
function easeOutBack(p: number) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
}

const easeOutCubic = (p: number) => 1 - Math.pow(1 - p, 3);

/** 数字滚动：按当日进度在「上一交易日 → 当日」之间缓动 */
function rollNumber(from: number, to: number, progress: number) {
  return from + (to - from) * easeOutCubic(Math.min(1, Math.max(0, progress)));
}

type Ctx = CanvasRenderingContext2D;

const font = (ctx: Ctx, size: number, weight = 400, mono = false) => {
  ctx.font = `${weight} ${size}px ${mono ? MONO : SANS}`;
};

function roundRect(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * 玻璃卡底：半透明玻璃面 + 斜向高光 + 顶边亮线 + 内侧暗边 + 投影。
 * Canvas2D 没有 backdrop-filter，这里用「半透明底 + 高光渐变 + 投影」逼近页面的毛玻璃观感。
 */
function drawCardBg(
  ctx: Ctx,
  r: Rect,
  alpha = 1,
  tint?: { color: string; k: number },
) {
  ctx.save();
  ctx.globalAlpha = alpha;
  const rad = 14;

  // 投影：让玻璃浮在极光背景上
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 16;
  roundRect(ctx, r.x, r.y, r.w, r.h, rad);
  ctx.globalAlpha = alpha * 0.72; // 玻璃底只压一半暗色，留出背景透光
  ctx.fillStyle = CARD;
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // 玻璃面：右上偏亮、左下偏透
  const g = ctx.createLinearGradient(r.x, r.y, r.x + r.w * 0.75, r.y + r.h);
  g.addColorStop(0, "rgba(255,255,255,0.055)");
  g.addColorStop(0.42, "rgba(255,255,255,0.018)");
  g.addColorStop(0.72, "rgba(255,255,255,0.006)");
  g.addColorStop(1, "rgba(255,255,255,0.028)");
  roundRect(ctx, r.x, r.y, r.w, r.h, rad);
  ctx.fillStyle = g;
  ctx.fill();

  // 边框 + 内侧暗边
  roundRect(ctx, r.x, r.y, r.w, r.h, rad);
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 1;
  ctx.stroke();
  roundRect(ctx, r.x + 0.75, r.y + 0.75, r.w - 1.5, r.h - 1.5, rad - 1);
  ctx.strokeStyle = "rgba(0,0,0,0.28)";
  ctx.lineWidth = 1;
  ctx.stroke();

  // 斜向反光：玻璃面上那道亮条（从左上角斜切下来，越往右下越淡）
  ctx.save();
  roundRect(ctx, r.x, r.y, r.w, r.h, rad);
  ctx.clip();
  const sheen = ctx.createLinearGradient(r.x, r.y, r.x + r.w * 0.55, r.y + r.h * 0.9);
  sheen.addColorStop(0, "rgba(255,255,255,0.05)");
  sheen.addColorStop(0.22, "rgba(255,255,255,0.02)");
  sheen.addColorStop(0.55, "rgba(255,255,255,0)");
  sheen.addColorStop(1, "rgba(255,255,255,0.015)");
  ctx.fillStyle = sheen;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  // 左上角柔光斑：玻璃受光的位置
  const lamp = ctx.createRadialGradient(
    r.x + r.w * 0.18,
    r.y + r.h * 0.08,
    0,
    r.x + r.w * 0.18,
    r.y + r.h * 0.08,
    Math.max(r.w, r.h) * 0.55,
  );
  lamp.addColorStop(0, "rgba(255,255,255,0.05)");
  lamp.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = lamp;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.restore();

  // 情绪染色：连红/连绿时整张卡从底部缓缓上色，k = 0..1 由连涨连跌天数驱动
  if (tint && tint.k > 0.01) {
    const k = Math.min(1, tint.k);
    ctx.save();
    roundRect(ctx, r.x, r.y, r.w, r.h, rad);
    ctx.clip();
    const tg = ctx.createLinearGradient(r.x, r.y + r.h, r.x, r.y);
    tg.addColorStop(0, hexA(tint.color, 0.44 * k));
    tg.addColorStop(0.5, hexA(tint.color, 0.16 * k));
    tg.addColorStop(1, hexA(tint.color, 0.02 * k));
    ctx.fillStyle = tg;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    // 顶角再来一团同色雾，染色不至于只在底部一条
    const tg2 = ctx.createRadialGradient(
      r.x + r.w * 0.82,
      r.y + r.h * 0.22,
      0,
      r.x + r.w * 0.82,
      r.y + r.h * 0.22,
      r.w * 0.75,
    );
    tg2.addColorStop(0, hexA(tint.color, 0.24 * k));
    tg2.addColorStop(1, hexA(tint.color, 0));
    ctx.fillStyle = tg2;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
    // 边框同色辉光：整板里一眼能看出谁在连涨谁在连跌
    ctx.save();
    ctx.shadowColor = hexA(tint.color, 0.30 * k);
    ctx.shadowBlur = 22;
    roundRect(ctx, r.x, r.y, r.w, r.h, rad);
    ctx.strokeStyle = hexA(tint.color, 0.68 * k);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  // 顶边高光：中间亮、两头淡
  const hg = ctx.createLinearGradient(r.x, 0, r.x + r.w, 0);
  hg.addColorStop(0, "rgba(255,255,255,0)");
  hg.addColorStop(0.45, "rgba(255,255,255,0.20)");
  hg.addColorStop(0.65, "rgba(255,255,255,0.14)");
  hg.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = hg;
  ctx.fillRect(r.x + rad, r.y + 0.5, r.w - rad * 2, 1);
  ctx.restore();
}

function text(
  ctx: Ctx,
  s: string,
  x: number,
  y: number,
  o: {
    size?: number;
    weight?: number;
    mono?: boolean;
    color?: string;
    align?: CanvasTextAlign;
    alpha?: number;
    maxW?: number;
  } = {},
) {
  ctx.save();
  font(ctx, o.size ?? 13, o.weight ?? 400, o.mono);
  ctx.fillStyle = o.color ?? TEXT;
  ctx.textAlign = o.align ?? "left";
  ctx.textBaseline = "alphabetic";
  ctx.globalAlpha = o.alpha ?? 1;
  let str = s;
  if (o.maxW) {
    while (str.length > 1 && ctx.measureText(str).width > o.maxW) {
      str = str.slice(0, -2) + "…";
    }
  }
  ctx.fillText(str, x, y);
  ctx.restore();
}

const money = (v: number) =>
  "¥" +
  v.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const pctText = (v: number) => (v * 100).toFixed(2) + "%";
const signed = (v: number, fmt: (n: number) => string) =>
  (v >= 0 ? "+" : "") + fmt(v);

function snapOf(card: StrategyCard, day: string | null): DailySnap | undefined {
  return day ? card.daily.filter((d) => d.date <= day).at(-1) : card.daily.at(-1);
}

/** #rrggbb → rgba()，给光晕用 */
function hexA(hex: string, a: number) {
  const n = parseInt(hex.replace("#", ""), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${a})`;
}

/* ---------- 表现力：日度冲击 / 连续同向 / 曲线头部能量 ---------- */
type MotionDay = {
  /** 当日净值变动率 */
  delta: number;
  /** 连续同向天数（正数=连红，负数=连绿） */
  streak: number;
  /** 0..1：这一天的涨跌有多“猛”，超过 1.6σ 起算 */
  shock: number;
};

/** 逐日情绪指标：暴涨暴跌冲击 + 连续同色天数，给背景染色和头部光晕提供驱动 */
function computeMotions(
  daily: { date: string; equity: number }[],
  startEquity: number,
): MotionDay[] {
  const deltas: number[] = [];
  for (let i = 0; i < daily.length; i++) {
    const prev = i === 0 ? startEquity : daily[i - 1].equity;
    deltas.push(prev > 0 ? daily[i].equity / prev - 1 : 0);
  }
  const mean = deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
  const sigma = Math.sqrt(
    deltas.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, deltas.length),
  );
  const thr = Math.max(0.004, sigma * 1.6);
  let streak = 0;
  return deltas.map((d) => {
    const sign = d > 0 ? 1 : d < 0 ? -1 : 0;
    streak = sign === 0 ? 0 : Math.sign(streak) === sign ? streak + sign : sign;
    const shock = Math.min(1, Math.max(0, (Math.abs(d) - thr) / (thr * 2.2)));
    return { delta: d, streak, shock };
  });
}

/** 净值曲线：整窗固定 x 轴，逐日绘制到 upTo（upTo 可带小数，用于连续推进）
 *  head: 0..1 头部能量（当日有大涨大跌时线头更粗、光晕更大，像“电流打了一下”） */
function drawCurve(
  ctx: Ctx,
  r: Rect,
  daily: { date: string; equity: number }[],
  startEquity: number,
  upTo: number,
  alpha = 1,
  head = 0,
  /** 曲线是否已完成（到窗口末端时不再补光晕） */
  live = true,
) {
  if (daily.length < 2) return;
  const total = daily.length - 1;
  const min = Math.min(...daily.map((d) => d.equity), startEquity);
  const max = Math.max(...daily.map((d) => d.equity), startEquity);
  const span = Math.max(1e-9, max - min);
  const px = (i: number) => r.x + (i / total) * r.w;
  const py = (v: number) => r.y + r.h - 8 - ((v - min) / span) * (r.h - 16);

  const iEnd = Math.min(total, Math.max(0, Math.floor(upTo)));
  const last = daily[iEnd];
  const rising = last.equity >= startEquity;
  const color = rising ? UP : DOWN;

  const pts: [number, number][] = [];
  for (let i = 0; i <= iEnd; i++) pts.push([px(i), py(daily[i].equity)]);
  const fr = Math.max(0, Math.min(1, upTo - iEnd));
  if (fr > 0 && iEnd < total) {
    const a = daily[iEnd].equity;
    const b = daily[iEnd + 1].equity;
    pts.push([px(iEnd + fr), py(a + (b - a) * fr)]);
  }
  if (pts.length < 2) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  // 基线
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = "rgba(255,255,255,0.16)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(r.x, py(startEquity));
  ctx.lineTo(r.x + r.w, py(startEquity));
  ctx.stroke();
  ctx.setLineDash([]);

  // 面积
  const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
  g.addColorStop(0, rising ? "rgba(239,83,80,0.26)" : "rgba(0,212,146,0.26)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], r.y + r.h - 8);
  for (const p of pts) ctx.lineTo(p[0], p[1]);
  ctx.lineTo(pts[pts.length - 1][0], r.y + r.h - 8);
  ctx.closePath();
  ctx.fill();

  // 曲线主体
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts) ctx.lineTo(p[0], p[1]);
  ctx.stroke();

  // 线头：最后几段逐段加粗（1.6 → 3.3），当日波动越猛越粗，像一支正在行进的笔尖
  const tailN = Math.min(10, pts.length - 1);
  const boost = (live ? head : 0) * 1.6;
  for (let k = 0; k < tailN; k++) {
    const a = pts[pts.length - tailN - 1 + k];
    const b = pts[pts.length - tailN + k];
    ctx.strokeStyle = color;
    ctx.lineCap = "round";
    ctx.lineWidth = 1.6 + 1.7 * ((k + 1) / tailN) + boost * ((k + 1) / tailN);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }

  // 头部光晕 + 白芯：让“现在走到哪”成为画面里最亮的点
  const end = pts[pts.length - 1];
  const pulse = live ? head : 0;
  ctx.globalCompositeOperation = "lighter";
  const gr = 13 + pulse * 17;
  const gg = ctx.createRadialGradient(end[0], end[1], 0, end[0], end[1], gr);
  gg.addColorStop(0, hexA(color, 0.32 + pulse * 0.38));
  gg.addColorStop(0.45, hexA(color, 0.13 + pulse * 0.18));
  gg.addColorStop(1, hexA(color, 0));
  ctx.fillStyle = gg;
  ctx.beginPath();
  ctx.arc(end[0], end[1], gr, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(end[0], end[1], 3 + pulse * 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = `rgba(255,255,255,${0.5 + pulse * 0.4})`;
  ctx.beginPath();
  ctx.arc(end[0], end[1], 1.2 + pulse * 0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSquares(
  ctx: Ctx,
  x: number,
  y: number,
  maxW: number,
  card: StrategyCard,
  snap: DailySnap,
  day: string | null,
  t: number,
  days: readonly string[],
) {
  const held = new Map(snap.positions.map((p) => [p.symbol, p]));
  const touched: string[] = [];
  const seen = new Set<string>();
  for (const f of card.fills) {
    if (day && f.date > day) continue;
    if (f.side !== "BUY" || seen.has(f.symbol)) continue;
    seen.add(f.symbol);
    touched.push(f.symbol);
  }
  if (!touched.length) {
    text(ctx, "空仓", x, y + 13, { size: 12, color: MUTED });
    return;
  }
  // 每块方块的首次买入日 → 出现时间（跟页面一样是 spring 弹一下）
  const firstBuy = new Map<string, string>();
  for (const f of card.fills) {
    if (f.side !== "BUY") continue;
    const cur = firstBuy.get(f.symbol);
    if (!cur || f.date < cur) firstBuy.set(f.symbol, f.date);
  }

  const size = 16;
  const gap = 6;
  const fit = Math.max(1, Math.floor((maxW + gap) / (size + gap)));

  // 跟页面同一套规则：持仓方块排前、已清仓排后，溢出时从尾部（先已清仓）合并
  const ordered = [
    ...touched.filter((s2) => held.get(s2)),
    ...touched.filter((s2) => !held.get(s2)),
  ];
  let overflow = ordered.length - fit;
  const hiddenFlags = ordered.map(() => false);
  for (let i = ordered.length - 1; i >= 0 && overflow > 0; i--) {
    if (!held.get(ordered[i])) {
      hiddenFlags[i] = true;
      overflow--;
    }
  }
  for (let i = ordered.length - 1; i >= 0 && overflow > 0; i--) {
    if (!hiddenFlags[i]) {
      hiddenFlags[i] = true;
      overflow--;
    }
  }

  const shownSyms = ordered.filter((_, i) => !hiddenFlags[i]);
  shownSyms.forEach((sym, i) => {
    const p = held.get(sym);
    const color = p ? (p.pnlPct > 0 ? UP : p.pnlPct < 0 ? DOWN : FLAT) : FLAT;
    const buyDate = firstBuy.get(sym);
    const di = buyDate ? days.indexOf(buyDate) : -1;
    const at = di >= 0 ? INTRO_S + di * DAY_S : -1;
    const prog = at < 0 ? 1 : Math.min(1, Math.max(0, (t - at) / 0.24));
    const scale = prog >= 1 ? 1 : Math.max(0.001, 0.25 + 0.75 * easeOutBack(prog));
    const cx = x + i * (size + gap) + size / 2;
    const cy = y + size / 2;
    ctx.save();
    ctx.globalAlpha = (ctx.globalAlpha ?? 1) * (prog >= 1 ? 1 : Math.min(1, prog * 1.4));
    ctx.fillStyle = color;
    roundRect(
      ctx,
      cx - (size * scale) / 2,
      cy - (size * scale) / 2,
      size * scale,
      size * scale,
      3 * scale,
    );
    ctx.fill();
    ctx.restore();
  });
  const hidden = ordered.length - shownSyms.length;
  if (hidden > 0) {
    text(ctx, `+${hidden}`, x + shownSyms.length * (size + gap) + 2, y + 12, {
      size: 10,
      mono: true,
      color: MUTED,
    });
  }
}

function drawStrategy(
  ctx: Ctx,
  r: Rect,
  card: StrategyCard,
  day: string | null,
  dayFloat: number,
  alpha: number,
  t: number,
  days: readonly string[],
  head = 0,
  shocks: { i: number; t: number; strength: number }[] = [],
  streakDir = 0,
  streakK = 0,
) {
  const snap = snapOf(card, day);
  if (!snap) return;
  // 权益数字滚动：从上一交易日的值缓动到当日
  const dayIdx = Math.min(days.length - 1, Math.max(0, Math.floor(dayFloat)));
  const prev = dayIdx > 0 ? snapOf(card, days[dayIdx - 1]) : null;
  const shownEquity = rollNumber(
    prev?.equity ?? card.startEquity,
    snap.equity,
    dayFloat - dayIdx,
  );
  const pnl = shownEquity - card.startEquity;
  const pnlPct = card.startEquity > 0 ? pnl / card.startEquity : 0;
  const color = pnl >= 0 ? UP : DOWN;

  // 215 高的紧凑卡（一行两张 × 四行）：标题行、方块行、曲线、事件行全部按比例压
  const compact = r.h < 260;
  const padX = compact ? 14 : 18;

  drawCardBg(
    ctx,
    r,
    alpha,
    streakK > 0.01 ? { color: streakDir > 0 ? UP : DOWN, k: streakK } : undefined,
  );
  ctx.save();
  ctx.globalAlpha = alpha;

  // 名称 + 状态点
  ctx.fillStyle = card.status === "active" ? DOWN : FLAT;
  ctx.beginPath();
  ctx.arc(r.x + padX, r.y + (compact ? 18 : 25), compact ? 2.6 : 3.2, 0, Math.PI * 2);
  ctx.fill();
  text(ctx, card.name, r.x + padX + 10, r.y + (compact ? 23 : 31), {
    size: compact ? 15 : 18,
    weight: 600,
  });
  text(ctx, card.description, r.x + padX + 10, r.y + (compact ? 37 : 50), {
    size: compact ? 10 : 11,
    color: MUTED,
    maxW: r.w - (compact ? 150 : 190),
  });

  // 权益 + 盈亏
  text(ctx, money(shownEquity), r.x + r.w - padX, r.y + (compact ? 22 : 30), {
    size: compact ? 16 : 22,
    weight: 600,
    mono: true,
    color,
    align: "right",
  });
  text(ctx, `${signed(pnl, money)}   ${signed(pnlPct, pctText)}`, r.x + r.w - padX, r.y + (compact ? 38 : 50), {
    size: compact ? 10 : 11,
    mono: true,
    color,
    align: "right",
  });

  // 持仓方块
  drawSquares(
    ctx,
    r.x + padX,
    r.y + (compact ? 50 : 64),
    compact ? 118 : r.w - 160, // 紧凑卡：方块区最多放 5 个（5*22-6=104），再多就 +N 合并，绝不压到右侧成交文本
    card,
    snap,
    day,
    t,
    days,
  );

  // 方块行右侧：最新一笔成交（与页面 LayoutTextFlip 同一句口径，超出截断）
  const lastFill = [...card.fills]
    .filter((f) => !day || f.date <= day)
    .at(-1);
  text(
    ctx,
    lastFill
      ? // 紧凑卡宽度不够，先舍掉单价，保留「日期 方向 名称 数量」
        `${lastFill.date.slice(5)} ${lastFill.side === "BUY" ? "买入" : "卖出"} ${lastFill.name} ${lastFill.qty}份${compact ? "" : ` ¥${lastFill.price.toFixed(2)}`}`
      : "暂无成交",
    r.x + r.w - padX,
    r.y + (compact ? 50 : 64) + 12,
    {
      size: compact ? 10 : 11,
      color: MUTED,
      align: "right",
      maxW: r.w - padX * 2 - (compact ? 158 : 184), // 方块区约 148 宽，文本必须从方块右边开始，不能压上去
    },
  );

  // 曲线：撑满「持仓行」与「事件区」之间
  const chartTop = r.y + (compact ? 70 : 102);
  const eventsH = compact ? 56 : 140;
  const chartH = Math.max(compact ? 24 : 40, r.h - (compact ? 70 : 102) - 12 - eventsH - (compact ? 10 : 16));
  const chartRect = { x: r.x + 18, y: chartTop, w: r.w - 36, h: chartH };
  drawCurve(
    ctx,
    chartRect,
    card.daily,
    card.startEquity,
    dayFloat,
    alpha,
    head,
    true,
  );

  // 暴涨/暴跌冲击环：在当日位置炸开两圈，颜色跟着涨跌，0.5s 内散尽
  if (shocks.length) {
    const total = card.daily.length - 1;
    const vals = card.daily.map((d) => d.equity);
    const lo = Math.min(...vals, card.startEquity);
    const hi = Math.max(...vals, card.startEquity);
    const sp = Math.max(1e-9, hi - lo);
    for (const s of shocks) {
      const p = (t - s.t) / 0.55;
      if (p < 0 || p > 1) continue;
      const px = chartRect.x + (s.i / total) * chartRect.w;
      const py = chartRect.y + chartRect.h - 8 - ((vals[s.i] - lo) / sp) * (chartRect.h - 16);
      // 环色跟卡片/曲线同口径（累计盈亏），不再用「当日涨跌」，避免红环套在绿卡上
      const up = vals[s.i] >= card.startEquity;
      const color = up ? UP : DOWN;
      for (const lag of [0, 0.22]) {
        const q = p - lag;
        if (q <= 0 || q >= 1) continue;
        const a = (1 - q) * (0.35 + 0.5 * s.strength) * alpha;
        ctx.save();
        ctx.strokeStyle = hexA(color, a);
        ctx.lineWidth = 2.2 * (1 - q) + 0.5;
        ctx.beginPath();
        ctx.arc(px, py, 4 + 30 * easeOutCubic(q), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // 事件流（最近 4 条，条件单按腿展开）
  const events = card.events
    .filter((e) => (day ? e.date <= day : true) && e.legs?.length)
    .slice(0, 20);
  let row = 0;
  const eventTop = r.y + r.h - eventsH - (compact ? 10 : 16);
  const rowGap = compact ? 18 : 24;
  const maxRows = Math.max(2, Math.floor(eventsH / rowGap));
  const rowY = (i: number) => eventTop + (compact ? 13 : 18) + i * rowGap;
  let wrote = false;
  for (const e of events) {
    for (const leg of e.legs ?? []) {
      if (row >= maxRows) break;
      const y = rowY(row);
      ctx.fillStyle =
        e.action === "创建" ? "#38bdf8" : e.action === "成交" ? "#34d399" : FLAT;
      roundRect(ctx, r.x + padX, y - (compact ? 7 : 8), compact ? 5 : 6, compact ? 5 : 6, 1.5);
      ctx.fill();
      text(ctx, leg.side === "BUY" ? "+" : "−", r.x + padX + (compact ? 12 : 14), y, {
        size: compact ? 11 : 12,
        mono: true,
        color: leg.side === "BUY" ? UP : DOWN,
      });
      text(ctx, `${leg.symbol} ${leg.name}`, r.x + padX + (compact ? 24 : 28), y, {
        size: compact ? 10 : 11,
        color: "rgba(244,244,245,0.78)",
        maxW: r.w - (compact ? 150 : 210),
      });
      const trig =
        leg.triggerOp != null && leg.triggerValue != null
          ? `${leg.triggerOp === ">=" ? "≥" : "≤"} ¥${leg.triggerValue.toFixed(2)}`
          : leg.price != null
            ? `¥${leg.price.toFixed(2)}`
            : "—";
      text(ctx, trig, r.x + r.w - (compact ? 70 : 78), y, {
        size: compact ? 10 : 11,
        mono: true,
        color: MUTED,
        align: "right",
      });
      text(ctx, leg.qty != null ? `${leg.qty}份` : "—", r.x + r.w - padX, y, {
        size: compact ? 10 : 11,
        mono: true,
        color: MUTED,
        align: "right",
      });
      row++;
      wrote = true;
    }
    if (row >= maxRows) break;
  }
  if (!wrote) text(ctx, "暂无事件", r.x + padX, rowY(0), { size: compact ? 10 : 11, color: FAINT });

  // 冲击光带：暴涨/暴跌当日一道同色光横扫卡片，0.45s 走完
  if (shocks.length) {
    for (const sh of shocks) {
      const p = (t - sh.t) / 0.45;
      if (p <= 0 || p >= 1) continue;
      // 光带同样用卡色口径
      const up = card.daily[sh.i].equity >= card.startEquity;
      const color = up ? UP : DOWN;
      ctx.save();
      roundRect(ctx, r.x, r.y, r.w, r.h, 14);
      ctx.clip();
      const bandX = r.x - r.w * 0.4 + p * r.w * 1.8;
      const bw = r.w * 0.34;
      const lg = ctx.createLinearGradient(bandX, 0, bandX + bw, 0);
      const a = 0.22 * (1 - p) * (0.4 + 0.6 * sh.strength);
      lg.addColorStop(0, hexA(color, 0));
      lg.addColorStop(0.5, hexA(color, a));
      lg.addColorStop(1, hexA(color, 0));
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = lg;
      ctx.fillRect(bandX, r.y, bw, r.h);
      ctx.restore();
    }
  }

  ctx.restore();
}

function drawIndex(
  ctx: Ctx,
  r: Rect,
  index: { name: string; code: string; daily: { date: string; equity: number }[] } | null,
  day: string | null,
  upTo: number,
  alpha: number,
  opt: { head?: number; streakDir?: number; streakK?: number } = {},
) {
  drawCardBg(
    ctx,
    r,
    alpha,
    (opt.streakK ?? 0) > 0.01
      ? { color: (opt.streakDir ?? 0) > 0 ? UP : DOWN, k: opt.streakK ?? 0 }
      : undefined,
  );
  ctx.save();
  ctx.globalAlpha = alpha;
  if (!index?.daily.length) {
    text(ctx, "指数数据不可用", r.x + 18, r.y + 30, { size: 12, color: MUTED });
    ctx.restore();
    return;
  }
  const series = index.daily;
  const first = series[0]?.equity ?? 0;
  const lastIdx = Math.min(series.length - 1, Math.max(0, Math.floor(upTo)));
  const lastClose = day
    ? series.filter((d) => d.date <= day).at(-1)?.equity ?? series[lastIdx].equity
    : series[lastIdx].equity;
  const idx = Math.min(series.length - 1, Math.max(0, Math.floor(upTo)));
  const prevClose = idx > 0 ? series[idx - 1].equity : first;
  const shownClose = rollNumber(prevClose, lastClose, upTo - idx);
  const pct = first > 0 ? (lastClose - first) / first : 0;
  const color = pct >= 0 ? UP : DOWN;

  ctx.fillStyle = "#34d399";
  ctx.beginPath();
  ctx.arc(r.x + 18, r.y + 24, 3.2, 0, Math.PI * 2);
  ctx.fill();
  text(ctx, index.name, r.x + 28, r.y + 30, { size: 17, weight: 600 });
  text(ctx, index.code, r.x + 28, r.y + 46, {
    size: 10,
    mono: true,
    color: MUTED,
  });
  text(ctx, shownClose.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), r.x + r.w - 18, r.y + 30, {
    size: 22,
    weight: 600,
    mono: true,
    color,
    align: "right",
  });
  text(ctx, signed(pct, pctText), r.x + r.w - 18, r.y + 48, {
    size: 12,
    mono: true,
    color,
    align: "right",
  });
  drawCurve(
    ctx,
    { x: r.x + 18, y: r.y + 58, w: r.w - 36, h: Math.max(60, r.h - 78) },
    series,
    first,
    Math.min(series.length - 1, Math.max(0, upTo)),
    alpha,
    opt.head ?? 0,
    true,
  );
  ctx.restore();
}

function drawLeaderboard(
  ctx: Ctx,
  r: Rect,
  cards: readonly StrategyCard[],
  day: string | null,
  alpha: number,
  order?: readonly string[],
) {
  drawCardBg(ctx, r, alpha);
  ctx.save();
  ctx.globalAlpha = alpha;
  text(ctx, "排名", r.x + 18, r.y + 28, { size: 12, weight: 600, color: MUTED });

  const dt = 1 / FPS;
  const rows = cards
    .map((c) => {
      const snap = snapOf(c, day);
      const equity = snap?.equity ?? c.startEquity;
      const pnlPct = c.startEquity > 0 ? (equity - c.startEquity) / c.startEquity : 0;
      const series = (day ? c.daily.filter((d) => d.date <= day) : c.daily).map(
        (d) => d.equity,
      );
      return { c, equity, pnlPct, series };
    })
    .sort((a, b) => b.pnlPct - a.pnlPct);

  // 用带最短停留的顺序重排；顺序里没有的（理论上不会）追加在后面
  const byId = new Map(rows.map((row) => [row.c.strategy, row]));
  const ordered = order?.length
    ? (order.map((id) => byId.get(id)).filter(Boolean) as typeof rows).concat(
        rows.filter((row) => !order.includes(row.c.strategy)),
      )
    : rows;

  const sparkW = 80;
  const pctW = 58;
  const sxSpark = r.x + r.w - 18 - pctW - 8 - sparkW;
  // 与页面一致：首行中线 62，之后每行固定 40（比原来 72 的均分紧凑一半）
  const rowStep = ordered.length > 1 ? 40 : 0;

  ordered.forEach((row, i) => {
    // 目标位置按当前排名算，实际位置由弹簧追过去（换榜时行会滑、会微微过冲）
    const targetY = r.y + 62 + i * rowStep;
    const y = springRowY(row.c.strategy, targetY, dt);
    text(ctx, String(i + 1), r.x + 18, y, {
      size: 11,
      mono: true,
      weight: i === 0 ? 700 : 400,
      color: TEXT,
      alpha: 0.9,
    });
    text(ctx, row.c.name, r.x + 48, y, {
      size: 12,
      weight: 500,
      maxW: Math.max(40, sxSpark - r.x - 56),
    });
    // sparkline
    if (row.series.length >= 2) {
      const sx = sxSpark;
      const sw = sparkW;
      const sh = 18;
      const mn = Math.min(...row.series);
      const mx = Math.max(...row.series);
      const sp = Math.max(1e-9, mx - mn);
      ctx.strokeStyle = row.pnlPct >= 0 ? UP : DOWN;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      row.series.forEach((v, k) => {
        const x = sx + (k / Math.max(1, row.series.length - 1)) * sw;
        const yy = y - 2 - ((v - mn) / sp) * (sh - 4);
        k ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy);
      });
      ctx.stroke();
    }
    text(ctx, signed(row.pnlPct, pctText), r.x + r.w - 18, y, {
      size: 12,
      mono: true,
      color: row.pnlPct >= 0 ? UP : DOWN,
      align: "right",
    });
  });
  ctx.restore();
}

/** Clawd：姿态全部来自 @/lib/clawd-motion（与页面同一份函数）。
 *  这里负责把它画成几何块，并用 filter(blur + brightness) + 缩放伪装景深：
 *  后退变小变糊变暗、走近变大先虚焦再对焦、转身用 scaleX 翻转。 */
function drawClawd(ctx: Ctx, r: Rect, t: number, alpha = 1) {
  drawCardBg(ctx, r, alpha);
  const pose = clawdPose(t);
  const dust = clawdDust(t);
  const cx = r.x + r.w / 2;
  const baseY = r.y + r.h - 36;
  const s = (138 / 132) * 1.18; // 世界坐标 ↔ 页面像素（含 1.18 倍画幅放大，与页面 Clawd 一致）

  // 地面辉光（跟着缩放一起呼吸）
  const glow = ctx.createRadialGradient(cx + pose.x, baseY + pose.y, 0, cx + pose.x, baseY + pose.y, r.w * 0.66);
  glow.addColorStop(0, `rgba(225,97,47,${0.26 * pose.tint})`);
  glow.addColorStop(0.55, `rgba(225,97,47,${0.10 * pose.tint})`);
  glow.addColorStop(1, "rgba(225,97,47,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(r.x, r.y, r.w, r.h);

  // 影子：越远越小越淡
  const far = Math.max(0, 1 - pose.scale) * 1.6 + Math.max(0, -pose.y) / 60;
  ctx.fillStyle = `rgba(0,0,0,${Math.max(0.12, 0.42 - far * 0.5)})`;
  ctx.beginPath();
  ctx.ellipse(
    cx + pose.x,
    baseY + pose.y + 2,
    (66 + 17) * s * pose.scale * (1 - far * 0.35),
    7 * s * pose.scale * (1 - far * 0.3),
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  // 速度线：起跳 / 冲近镜头时身体两侧的竖向拖影
  if (pose.streak > 0.02) {
    for (let i = 0; i < 4; i++) {
      const dir = i % 2 === 0 ? -1 : 1;
      const x = cx + pose.x + dir * (70 + (1 - pose.streak) * 22 + 6 + (i % 3) * 9);
      const y0 = baseY + pose.y - (54 + (i % 2) * 26);
      const len = (26 + (i % 3) * 14) * (0.55 + pose.streak * 0.9);
      const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
      g.addColorStop(0, "rgba(244,128,74,0)");
      g.addColorStop(1, `rgba(244,128,74,${0.85 * pose.streak})`);
      ctx.fillStyle = g;
      ctx.fillRect(x - 1, y0, 2.2, len);
    }
  }

  // 主体：一次 transform + filter 搞定景深、转身、挤压、倾斜
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.filter = `blur(${pose.blur.toFixed(2)}px) brightness(${pose.tint.toFixed(2)})`;
  ctx.translate(cx + pose.x, baseY + pose.y);
  ctx.scale(pose.scale * pose.scaleX, pose.scale);
  ctx.rotate((pose.rot * Math.PI) / 180);
  ctx.scale(1, pose.squash);

  const legX = [-50, -22, 10, 38];
  const legLift = [pose.legL, 0, 0, pose.legR];
  legX.forEach((lx, i) => {
    ctx.fillStyle = "#B84A1D";
    ctx.fillRect(lx * s, (-14 - legLift[i]) * s, 12 * s, 14 * s);
  });

  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.translate((side < 0 ? -68 : 68) * s, -66 * s);
    ctx.rotate(((side < 0 ? pose.armL : pose.armR) * Math.PI) / 180);
    ctx.fillStyle = "#B84A1D";
    ctx.fillRect(-7.5 * s, 0, 15 * s, 26 * s);
    ctx.restore();
  }

  const grad = ctx.createLinearGradient(0, -86 * s, 0, -16 * s);
  grad.addColorStop(0, "#F4804A");
  grad.addColorStop(0.42, "#E1612F");
  grad.addColorStop(0.72, "#E1612F");
  grad.addColorStop(1, "#B84A1D");
  ctx.fillStyle = grad;
  ctx.fillRect(-66 * s, -86 * s, 132 * s, 70 * s);

  ctx.fillStyle = "rgba(255,255,255,0.30)";
  ctx.fillRect(-60 * s, -81 * s, 120 * s, 4 * s);
  ctx.fillStyle = "rgba(0,0,0,0.16)";
  ctx.fillRect(-66 * s, -19 * s, 132 * s, 3 * s);

  for (const ex of [-32, 20]) {
    const eh = 24 * pose.eyeOpen * s;
    const ey = -64 * s + (24 - 24 * pose.eyeOpen) * s * 0.5;
    ctx.fillStyle = "#141416";
    ctx.fillRect(ex * s + pose.eyeX * s, ey, 12 * s, eh);
  }
  ctx.restore();

  // 落地扬尘
  if (dust > 0) {
    for (let i = 0; i < 8; i++) {
      const dir = i % 2 === 0 ? -1 : 1;
      const spread = (i % 4) * 5 + 6;
      const px = cx + pose.x + dir * spread * (1 - dust) * 1.9 * s;
      const py = baseY + 4 - 12 * (1 - dust) * (0.5 + (i % 3) * 0.4);
      ctx.save();
      ctx.globalAlpha = dust * 0.75 * alpha;
      ctx.fillStyle = i % 3 === 0 ? "#F4804A" : "#B84A1D";
      ctx.translate(px, py);
      ctx.rotate((1 - dust) * 2.1 * dir);
      ctx.fillRect(-2, -2, (4 + (i % 3)) * s, 4 * s);
      ctx.restore();
    }
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  text(ctx, "CLAWD", cx, r.y + r.h - 14, {
    size: 9,
    mono: true,
    color: "rgba(255,255,255,0.30)",
    align: "center",
  });
  ctx.restore();
}

function drawSummary(
  ctx: Ctx,
  r: Rect,
  cards: readonly StrategyCard[],
  day: string | null,
  alpha: number,
) {
  const rows = cards.map((c) => {
    const snap = snapOf(c, day);
    const equity = snap?.equity ?? c.startEquity;
    const pnl = equity - c.startEquity;
    return { card: c, equity, pnl, pnlPct: pnl / Math.max(1e-9, c.startEquity), mdd: c.maxDrawdown };
  });
  const equity = rows.reduce((s, x) => s + x.equity, 0);
  const start = rows.reduce((s, x) => s + x.card.startEquity, 0);
  const pnl = equity - start;
  const pnlPct = pnl / Math.max(1e-9, start);
  const best = rows.reduce((a, b) => (b.pnlPct > a.pnlPct ? b : a), rows[0]);
  const worst = rows.reduce((a, b) => (b.pnlPct < a.pnlPct ? b : a), rows[0]);
  const mdd = rows.reduce((m, x) => Math.max(m, x.mdd), 0);

  drawCardBg(ctx, r, alpha);
  ctx.save();
  ctx.globalAlpha = alpha;
  const cells = [
    { label: "组合权益", value: money(equity), color: pnl >= 0 ? UP : DOWN, sub: `${rows.length} 策略 · ${day ?? "—"}` },
    { label: "累计盈亏", value: signed(pnl, money), color: pnl >= 0 ? UP : DOWN, sub: signed(pnlPct, pctText) },
    { label: "最佳策略", value: best.card.name, color: UP, sub: signed(best.pnlPct, pctText) },
    { label: "最差策略", value: worst.card.name, color: DOWN, sub: signed(worst.pnlPct, pctText) },
    { label: "最大回撤", value: pctText(mdd), color: "rgba(244,244,245,0.66)", sub: "单策略口径" },
  ];
  const cellW = r.w / cells.length;
  cells.forEach((c, i) => {
    const x = r.x + i * cellW;
    if (i > 0) {
      ctx.strokeStyle = BORDER;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, r.y + 18);
      ctx.lineTo(x, r.y + r.h - 18);
      ctx.stroke();
    }
    text(ctx, c.label, x + 18, r.y + 28, { size: 11, color: MUTED });
    text(ctx, c.value, x + 18, r.y + 56, {
      size: 18,
      mono: true,
      weight: 600,
      color: c.color,
      maxW: cellW - 36,
    });
    text(ctx, c.sub, x + 18, r.y + 74, {
      size: 10,
      mono: true,
      color: MUTED,
      maxW: cellW - 36,
    });
  });
  ctx.restore();
}

function drawFooter(
  ctx: Ctx,
  r: Rect,
  data: CardsData,
  dayCount: number,
  dayIdx: number,
  alpha: number,
) {
  ctx.save();
  ctx.globalAlpha = alpha;
  const progress = dayCount > 1 ? dayIdx / (dayCount - 1) : 1;
  // 与页面版式一致：一条顶边 + 进度压在线上
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(r.x, r.y + 10);
  ctx.lineTo(r.x + r.w, r.y + 10);
  ctx.stroke();
  ctx.fillStyle = "rgba(52,211,153,0.70)";
  ctx.fillRect(r.x, r.y + 9.5, Math.max(2, r.w * progress), 1.6);

  text(ctx, `run ${data.runId} · 策略单工厂 / 周频回放`, r.x, r.y + 40, {
    size: 11,
    mono: true,
    color: FAINT,
  });
  text(ctx, `${Math.min(dayCount, dayIdx + 1)} / ${dayCount} 个交易日`, r.x + r.w, r.y + 40, {
    size: 11,
    mono: true,
    color: FAINT,
    align: "right",
  });
  text(
    ctx,
    "全部曲线基于本地快照回放，未接真实行情；页面为策略可执行性与纪律校验用途，不构成投资建议。",
    r.x,
    r.y + 64,
    { size: 11, color: "rgba(244,244,245,0.28)" },
  );
  ctx.restore();
}

/** 指数序列：导出时单独取一次；失败就画占位，不阻塞导出 */
async function fetchIndex(): Promise<
  { name: string; code: string; daily: { date: string; equity: number }[] } | null
  > {
  try {
    const r = await fetch(
      "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.000001&fields1=f1,f2,f3&fields2=f51,f53&klt=101&fqt=1&end=20500101&lmt=120",
    );
    const j = await r.json();
    const d = j?.data;
    if (!d?.klines?.length) return null;
    return {
      name: d.name,
      code: `${d.market === 1 ? "SH" : "SZ"}${d.code}`,
      daily: d.klines.map((s: string) => {
        const [date, close] = s.split(",");
        return { date, equity: +close };
      }),
    };
  } catch {
    return null;
  }
}

export interface ExportOptions {
  data: CardsData;
  days: readonly string[];
  onProgress?: (p: number, frame: number, total: number) => void;
  shouldCancel?: () => boolean;
}

export interface ExportResult {
  blob: Blob;
  ext: "mp4" | "webm";
  seconds: number;
  frames: number;
  /** 是否带音轨（AAC） */
  hasAudio: boolean;
}

/* ------------------------------------------------------------------ *
 * 音轨：把页面里那套音效（流光 pop / 榜首 success / 条件单键盘音）混进导出视频
 * 用 OfflineAudioContext 离线渲染成 48kHz 立体声，再用 WebCodecs AudioEncoder
 * 编成 AAC 交给 mp4-muxer——不依赖任何浏览器手势策略。
 * ------------------------------------------------------------------ */

const SR = 48000;

async function decodeSfx(src: string): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(src);
    if (!res.ok) return null;
    const AC: any =
      (globalThis as any).AudioContext ??
      (globalThis as any).webkitAudioContext;
    if (!AC) return null;
    const tmp = new AC({ sampleRate: SR });
    const buf = await tmp.decodeAudioData(await res.arrayBuffer());
    void tmp.close?.();
    return buf;
  } catch {
    return null;
  }
}

/**
 * 逐日榜单顺序，带最短停留：排名变化后至少停留 ORDER_HOLD_S 秒才允许再换。
 * 画面与音轨（换榜首提示音）共用这一份顺序，保证声音和换位动画同步。
 */
function stableOrders(
  cards: readonly StrategyCard[],
  days: readonly string[],
): string[][] {
  const raw = days.map((day) =>
    cards
      .map((c) => {
        const snap = snapOf(c, day);
        const eq = snap?.equity ?? c.startEquity;
        const pct = c.startEquity > 0 ? (eq - c.startEquity) / c.startEquity : 0;
        return { id: c.strategy, pct };
      })
      .sort((a, b) => b.pct - a.pct)
      .map((x) => x.id),
  );
  const pcts = days.map((day) => {
    const m = new Map<string, number>();
    for (const c of cards) {
      const snap = snapOf(c, day);
      const eq = snap?.equity ?? c.startEquity;
      m.set(c.strategy, c.startEquity > 0 ? (eq - c.startEquity) / c.startEquity : 0);
    }
    return m;
  });
  // 停留期间可能出现「负收益排在正收益前面」这种明显倒挂：超过阈值就立即纠正
  const inverted = (order: string[], m: Map<string, number>) =>
    order.some((id, k) => {
      if (k === 0) return false;
      const a = m.get(order[k - 1]);
      const b = m.get(id);
      return a !== undefined && b !== undefined && a < b - ORDER_MAX_LAG_PP;
    });
  const out: string[][] = [];
  let acc = raw[0] ?? [];
  let lastAt = -Infinity;
  days.forEach((_, i) => {
    const t = INTRO_S + i * DAY_S;
    const same = raw[i].length === acc.length && raw[i].every((id, k) => acc[k] === id);
    if (same) {
      out.push(acc);
      return;
    }
    if (t - lastAt >= ORDER_HOLD_S || inverted(acc, pcts[i])) {
      acc = raw[i];
      lastAt = t;
    }
    out.push(acc);
  });
  return out;
}

/** 渲染整条音轨；没有素材或离线上下文不可用时返回 null（退化为无声视频） */
async function buildSoundtrack(
  data: CardsData,
  days: readonly string[],
  totalSeconds: number,
): Promise<AudioBuffer | null> {
  const OAC: any = (globalThis as any).OfflineAudioContext;
  if (!OAC) return null;
  const [pop, success, kb] = await Promise.all([
    decodeSfx("/sfx/pop.mp3"),
    decodeSfx("/sfx/success.mp3"),
    decodeSfx("/sfx/keyboard.mp3"),
  ]);
  if (!pop && !success && !kb) return null;

  const frames = Math.ceil(totalSeconds * SR);
  const off = new OAC(2, frames, SR);
  const play = (buf: AudioBuffer | null, at: number, gain: number, hold?: number) => {
    if (!buf) return;
    const t = Math.max(0, Math.min(totalSeconds - 0.05, at));
    const node = off.createBufferSource();
    const g = off.createGain();
    node.buffer = buf;
    g.gain.value = gain;
    node.connect(g).connect(off.destination);
    node.start(t);
    if (hold) node.stop(t + hold);
  };

  // 1) 开场：板子出现时一声 success
  play(success, 0.18, 0.42);

  // 2) 流光光点：每 14 个交易日释放一批，跟页面节奏一致
  const slotDays = days.map((_, i) => Math.floor((i + 1) / 14));
  let prevSlot = 0;
  slotDays.forEach((slot, i) => {
    if (slot > prevSlot) {
      play(pop, INTRO_S + i * DAY_S, 0.4);
      prevSlot = slot;
    }
  });

  // 3) 榜首更换：跟排行榜提示音同步
  const tops = stableOrders(data.cards, days).map((o) => o[0] ?? "");
  for (let i = 1; i < tops.length; i++) {
    if (tops[i] !== tops[i - 1]) play(success, INTRO_S + i * DAY_S, 0.32);
  }

  // 4) 条件单区间：键盘氛围音，随机几次短促触发
  const kbDays: number[] = [];
  let first = Number.POSITIVE_INFINITY;
  let last = -1;
  days.forEach((d, i) => {
    const hasOrder = data.cards.some((c) =>
      c.events.some((e) => e.legs?.length && e.date <= d),
    );
    if (hasOrder) {
      kbDays.push(i);
      first = Math.min(first, i);
      last = Math.max(last, i);
    }
  });
  if (kb && kbDays.length) {
    const t0 = INTRO_S + Math.max(0, first) * DAY_S;
    const t1 = INTRO_S + Math.max(0, last) * DAY_S + 0.5;
    let t = t0 + 0.15;
    let seed = 7;
    while (t < t1 && t < totalSeconds - 0.4) {
      seed = (seed * 1103515245 + 12345) % 2147483647;
      const span = Math.min(1.1, kb.duration);
      play(kb, t, 0.16, span);
      t += 0.7 + ((seed % 1000) / 1000) * 1.6;
    }
  }

  return off.startRendering();
}

/** 把渲染好的音轨编成 AAC 交给 muxer */
async function encodeAudioTrack(
  muxer: InstanceType<typeof Muxer>,
  buffer: AudioBuffer,
  onError: (e: Error) => void,
) {
  const AE: any = (globalThis as any).AudioEncoder;
  const AD: any = (globalThis as any).AudioData;
  if (!AE || !AD) return false;
  try {
    const support = await AE.isConfigSupported({
      codec: "mp4a.40.2",
      sampleRate: SR,
      numberOfChannels: 2,
      bitrate: 128_000,
    });
    if (!support?.supported) return false;
  } catch {
    return false;
  }
  const encoder = new AE({
    output: (chunk: any, meta: any) => muxer.addAudioChunk(chunk, meta),
    error: (e: unknown) => onError(e instanceof Error ? e : new Error(String(e))),
  });
  encoder.configure({
    codec: "mp4a.40.2",
    sampleRate: SR,
    numberOfChannels: 2,
    bitrate: 128_000,
  });
  const total = buffer.length;
  const chunk = 1024;
  const l = buffer.getChannelData(0);
  const r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l;
  for (let i = 0; i < total; i += chunk) {
    const n = Math.min(chunk, total - i);
    const planar = new Float32Array(n * 2);
    planar.set(l.subarray(i, i + n), 0);
    planar.set(r.subarray(i, i + n), n);
    const ad = new AD({
      format: "f32-planar",
      sampleRate: SR,
      numberOfFrames: n,
      numberOfChannels: 2,
      timestamp: Math.round((i / SR) * 1e6),
      data: planar,
    });
    encoder.encode(ad);
    ad.close();
    while (encoder.encodeQueueSize > 12) {
      await new Promise<void>((res) => setTimeout(res, 4));
    }
  }
  await encoder.flush();
  return true;
}

export async function exportBoardVideo(o: ExportOptions): Promise<ExportResult> {
  const { data, days } = o;
  if (!days.length) throw new Error("没有可回放的交易日");

  const layout: BoardLayout = buildLayout(data.cards.map((c) => c.strategy));
  const rawIndex = await fetchIndex();
  // 指数与卡片同长同序：只取回放交易日，窗口外的行情不画
  const index = rawIndex
    ? {
        name: rawIndex.name,
        code: rawIndex.code,
        daily: alignIndexToDays(
          rawIndex.daily.map((d) => ({ date: d.date, close: d.equity })),
          days,
        ),
      }
    : null;

  try {
    await document.fonts.ready;
    await document.fonts.load('600 24px "Geist Variable"');
    await document.fonts.load('400 12px "Geist Mono Variable"');
  } catch {
    /* 字体缺失时用系统回退，不阻塞导出 */
  }

  const totalSeconds = INTRO_S + (days.length - 1) * DAY_S + HOLD_S;
  const totalFrames = Math.ceil(totalSeconds * FPS);
  resetExportAnim();

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D 不可用");

  const edges = buildBoardEdges(
    layout.index,
    layout.leaderboard,
    data.cards.map((c) => layout.strategies[c.strategy]),
    CORRIDOR_X,
  );
  const edgeTotal = edges.reduce((m, e) => Math.max(m, e.len), 0);
  const orders = stableOrders(data.cards, days);

  // 每张卡的情绪信号：日度冲击（用于头部光晕/冲击环/卡片抖动）与连续同向（用于背景染色）
  const motions = new Map(
    data.cards.map((c) => [
      c.strategy,
      { rows: computeMotions(c.daily, c.startEquity), shocksByDay: new Map<number, number>() },
    ]),
  );
  for (const [, m] of motions) {
    m.rows.forEach((r, i) => {
      if (r.shock > 0.02) m.shocksByDay.set(i, r.shock);
    });
  }
  const headEnergy = (strategy: string, t: number) => {
    const m = motions.get(strategy);
    if (!m) return 0;
    let e = 0;
    for (const [i, strength] of m.shocksByDay) {
      const ts = INTRO_S + i * DAY_S;
      const dt = t - ts;
      if (dt < 0 || dt > 1.2) continue;
      e = Math.max(e, strength * Math.exp(-dt / 0.26));
    }
    return Math.min(1, e);
  };

  const drawFrame = (t: number) => {
    // 背景
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
    // 极光背景：三处色斑，玻璃卡压在上面才有透光感
    const glowA = ctx.createRadialGradient(W * 0.16, H * 0.05, 20, W * 0.16, H * 0.05, H * 0.72);
    glowA.addColorStop(0, "rgba(56,189,248,0.10)");
    glowA.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glowA;
    ctx.fillRect(0, 0, W, H);

    const glowB = ctx.createRadialGradient(W * 0.92, H * 0.34, 20, W * 0.92, H * 0.34, W * 0.72);
    glowB.addColorStop(0, "rgba(99,102,241,0.10)");
    glowB.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glowB;
    ctx.fillRect(0, 0, W, H);

    const glowC = ctx.createRadialGradient(W * 0.28, H * 0.92, 20, W * 0.28, H * 0.92, H * 0.55);
    glowC.addColorStop(0, "rgba(52,211,153,0.07)");
    glowC.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glowC;
    ctx.fillRect(0, 0, W, H);

    // 时间轴：intro 后逐日推进
    const dayFloatRaw = (t - INTRO_S) / DAY_S;
    const dayFloat = Math.min(days.length - 1, Math.max(0, dayFloatRaw));
    const dayIdx = Math.min(days.length - 1, Math.max(0, Math.floor(dayFloat)));
    const day = days[dayIdx];

    // 连线 + 流光：开场即在，不再随卡片淡入
    const lineA = 1;
    ctx.save();
    ctx.globalAlpha = lineA * 0.14;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1;
    for (const e of edges) {
      const path = new Path2D(e.d);
      ctx.stroke(path);
    }
    const dotPhase = (t * 0.55) % 1;
    for (const e of edges) {
      for (let k = 0; k < 2; k++) {
        const d = ((dotPhase + k * 0.5) % 1) * edgeTotal;
        if (d > e.len) continue;
        const p = pointOnPath(e.d, d);
        if (!p) continue;
        ctx.globalAlpha = lineA * 0.75;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = lineA * 0.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // 页眉 / 指数 / 排名 / 卡片 / 汇总：第一帧就全部到位，没有任何出场淡入
    drawTitleBlock(ctx, layout.title, day, data, 1);

    // 指数卡：跟着指数自己的连涨连跌染色，并用当日冲击驱动曲线头部
    const idxRows = computeMotions(
      (index?.daily ?? []).map((d) => ({ date: d.date, equity: d.equity })),
      index?.daily[0]?.equity ?? 1,
    );
    const idx = Math.min(idxRows.length - 1, Math.max(0, Math.round(dayFloat)));
    const im = idxRows[idx];
    const idxSeries = index?.daily ?? [];
    const idxLast = idxSeries[Math.min(idxSeries.length - 1, Math.max(0, idx))];
    const idxFirst = idxSeries[0];
    // 指数卡同理：和指数曲线同色（相对窗口首日收盘涨=红），强度取同向连涨/连跌天数
    const idxDir =
      idxLast && idxFirst ? (idxLast.equity >= idxFirst.equity ? 1 : -1) : 0;
    const idxK =
      im && idxDir !== 0 && Math.sign(im.streak) === idxDir
        ? Math.min(1, Math.max(0, (Math.abs(im.streak) - 2) / 4))
        : 0;
    drawIndex(ctx, layout.index, index, day, dayFloat, 1, {
      head: im ? Math.min(1, im.shock) : 0,
      streakDir: idxDir,
      streakK: idxK,
    });

    drawLeaderboard(ctx, layout.leaderboard, data.cards, day, 1, orders[dayIdx]);
    // 排行下面的 Clawd：一直在浮动/眨眼/摆手，给整板加点活气
    if (layout.mascot) drawClawd(ctx, layout.mascot, t, 1);

    data.cards.forEach((c) => {
      const r = layout.strategies[c.strategy];
      const m = motions.get(c.strategy)?.rows[dayIdx];
      // 染色必须和曲线同色：曲线按「相对起始净值」判红绿，这里用同一口径；
      // 强度只取与它同向的连续天数，避免出现「曲线是绿的、卡背景是红的」
      const snapE = c.daily[Math.min(c.daily.length - 1, dayIdx)]?.equity ?? c.startEquity;
      const dir = snapE >= c.startEquity ? 1 : -1;
      const k =
        m && Math.sign(m.streak) === dir
          ? Math.min(1, Math.max(0, (Math.abs(m.streak) - 2) / 4))
          : 0;
      const head = headEnergy(c.strategy, t);
      const shocks = motions.get(c.strategy)?.shocksByDay ?? new Map<number, number>();
      // 冲击日卡片轻微“顶一下”，配合曲线冲击环
      const s = 1 + 0.016 * head;
      ctx.save();
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      ctx.translate(cx, cy);
      ctx.scale(s, s);
      ctx.translate(-cx, -cy);
      drawStrategy(
        ctx,
        r,
        c,
        day,
        dayFloat,
        1,
        t,
        days,
        head,
        [...shocks].map(([i, strength]) => ({
          i,
          strength,
          t: INTRO_S + i * DAY_S,
        })),
        dir,
        k,
      );
      ctx.restore();
    });

    drawSummary(ctx, layout.summary, data.cards, day, 1);
    drawFooter(ctx, layout.footer, data, days.length, dayIdx, 1);

    // 收尾压暗（把视线落回结论）
    if (t > totalSeconds - 0.6) {
      const a = Math.min(0.35, (t - (totalSeconds - 0.6)) * 0.6);
      ctx.fillStyle = `rgba(0,0,0,${a})`;
      ctx.fillRect(0, 0, W, H);
    }
  };

  const frameLimit = Math.min(totalFrames, Math.floor(totalSeconds * FPS) + 1);

  // 主路径：WebCodecs 逐帧编码
  const VE: any = (globalThis as any).VideoEncoder;
  if (VE && typeof (globalThis as any).VideoFrame !== "undefined") {
    const codecCandidates = ["avc1.640033", "avc1.64002a", "avc1.640028", "avc1.42e03c"];
    let codec: string | null = null;
    for (const candidate of codecCandidates) {
      try {
        const support = await VE.isConfigSupported({
          codec: candidate,
          width: W,
          height: H,
          bitrate: 12_000_000,
          framerate: FPS,
        });
        if (support.supported) {
          codec = candidate;
          break;
        }
      } catch {
        /* 试下一个 */
      }
    }
    if (codec) {
      // 音轨先离线渲染（OfflineAudioContext 不需要用户手势，也不受自动播放策略影响）
      let soundtrack: AudioBuffer | null = null;
      try {
        soundtrack = await buildSoundtrack(data, days, totalSeconds);
      } catch {
        soundtrack = null;
      }
      const muxer = new Muxer({
        target: new ArrayBufferTarget(),
        video: { codec: "avc", width: W, height: H },
        audio: soundtrack
          ? { codec: "aac", sampleRate: SR, numberOfChannels: 2 }
          : undefined,
        fastStart: "in-memory",
      });
      let encoderError: Error | null = null;
      let hasAudio = false;
      if (soundtrack) {
        hasAudio = await encodeAudioTrack(muxer, soundtrack, (e) => {
          encoderError = e;
        });
      }
      const encoder = new VE({
        output: (chunk: any, meta: any) => muxer.addVideoChunk(chunk, meta),
        error: (e: unknown) =>
          (encoderError = e instanceof Error ? e : new Error(String(e))),
      });
      encoder.configure({ codec, width: W, height: H, bitrate: 12_000_000, framerate: FPS });

      for (let i = 0; i < frameLimit; i++) {
        if (encoderError) throw encoderError;
        if (o.shouldCancel?.()) throw new Error("cancelled");
        drawFrame(Math.min(totalSeconds, i / FPS));
        const VF: any = (globalThis as any).VideoFrame;
        const frame = new VF(canvas, {
          timestamp: Math.round((i * 1e6) / FPS),
          duration: Math.round(1e6 / FPS),
        });
        encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
        frame.close();
        o.onProgress?.((i + 1) / frameLimit, i + 1, frameLimit);
        while (encoder.encodeQueueSize > 8) {
          await new Promise<void>((r) => setTimeout(r, 4));
        }
      }
      await encoder.flush();
      muxer.finalize();
      const { buffer } = muxer.target as ArrayBufferTarget;
      return {
        blob: new Blob([buffer], { type: "video/mp4" }),
        ext: "mp4",
        seconds: totalSeconds,
        frames: frameLimit,
        hasAudio,
      };
    }
  }

  // 回退：MediaRecorder 实时录制
  const pickMime = (): { mime: string; ext: "mp4" | "webm" } | null => {
    if (typeof MediaRecorder === "undefined") return null;
    const list: [string, "mp4" | "webm"][] = [
      ["video/mp4;codecs=avc1", "mp4"],
      ["video/mp4", "mp4"],
      ["video/webm;codecs=vp9", "webm"],
      ["video/webm", "webm"],
    ];
    for (const [mime, ext] of list) {
      if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
    }
    return null;
  };
  const target = pickMime();
  if (!target) throw new Error("当前浏览器不支持视频导出（需要 WebCodecs 或 MediaRecorder）");

  const stream = canvas.captureStream(FPS);
  const rec = new MediaRecorder(stream, {
    mimeType: target.mime,
    videoBitsPerSecond: 12_000_000,
  });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((done) => {
    rec.onstop = () => done();
  });
  drawFrame(0);
  rec.start();
  await new Promise<void>((done) => {
    const t0 = performance.now();
    const tick = () => {
      const t = Math.min(totalSeconds, (performance.now() - t0) / 1000);
      drawFrame(t);
      o.onProgress?.(t / totalSeconds, Math.round(t * FPS), frameLimit);
      if (t >= totalSeconds || o.shouldCancel?.()) return done();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // 让最后一帧停留
  await new Promise<void>((r) => setTimeout(r, 800));
  rec.stop();
  await stopped;
  stream.getTracks().forEach((tr) => tr.stop());
  return {
    blob: new Blob(chunks, { type: target.mime }),
    ext: target.ext,
    seconds: totalSeconds,
    frames: frameLimit,
    hasAudio: false,
  };
}

/** 页眉：无框版式，和页面顶部的标题块同一套（品牌 + 英文小标 + 周期 + 日期） */
function drawTitleBlock(
  ctx: Ctx,
  r: Rect,
  day: string | null,
  data: CardsData,
  alpha: number,
) {
  ctx.save();
  ctx.globalAlpha = alpha;
  text(ctx, "策略观测台", r.x, r.y + r.h - 8, { size: 27, weight: 600 });
  font(ctx, 27, 600);
  const titleW = ctx.measureText("策略观测台").width;
  font(ctx, 11, 400, true);
  ctx.fillStyle = "rgba(244,244,245,0.42)";
  ctx.fillText("STRATEGY OBSERVATORY", r.x + titleW + 14, r.y + r.h - 10);

  const cn = day
    ? (() => {
        const [y, m, d] = day.split("-");
        return `${y}年${m}月${d}日`;
      })()
    : "—";
  text(ctx, `${data.fromWeek} · ${data.weeks} 周回放`, r.x + r.w - 190, r.y + r.h - 12, {
    size: 12,
    mono: true,
    color: FAINT,
    align: "right",
  });
  text(ctx, cn, r.x + r.w, r.y + r.h - 8, {
    size: 15,
    weight: 600,
    mono: true,
    align: "right",
  });
  ctx.restore();
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export { EXPORT_FRAME, W as EXPORT_W, H as EXPORT_H };
