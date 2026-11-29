/** 规则原语：策略只组合这些，不重复造轮子 */

/** N 日动量：最后收盘 / N 个交易日前收盘 - 1 */
export function momentum(closes: number[], lookback: number): number | null {
  if (closes.length <= lookback) return null;
  const now = closes[closes.length - 1]!;
  const then = closes[closes.length - 1 - lookback]!;
  if (then <= 0) return null;
  return now / then - 1;
}

/** 简单移动均值 */
export function sma(closes: number[], n: number): number | null {
  if (closes.length < n) return null;
  const slice = closes.slice(-n);
  return slice.reduce((s, v) => s + v, 0) / n;
}

/** 波动率（日收益标准差） */
export function volatility(closes: number[], n: number): number | null {
  if (closes.length < n + 1) return null;
  const rets: number[] = [];
  for (let i = closes.length - n; i < closes.length; i++) {
    const prev = closes[i - 1]!;
    if (prev > 0) rets.push(closes[i]! / prev - 1);
  }
  if (rets.length < 2) return null;
  const mean = rets.reduce((s, v) => s + v, 0) / rets.length;
  const varr = rets.reduce((s, v) => s + (v - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(varr);
}

/** 按分数降序取前 n，score 为 null 的直接淘汰 */
export function topByScore<T extends { score: number | null }>(
  rows: T[],
  n: number,
): Array<T & { score: number }> {
  return rows
    .filter((r): r is T & { score: number } => r.score !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
}

export function round(n: number, digits = 3): number {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
}
