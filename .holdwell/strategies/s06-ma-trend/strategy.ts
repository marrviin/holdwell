import { defineStrategy, round, topByScore } from '@holdwell/core';
import type { DraftInstruction, Selection } from '@holdwell/core';

const ma = (closes: number[], n: number): number | null =>
  closes.length < n ? null : closes.slice(-n).reduce((s, c) => s + c, 0) / n;

/**
 * s06 · 双均线趋势（信号来源：均线结构，不是单周期涨幅）
 *
 * 假设：MA10 持续位于 MA30 上方、且收盘站在 MA10 之上，
 * 说明中期趋势成立；两者乖离越大，趋势强度越高，取前 topN。
 */
export default defineStrategy({
  meta: {
    id: 's06',
    name: '双均线趋势',
    version: '0.1.0',
    description: 'MA10 > MA30 且收盘 > MA10 的标的，按 (MA10-MA30)/MA30 乖离排序取前 2',
    cadence: 'sunday-2100',
    skillDir: 'packages/strategies/s06-ma-trend',
  },

  select(ctx): Selection[] {
    const fast = Number(ctx.params.fastWindow ?? 10);
    const slow = Number(ctx.params.slowWindow ?? 30);
    const topN = Number(ctx.params.topN ?? 2);
    const minSpread = Number(ctx.params.minSpread ?? 0.002);

    const rows = ctx.universe.map((item) => {
      const bars = ctx.series(item.code);
      const closes = bars.map((b) => b.close);
      const reasons: string[] = [];
      const f = ma(closes, fast);
      const s = ma(closes, slow);
      if (f === null || s === null) {
        return { item, score: null, reasons: [`历史不足 ${slow} 日（现 ${closes.length}）`] };
      }
      const last = closes[closes.length - 1];
      const spread = (f - s) / s;
      reasons.push(`MA${fast} ${f.toFixed(3)} / MA${slow} ${s.toFixed(3)}`);
      reasons.push(`乖离 ${(spread * 100).toFixed(2)}%`);
      reasons.push(`收盘 ${last.toFixed(3)}`);
      if (f <= s) return { item, score: null, reasons: [...reasons, `MA${fast} 未站上 MA${slow}（趋势未成立）`] };
      if (last < f) return { item, score: null, reasons: [...reasons, `收盘跌破 MA${fast}`] };
      if (spread < minSpread) return { item, score: null, reasons: [...reasons, `乖离 < ${(minSpread * 100).toFixed(1)}%（趋势太弱）`] };
      return { item, score: spread, reasons };
    });

    const picked = topByScore(rows, topN);
    ctx.log(`s06 池 ${rows.length} → 趋势成立 ${picked.length}`);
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
        reason: { signalRef: 'trend:exit', score: -1, rank: 1 },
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
        trigger: { kind: 'close', op: '<=', value: round(last.close * 1.006) },
        amount,
        validUntil: ctx.validUntil,
        stopLoss: round(last.close * 0.95),
        takeProfit: round(last.close * 1.16),
        reason: {
          signalRef: `ma:${String(ctx.params.fastWindow ?? 10)}/${String(ctx.params.slowWindow ?? 30)}`,
          score: sel.score,
          rank: sel.rank,
        },
      });
    }
    return out;
  },
});
