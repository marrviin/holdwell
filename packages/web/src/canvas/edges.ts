/**
 * 画布连线（世界坐标）：指数卡 → 策略卡，外加左右两列卡片之间的桥接。
 *
 * 左栏是「指数 + 排行」竖排、右栏是一行两张的策略卡，所以路线是：
 * 1. 指数卡右缘 → 栏间竖槽（CORRIDOR_X）→ 往下切进左列卡片左缘；
 * 2. 同一行的左右两张卡之间拉一条短桥；
 * 3. 指数卡底部 → 排行卡顶部，一条竖线。
 *
 * 连线层挂在节点下面，末端伸进卡片 10px，视觉上像能量注入卡片。
 */

import type { Rect } from "./viewport";

export interface Edge {
  id: string;
  d: string;
  len: number;
}

const probe =
  typeof document !== "undefined"
    ? document.createElementNS("http://www.w3.org/2000/svg", "path")
    : null;

/** 路径总长（世界单位）；非浏览器环境退化为估算值 */
export function pathLength(d: string): number {
  if (!probe) return 100;
  probe.setAttribute("d", d);
  return Math.max(1, probe.getTotalLength?.() ?? 100);
}

/** 路径上按弧长取点；用于视频导出的流光点位 */
export function pointOnPath(
  d: string,
  dist: number,
): { x: number; y: number } | null {
  if (!probe) return null;
  probe.setAttribute("d", d);
  const total = probe.getTotalLength?.() ?? 0;
  if (!total) return null;
  const p = probe.getPointAtLength?.(Math.min(total, Math.max(0, dist)));
  return p ? { x: p.x, y: p.y } : null;
}

/** 圆角折线：起点 → 竖槽 → 终点 */
function elbow(x0: number, y0: number, cx: number, x1: number, y1: number) {
  if (Math.abs(y0 - y1) < 6) {
    return [`M ${x0} ${y0}`, `L ${x1} ${y1}`].join(" ");
  }
  const dir = y1 > y0 ? 1 : -1;
  return [
    `M ${x0} ${y0}`,
    `Q ${cx} ${y0} ${cx} ${y0 + 12 * dir}`,
    `L ${cx} ${y1 - 12 * dir}`,
    `Q ${cx} ${y1} ${cx + 12} ${y1}`,
    `L ${x1} ${y1}`,
  ].join(" ");
}

/**
 * 整块板的连线。
 * @param index 指数卡矩形
 * @param leaderboard 排行卡矩形
 * @param cards 策略卡矩形（按布局顺序：一行两张）
 * @param corridorX 栏间竖槽的 x
 */
export function buildBoardEdges(
  index: Rect,
  leaderboard: Rect,
  cards: readonly Rect[],
  corridorX: number,
): Edge[] {
  const edges: Edge[] = [];
  const railCx = index.x + index.w / 2;

  // 指数 → 排行（左栏同一条竖线）
  const railD = `M ${railCx} ${index.y + index.h - 12} L ${railCx} ${leaderboard.y + 12}`;
  edges.push({ id: "rail", d: railD, len: pathLength(railD) });

  // 指数 → 左列卡片（右列靠同行的短桥接续，避免 8 张卡时线全部横穿左列）
  const cy = index.y + index.h / 2;
  const firstColX = cards[0]?.x ?? 0;
  cards.forEach((c, i) => {
    if (Math.abs(c.x - firstColX) > 1) return; // 只连左列（栏间通道能直达的那一列）
    const ty = c.y + c.h / 2;
    const d = elbow(index.x + index.w, cy, corridorX, c.x + 10, ty);
    edges.push({ id: `idx-${i}`, d, len: pathLength(d) });
  });

  // 同一行左右两张之间的桥
  for (let i = 0; i + 1 < cards.length; i += 2) {
    const a = cards[i];
    const b = cards[i + 1];
    const y = Math.min(a.y, b.y) + a.h / 2;
    const d = `M ${a.x + a.w - 6} ${y} L ${b.x + 6} ${y}`;
    edges.push({ id: `bridge-${i}`, d, len: pathLength(d) });
  }

  return edges;
}
