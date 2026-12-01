import { defineStrategy, round, topByScore, volatility } from '@holdwell/core';
import type { DraftInstruction, Selection } from '@holdwell/core';

/**
 * s05 · 波动率压缩（信号来源：波动率本身，而不是价格动量）
 *
 * 假设：5 日已实现波动压缩到 20 日基准以下，说明分歧收敛、方向未定，
 * 突破后的赔率更高。压缩得越狠，赔率越高，因此按压缩比升序取前 topN。
 */
export default defineStrategy({
  meta: {
    id: 's05',
    name: '波动率压缩',
    version: '0.1.0',
    description: '5 日波动 / 20 日波动基准 的压缩比排序，取最压缩的前 1 只，收盘价上方 0.4% 触发',
    cadence: 'sunday-2100',
    skillDir: 'packages/strategies/s05-vol-squeeze',
  },

  select(ctx): Selection[] {
    const volWin = Number(ctx.params.volWindow ?? 5);
    const baseWin = Number(ctx.params.baseWindow ?? 20);
    const topN = Number(ctx.params.topN ?? 1);
    const maxRatio = Number(ctx.params.maxRatio ?? 0.8);
    const minAmount = Number(ctx.params.minAmount ?? 3e7);

    const rows = ctx.universe.map((item) => {
      const bars = ctx.series(item.code);
      const closes = bars.map((b) => b.close);
      const reasons: string[] = [];
      if (closes.length <= baseWin + volWin) {
        return { item, score: null, reasons: [`历史不足 ${baseWin + volWin + 1} 日（现 ${closes.length}）`] };
      }
      const short = volatility(closes, volWin);
      const base = volatility(closes, baseWin);
      if (short === null || base === null || base <= 0) {
        return { item, score: null, reasons: ['波动不可算'] };
      }
      const win = bars.slice(-20);
      const avgAmount = win.length ? win.reduce((s, b) => s + (b.amount ?? 0), 0) / win.length : 0;
      if (avgAmount < minAmount) {
        return {
          item,
          score: null,
          reasons: [`20 日均额 ${(avgAmount / 1e8).toFixed(2)} 亿 < 门槛 ${(minAmount / 1e8).toFixed(2)} 亿`],
        };
      }
      const ratio = short / base;
      reasons.push(`${volWin} 日波动 ${(short * 100).toFixed(2)}%`);
      reasons.push(`${baseWin} 日波动 ${(base * 100).toFixed(2)}%`);
      reasons.push(`压缩比 ${ratio.toFixed(2)}`);
      if (ratio > maxRatio) {
        return { item, score: null, reasons: [...reasons, `压缩比 > ${maxRatio}（还没压下来）`] };
      }
      return { item, score: -ratio, reasons };
    });

    const picked = topByScore(rows, topN);
    ctx.log(`s05 池 ${rows.length} → 达标 ${picked.length}（压缩比门槛 ${maxRatio}）`);
    return picked.map((r, i) => ({
      symbol: r.item.code,
      name: r.item.name,
      score: r.score as number,
      rank: i + 1,
      reasons: r.reasons,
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
        reason: { signalRef: 'squeeze:exit', score: -1, rank: 1 },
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
        trigger: { kind: 'close', op: '<=', value: round(last.close * 1.004) },
        amount,
        validUntil: ctx.validUntil,
        stopLoss: round(last.close * 0.96),
        takeProfit: round(last.close * 1.12),
        reason: {
          signalRef: `volsqueeze:${String(ctx.params.volWindow ?? 5)}d/${String(ctx.params.baseWindow ?? 20)}d`,
          score: sel.score,
          rank: sel.rank,
        },
      });
    }
    return out;
  },
});
