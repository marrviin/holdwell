import type { Bar, Fill, LedgerState, Position, RiskConfig } from './types.js';
import type { Instruction } from './schema.js';

/**
 * 成交模拟。规则写死在代码里，不靠文档：
 * - 成交发生在 validFrom 当天（或之后的第一个交易日）
 * - next-open：按当日开盘价成交；next-close：按当日收盘价成交
 * - 滑点始终对己方不利
 * - amount 型指令按成交价折算成整手数量
 */
export interface FillContext {
  tradingDays: string[];
  barsByCode: Map<string, Bar[]>;
  risk: RiskConfig;
  orderId: string;
  validFrom: string;
}

function firstBarOnOrAfter(bars: Bar[], date: string): Bar | null {
  return bars.find((b) => b.date >= date) ?? null;
}

export function simulateFills(
  instructions: Instruction[],
  state: LedgerState,
  ctx: FillContext,
): { fills: Fill[]; state: LedgerState; skipped: string[] } {
  const fills: Fill[] = [];
  const skipped: string[] = [];
  let cash = state.cash;
  const positions: Position[] = state.positions.map((p) => ({ ...p }));

  for (const ins of instructions) {
    const bars = ctx.barsByCode.get(ins.symbol);
    if (!bars || bars.length === 0) {
      skipped.push(`${ins.symbol}: 无行情，无法成交`);
      continue;
    }
    const bar = firstBarOnOrAfter(bars, ctx.validFrom);
    if (!bar) {
      skipped.push(`${ins.symbol}: ${ctx.validFrom} 之后没有交易日`);
      continue;
    }
    const raw = ctx.risk.fillPolicy === 'next-open' ? bar.open : bar.close;
    const slip = ctx.risk.slippageBps / 10000;
    const price = ins.side === 'BUY' ? raw * (1 + slip) : raw * (1 - slip);

    if (ins.side === 'BUY') {
      const budget = ins.amount ?? (ins.qty ?? 0) * price;
      const lot = ins.lot || ctx.risk.lotSize;
      const qty = ins.qty ?? Math.floor(budget / price / lot) * lot;
      if (qty <= 0) {
        skipped.push(`${ins.symbol}: 预算 ${budget.toFixed(2)} 不足一手`);
        continue;
      }
      const amount = qty * price;
      const fee = amount * ctx.risk.feeRate;
      if (amount + fee > cash + 1e-6) {
        skipped.push(`${ins.symbol}: 现金不足（需 ${(amount + fee).toFixed(2)}，有 ${cash.toFixed(2)}）`);
        continue;
      }
      const existing = positions.find((p) => p.symbol === ins.symbol);
      if (existing) {
        const totalCost = existing.avgCost * existing.qty + amount;
        existing.qty += qty;
        existing.avgCost = totalCost / existing.qty;
      } else {
        positions.push({ symbol: ins.symbol, name: ins.name, qty, avgCost: price });
      }
      fills.push({
        symbol: ins.symbol,
        name: ins.name,
        side: 'BUY',
        qty,
        price,
        amount,
        fee,
        date: bar.date,
        orderId: ctx.orderId,
      });
      cash -= amount + fee;
    } else {
      const pos = positions.find((p) => p.symbol === ins.symbol);
      if (!pos || pos.qty <= 0) {
        skipped.push(`${ins.symbol}: 无持仓可卖`);
        continue;
      }
      const qty = Math.min(ins.qty ?? pos.qty, pos.qty);
      const amount = qty * price;
      const fee = amount * ctx.risk.feeRate;
      pos.qty -= qty;
      if (pos.qty === 0) positions.splice(positions.indexOf(pos), 1);
      fills.push({
        symbol: ins.symbol,
        name: ins.name,
        side: 'SELL',
        qty,
        price,
        amount,
        fee,
        date: bar.date,
        orderId: ctx.orderId,
      });
      cash += amount - fee;
    }
  }

  return {
    fills,
    skipped,
    state: { cash, positions, equity: 0, lastWeek: state.lastWeek },
  };
}

/** 用收盘价重估组合净值 */
export function markToMarket(state: LedgerState, barsByCode: Map<string, Bar[]>, asOf: string): number {
  let value = state.cash;
  for (const p of state.positions) {
    const bars = barsByCode.get(p.symbol) ?? [];
    const bar = [...bars].reverse().find((b) => b.date <= asOf);
    value += (bar?.close ?? p.avgCost) * p.qty;
  }
  return value;
}
