import type { Fill } from './types.js';

export interface CurvePoint {
  week: string;
  asOf: string;
  equity: number;
  cash: number;
  deployedPct: number;
}

export function maxDrawdown(curve: number[]): number {
  let peak = -Infinity;
  let mdd = 0;
  for (const v of curve) {
    peak = Math.max(peak, v);
    if (peak > 0) mdd = Math.max(mdd, (peak - v) / peak);
  }
  return mdd;
}

/**
 * 胜率按「平仓方向」算：只有卖出才结算一次盈亏。
 * 一周内的买单不计入胜率，避免用持仓浮盈当胜率。
 */
export function realisedTrades(fills: Fill[], costBasis: Map<string, { qty: number; cost: number }>) {
  const trades: { symbol: string; pnl: number; pnlPct: number }[] = [];
  for (const f of fills) {
    if (f.side !== 'SELL') continue;
    const basis = costBasis.get(f.symbol);
    if (!basis || basis.qty === 0) continue;
    const costPerShare = basis.cost / basis.qty;
    const pnl = (f.price - costPerShare) * f.qty - f.fee;
    trades.push({
      symbol: f.symbol,
      pnl,
      pnlPct: (f.price - costPerShare) / costPerShare,
    });
  }
  return trades;
}

export function summariseCurve(curve: CurvePoint[]) {
  if (curve.length === 0) {
    return { weeks: 0, totalReturn: 0, maxDrawdown: 0, winRate: 0, avgTurnover: 0 };
  }
  const start = curve[0]!.equity;
  const end = curve[curve.length - 1]!.equity;
  return {
    weeks: curve.length,
    totalReturn: start > 0 ? end / start - 1 : 0,
    maxDrawdown: maxDrawdown(curve.map((c) => c.equity)),
    winRate: 0,
    avgTurnover: curve.reduce((s, c) => s + c.deployedPct, 0) / curve.length,
  };
}
