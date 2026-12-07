/**
 * 盘面布局：块面积 ∝ 成交额（压到 6 倍差），排成"行带"（banded rows）。
 *
 * 为什么不用 squarify：13 只标的时 squarify 会把末尾几块切成 80×260 的竖条，
 * 数字和原因全挤在一起。视觉稿里稳定的做法是**先分行、行高按面积和分配、
 * 行内宽度按面积分配**——每块都接近方形，行数由 √(n·H/W) 决定。
 *
 * 同一份输入永远是同一个结果，逐日回放时块只在数值真的变了才移动。
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const AREA_POWER = 0.55;
/** 面积下限系数：防止成交额为 0 的标的算出 0 面积 */
export const MIN_AREA = 1e6;
/** 最大块 / 最小块的面积比：真实成交额差 40 倍，全画出来小票会消失 */
export const AREA_RATIO = 6;

export function buildTreemap(
  entries: { key: string; amount: number }[],
  width: number,
  height: number,
): Map<string, Rect> {
  const out = new Map<string, Rect>();
  if (entries.length === 0 || width <= 0 || height <= 0) return out;

  const raw = entries.map((e) => ({
    key: e.key,
    v: Math.pow(Math.max(e.amount, MIN_AREA), AREA_POWER),
  }));
  const lo = Math.min(...raw.map((r) => r.v));
  const hi = Math.max(...raw.map((r) => r.v));
  const span = hi - lo || 1;

  const items = raw
    .map((r) => ({ key: r.key, area: 1 + ((r.v - lo) / span) * (AREA_RATIO - 1) }))
    .sort((a, b) => b.area - a.area || (a.key < b.key ? -1 : 1));

  const n = items.length;
  if (n === 1) {
    out.set(items[0]!.key, { x: 0, y: 0, w: width, h: height });
    return out;
  }

  const total = items.reduce((s, i) => s + i.area, 0);
  const rowsCount = Math.max(1, Math.min(n, Math.round(Math.sqrt((n * height) / width))));

  // 分行用"前缀和最接近等分点"：行数恰好 rowsCount，每行至少一块，
  // 不会出现贪心切分那样把最后两小块各压成一条 30px 的细带
  const prefix = [0];
  for (const it of items) prefix.push(prefix[prefix.length - 1]! + it.area);

  const cuts: number[] = [];
  let prev = 0;
  // 切点不按"面积等分"选，而按"这一行每块的宽高比"选：
  // 目标比例 1.15，1 块独占整行会被判为太扁，自然退化到 2~4 块一行
  const TARGET_RATIO = 1.15;
  for (let k = 1; k < rowsCount; k++) {
    const minIdx = prev + 1;
    const maxIdx = n - (rowsCount - k);
    let bestIdx = minIdx;
    let bestScore = Infinity;
    for (let i = minIdx; i <= maxIdx; i++) {
      const rowSum = prefix[i]! - prefix[prev]!;
      const blocks = i - prev;
      const bw = width / blocks;
      const bh = (rowSum / total) * height;
      const score = Math.abs(Math.log(bw / bh / TARGET_RATIO));
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    cuts.push(bestIdx);
    prev = bestIdx;
  }

  const rows: { key: string; area: number }[][] = [];
  let from = 0;
  for (const cut of [...cuts, n]) {
    rows.push(items.slice(from, cut));
    from = cut;
  }

  let y = 0;
  for (const row of rows) {
    const rowSum = row.reduce((s, i) => s + i.area, 0);
    const rh = (rowSum / total) * height;
    let x = 0;
    for (const it of row) {
      const rw = (it.area / rowSum) * width;
      out.set(it.key, { x, y, w: rw, h: rh });
      x += rw;
    }
    y += rh;
  }
  return out;
}
