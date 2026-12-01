import { defineStrategy, round, topByScore } from '@holdwell/core';
import type { DraftInstruction, Selection } from '@holdwell/core';

const ma = (closes: number[], n: number): number | null =>
  closes.length < n ? null : closes.slice(-n).reduce((s, c) => s + c, 0) / n;

/**
 * s08 · 缩量回踩（信号来源：成交额萎缩 + 价格贴均线，不是动量也不是量价突破）
 *
 * 假设：中期均线上行、价格回踩到 MA20 附近、且近 5 日成交额萎缩到 20 日均额的 80% 以下，
 * 说明抛压释放完毕；缩量越彻底，后续续涨概率越高。与 s03 的“放量突破”方向相反。
 */
export default defineStrategy({
  meta: {
    id: 's08',
    name: '缩量回踩',
    version: '0.1.0',
    description: 'MA20 上行 + 收盘贴 MA20（±2%）+ 5 日额/20 日均额 < 0.8，按缩量比升序取前 topN',
    cadence: 'sunday-2100',
    skillDir: 'packages/strategies/s08-volume-dryup',
  },

  select(ctx): Selection[] {
    const fast = Number(ctx.params.fastWindow ?? 20);
    const dryRatio = Number(ctx.params.dryRatio ?? 0.8);
    const band = Number(ctx.params.pullbackBand ?? 0.02);
    const topN = Number(ctx.params.topN ?? 1);

    const rows = ctx.universe.map((item) => {
      const bars = ctx.series(item.code);
      const closes = bars.map((b) => b.close);
      const reasons: string[] = [];
      if (bars.length < fast + 5) {
        return { item, score: null, reasons: [`历史不足 ${fast + 5} 日（现 ${bars.length}）`] };
      }
      const now = ma(closes, fast);
      const prev = ma(closes.slice(0, -5), fast);
      if (now === null || prev === null) {
        return { item, score: null, reasons: ['MA 不可算'] };
      }
      const last = closes[closes.length - 1];
      const dist = (last - now) / now;
      const amt20 = bars.slice(-20).reduce((s, b) => s + (b.amount ?? 0), 0) / 20;
      const amt5 = bars.slice(-5).reduce((s, b) => s + (b.amount ?? 0), 0) / 5;
      reasons.push(`MA${fast} ${now.toFixed(3)} / 收盘 ${last.toFixed(3)}`);
      reasons.push(`贴线偏差 ${(dist * 100).toFixed(2)}%`);
      reasons.push(`5 日额/20 日额 ${(amt5 / amt20).toFixed(2)}`);
      if (now <= prev) {
        return { item, score: null, reasons: [...reasons, `MA${fast} 未上行（${((now / prev - 1) * 100).toFixed(2)}%）`] };
      }
      if (Math.abs(dist) > band) {
        return { item, score: null, reasons: [...reasons, `偏离超过 ±${(band * 100).toFixed(1)}%（未回踩）`] };
      }
      if (amt20 <= 0 || amt5 / amt20 > dryRatio) {
        return { item, score: null, reasons: [...reasons, `缩量不足（阈值 ${dryRatio}）`] };
      }
      return { item, score: -(amt5 / amt20), reasons };
    });

    const picked = topByScore(rows, topN);
    ctx.log(`s08 池 ${rows.length} → 回踩缩量成立 ${picked.length}`);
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
        reason: { signalRef: 'dryup:exit', score: -1, rank: 1 },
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
        stopLoss: round(last.close * 0.955),
        takeProfit: round(last.close * 1.14),
        reason: {
          signalRef: `dryup:${String(ctx.params.dryRatio ?? 0.8)}`,
          score: sel.score,
          rank: sel.rank,
        },
      });
    }
    return out;
  },
});
