import { defineStrategy, round, sma, topByScore } from '@holdwell/core';
import type { DraftInstruction, Selection } from '@holdwell/core';

/**
 * s02 · 均线超跌反转
 * 假设：ETF 相对自身 N 日均线偏离达到阈值后，短期存在回归；买最深的偏离，回到均线附近卖出。
 * 与 s01 的区别：s01 买“涨得最猛”，s02 买“跌得最狠”，信号方向相反，不是同一族的参数变体。
 * 纪律：只在偏离 ≤ minDeviation 时才买；回到均线附近（dev ≥ exitDeviation）即卖；带硬止损。
 */
export default defineStrategy({
  meta: {
    id: 's02',
    name: '均线超跌反转',
    version: '0.1.0',
    description: '收盘价相对 N 日均线偏离达阈值的标的按偏离深度排序买入，回归均线附近卖出',
    cadence: 'sunday-2100',
    skillDir: 'packages/strategies/s02-mean-reversion',
  },

  select(ctx): Selection[] {
    const win = Number(ctx.params.smaWindow ?? 20);
    const minDev = Number(ctx.params.minDeviation ?? -0.02);
    const topN = Number(ctx.params.topN ?? 1);

    const rows = ctx.universe.map((item) => {
      const closes = ctx.series(item.code).map((b) => b.close);
      const ma = sma(closes, win);
      const last = closes.at(-1) ?? 0;
      const dev = ma && last > 0 ? last / ma - 1 : null;
      return {
        item,
        dev,
        // 偏离越深（dev 越负）分数越高
        score: dev === null ? null : -dev,
        reasons: [
          dev === null
            ? `历史不足 ${win} 个交易日`
            : `${win} 日均线 ${round(ma!, 3)}、收盘 ${round(last, 3)}、偏离 ${(dev * 100).toFixed(2)}%`,
        ],
      };
    });

    const discounted = rows.filter((r) => r.dev !== null && r.dev <= minDev);
    const picked = topByScore(discounted, topN);
    ctx.log(
      `s02 偏离 ≤ ${(minDev * 100).toFixed(1)}% 的标的 ${discounted.length}/${rows.length}，买入 ${picked.length} 只`,
    );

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
    const win = Number(ctx.params.smaWindow ?? 20);
    const exitDev = Number(ctx.params.exitDeviation ?? -0.002);
    const keep = new Set(selection.map((s) => s.symbol));

    // ① 先卖：已回到均线附近（回归完成），或已不在标的池里的持仓
    for (const p of ctx.positions) {
      const closes = ctx.series(p.symbol).map((b) => b.close);
      const ma = sma(closes, win);
      const last = closes.at(-1) ?? 0;
      if (!last) continue;
      const dev = ma ? last / ma - 1 : 0;
      const inUniverse = ctx.universe.some((u) => u.code === p.symbol);
      if (keep.has(p.symbol) && inUniverse) continue;
      const reverted = dev >= exitDev;
      if (!reverted && inUniverse) continue;
      out.push({
        symbol: p.symbol,
        name: p.name,
        side: 'SELL',
        orderType: 'CONDITION',
        trigger: { kind: 'close', op: '>=', value: round(last * 0.995) },
        qty: p.qty,
        validUntil: ctx.validUntil,
        reason: {
          signalRef: reverted ? 'reversion:exit' : 'reversion:delisted',
          score: round(-dev, 4),
          rank: 1,
        },
      });
    }

    if (selection.length === 0) return out;

    // ② 预算：三上限取最小（单标的 / 总仓位 / 现金+卖出回款）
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

    // ③ 买：收盘价不高于上一收盘 1.005 才买；止盈设在均线（回归目标），不够远则退化为 +8%
    for (const sel of fresh) {
      const closes = ctx.series(sel.symbol).map((b) => b.close);
      const last = closes.at(-1)!;
      const ma = sma(closes, win) ?? last;
      const trig = round(last * 1.005);
      const takeProfit = round(ma) > trig ? round(ma) : round(last * 1.08);
      out.push({
        symbol: sel.symbol,
        name: sel.name,
        side: 'BUY',
        orderType: 'CONDITION',
        trigger: { kind: 'close', op: '<=', value: trig },
        amount,
        validUntil: ctx.validUntil,
        stopLoss: round(last * 0.93),
        takeProfit,
        reason: { signalRef: `reversion:sma${win}`, score: sel.score, rank: sel.rank },
      });
    }
    return out;
  },
});
