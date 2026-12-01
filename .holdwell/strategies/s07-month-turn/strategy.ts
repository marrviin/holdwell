import { defineStrategy, round } from '@holdwell/core';
import type { DraftInstruction, Selection } from '@holdwell/core';

/**
 * s07 · 月末效应（信号来源：日历换月窗口，不是任何价格指标）
 *
 * 假设：换月那一周资金面与调仓窗口重叠，宽基指数在该窗口的正漂移概率高于普通周。
 * 因此只在“执行周跨越自然月边界”时建仓，买入固定宽基篮子，下一周即平掉；
 * 非换月周只平不建。信号只取决于日历，与价格/量能无关。
 */
const BASKET = [
  { code: '510300', name: '沪深300ETF' },
  { code: '510500', name: '中证500ETF' },
];

const monthOf = (d: string) => d.slice(0, 7);

export default defineStrategy({
  meta: {
    id: 's07',
    name: '月末效应',
    version: '0.1.0',
    description: '执行周跨越自然月边界时买入固定宽基篮子，下一周平仓；非换月周只平不建',
    cadence: 'sunday-2100',
    skillDir: 'packages/strategies/s07-month-turn',
  },

  select(ctx): Selection[] {
    const crosses =
      monthOf(ctx.asOf) !== monthOf(ctx.validFrom) ||
      monthOf(ctx.validFrom) !== monthOf(ctx.validUntil);
    if (!crosses) {
      ctx.log(`s07 ${ctx.asOf}→${ctx.validUntil} 未跨自然月，本期只平不建`);
      return [];
    }
    const held = new Set(ctx.positions.map((p) => p.symbol));
    return BASKET.map((item, i) => ({
      symbol: item.code,
      name: item.name,
      score: 1 - i * 0.01,
      rank: i + 1,
      reasons: [
        `换月窗口：asOf ${ctx.asOf}，执行周 ${ctx.validFrom}~${ctx.validUntil}`,
        held.has(item.code) ? '窗口内续持' : '窗口内新建',
      ],
    }));
  },

  build(ctx, selection: Selection[]): DraftInstruction[] {
    const out: DraftInstruction[] = [];
    const keep = new Set(selection.map((s) => s.symbol));

    for (const p of ctx.positions) {
      if (keep.has(p.symbol)) continue;
      const bars = ctx.series(p.symbol);
      const last = bars[bars.length - 1];
      if (!last) continue;
      out.push({
        symbol: p.symbol,
        name: p.name,
        side: 'SELL',
        orderType: 'CONDITION',
        trigger: { kind: 'close', op: '>=', value: round(last.close * 0.995) },
        qty: p.qty,
        validUntil: ctx.validUntil,
        reason: { signalRef: 'monthturn:exit', score: -1, rank: 1 },
      });
    }

    if (!selection.length) return out;

    const positionValue = ctx.equity - ctx.cash;
    const sellProceeds = out.reduce((s, i) => s + (i.qty ?? 0) * i.trigger.value, 0);
    const headroom = ctx.equity * ctx.risk.maxDeployedPct - (positionValue - sellProceeds);
    const perName = Math.min(
      ctx.equity * ctx.risk.perSymbolPct,
      headroom / selection.length,
      (ctx.cash + sellProceeds) / selection.length,
    );
    if (perName < 100) return out;
    const amount = Math.floor(perName / 100) * 100;

    for (const sel of selection) {
      const bars = ctx.series(sel.symbol);
      const last = bars[bars.length - 1];
      if (!last) continue;
      out.push({
        symbol: sel.symbol,
        name: sel.name,
        side: 'BUY',
        orderType: 'CONDITION',
        trigger: { kind: 'close', op: '<=', value: round(last.close * 1.005) },
        amount,
        validUntil: ctx.validUntil,
        stopLoss: round(last.close * 0.97),
        takeProfit: round(last.close * 1.08),
        reason: { signalRef: 'monthturn:entry', score: sel.score, rank: sel.rank },
      });
    }
    return out;
  },
});
