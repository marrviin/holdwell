import { defineStrategy, round, sma, topByScore } from '@holdwell/core';
import type { DraftInstruction, Selection } from '@holdwell/core';

/**
 * s03 · 量价突破
 * 假设：创 20 日新高且当日成交额显著放大（≥ 20 日均额 × volumeMult）的 ETF，
 *       突破后一周仍在延续；量能不达标的新高视为假突破，不参与。
 * 与 s01 的区别：s01 比的是"过去涨了多少"（区间收益率），s03 比的是"刚发生的突破 + 量能确认"，
 * 需要同时满足价格条件与成交额条件，属于事件型信号。
 * 退出：跌出名单（即跌破 20 日均线或量能萎缩）就卖，不做独立止损式退出。
 */
export default defineStrategy({
  meta: {
    id: 's03',
    name: '量价突破',
    version: '0.1.0',
    description: '20 日新高 + 成交额放大 1.5 倍才入选，按突破强度排序取前 topN',
    cadence: 'sunday-2100',
    skillDir: 'packages/strategies/s03-volume-breakout',
  },

  select(ctx): Selection[] {
    const win = Number(ctx.params.highWindow ?? 20);
    const tol = Number(ctx.params.breakoutTolerance ?? 0.995);
    const volMult = Number(ctx.params.volumeMult ?? 1.5);
    const topN = Number(ctx.params.topN ?? 2);
    const minScore = Number(ctx.params.minScore ?? 0);

    const rows = ctx.universe.map((item) => {
      const bars = ctx.series(item.code);
      const closes = bars.map((b) => b.close);
      const reasons: string[] = [];
      let keep = true;
      let score: number | null = null;

      if (closes.length < win + 2) {
        keep = false;
        reasons.push(`历史不足 ${win + 2} 根`);
      } else {
        const last = closes[closes.length - 1]!;
        const prevHigh = Math.max(...closes.slice(-win - 1, -1)); // 不含当日的前 win 根最高收盘
        const ma = sma(closes, win);
        const nearHigh = last >= prevHigh * tol;

        // 量能基准用「不含当日」的前 win 根，否则当日放量会被自己稀释
        const prevBars = bars.slice(-win - 1, -1);
        const amounts = prevBars.map((b) => b.amount);
        const hasAmount = amounts.every((a) => typeof a === 'number');
        const lastAmount = bars[bars.length - 1]!.amount;
        const avgAmount = hasAmount ? (amounts as number[]).reduce((s, v) => s + v, 0) / prevBars.length : null;
        const amtRatio = avgAmount && avgAmount > 0 && typeof lastAmount === 'number' ? lastAmount / avgAmount : null;

        if (!nearHigh) {
          keep = false;
          reasons.push(`未破前高：收盘 ${round(last, 3)} < 前 ${win} 日高 ${round(prevHigh, 3)} × ${tol}`);
        } else {
          reasons.push(`收盘 ${round(last, 3)} 破前 ${win} 日高 ${round(prevHigh, 3)}`);
        }
        if (ma === null || last <= ma) {
          keep = false;
          reasons.push(`收盘 ${round(last, 3)} 未站上 ${win} 日均线 ${round(ma ?? 0, 3)}`);
        }
        if (amtRatio === null) {
          keep = false;
          reasons.push('无成交额数据，无法确认量能');
        } else if (amtRatio < volMult) {
          keep = false;
          reasons.push(`量能 ${amtRatio.toFixed(2)}x < ${volMult}x（假突破风险）`);
        } else {
          reasons.push(`量能 ${amtRatio.toFixed(2)}x ≥ ${volMult}x`);
        }

        if (keep) {
          // 分数 = 突破幅度 + 0.2 × 量能超出部分，两者都是"刚刚发生的事实"
          score = last / prevHigh - 1 + 0.2 * (amtRatio! - 1);
          reasons.push(`突破强度 ${(score * 100).toFixed(2)}%`);
        }
      }

      return { item, score, keep, reasons };
    });

    const eligible = rows.filter((r) => r.keep);
    const picked = topByScore(eligible, topN).filter((r) => r.score > minScore);
    ctx.log(`s03 池 ${rows.length} → 量价突破 ${eligible.length} → 取 ${picked.length}`);

    return picked.map((r, i) => ({
      symbol: r.item.code,
      name: r.item.name,
      score: r.score,
      rank: i + 1,
      reasons: r.reasons,
    }));
  },

  build(ctx, selection: Selection[]): DraftInstruction[] {
    const out: DraftInstruction[] = [];
    const keep = new Set(selection.map((s) => s.symbol));

    // 先卖：跌出名单（跌破均线或量能萎缩）的持仓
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
        reason: { signalRef: 'breakout:exit', score: -1, rank: 1 },
      });
    }

    if (selection.length === 0) return out;

    const held = new Set(ctx.positions.map((p) => p.symbol));
    const fresh = selection.filter((s) => !held.has(s.symbol));
    if (fresh.length === 0) return out;

    const positionValue = ctx.equity - ctx.cash;
    const sellProceeds = out.reduce((s, i) => s + (i.qty ?? 0) * i.trigger.value, 0);
    const headroom = ctx.equity * ctx.risk.maxDeployedPct - (positionValue - sellProceeds);
    const perName = Math.min(
      ctx.equity * ctx.risk.perSymbolPct,
      headroom / fresh.length,
      (ctx.cash + sellProceeds) / fresh.length,
    );
    if (perName < 100) return out;
    const amount = Math.floor(perName / 100) * 100;

    // 突破买入：只在收盘不高于上一收盘 1.005 时接，避免在放量拉高当天追高
    for (const sel of fresh) {
      const bars = ctx.series(sel.symbol);
      const last = bars[bars.length - 1]!;
      out.push({
        symbol: sel.symbol,
        name: sel.name,
        side: 'BUY',
        orderType: 'CONDITION',
        trigger: { kind: 'close', op: '<=', value: round(last.close * 1.005) },
        amount,
        validUntil: ctx.validUntil,
        stopLoss: round(last.close * 0.94),
        takeProfit: round(last.close * 1.18),
        reason: { signalRef: `breakout:${String(ctx.params.highWindow ?? 20)}d`, score: sel.score, rank: sel.rank },
      });
    }
    return out;
  },
});
