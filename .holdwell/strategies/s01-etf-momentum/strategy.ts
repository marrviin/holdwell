import { defineStrategy, momentum, round, topByScore, volatility } from '@holdwell/core';
import type { DraftInstruction, Selection } from '@holdwell/core';

/**
 * s01 · ETF 动量轮动（路径 A：宽池 + 代码筛）
 * 池子只声明"可交易范围"（22 只 ETF），真正的选股在 select 里三道筛：
 *   ① 历史够（≥ lookback+1 根）、② 20 日均额 ≥ minAmount、③ 20 日均波动 ∈ [minVol, maxVol]
 * 过了三道筛才比动量，取前 topN。被筛掉的标的在 reasons 里留下原因，便于复盘。
 */
export default defineStrategy({
  meta: {
    id: 's01',
    name: 'ETF 动量轮动',
    version: '0.2.0',
    description: '宽池 22 只 ETF，先按流动性与波动率筛掉噪声，再按 N 日动量排序取前 topN',
    cadence: 'sunday-2100',
    skillDir: 'packages/strategies/s01-etf-momentum',
  },

  select(ctx): Selection[] {
    const lookback = Number(ctx.params.lookbackDays ?? 20);
    const topN = Number(ctx.params.topN ?? 1);
    const minScore = Number(ctx.params.minScore ?? 0);
    const minAmount = Number(ctx.params.minAmount ?? 5e7);
    const minVol = Number(ctx.params.minVol ?? 0.005);
    const maxVol = Number(ctx.params.maxVol ?? 0.05);

    const rows = ctx.universe.map((item) => {
      const bars = ctx.series(item.code);
      const closes = bars.map((b) => b.close);
      const reasons: string[] = [];
      let keep = true;
      let score: number | null = null;

      // ① 历史够不够
      if (closes.length <= lookback) {
        keep = false;
        reasons.push(`历史不足 ${lookback + 1} 日（现 ${closes.length}）`);
      } else {
        score = momentum(closes, lookback);
        if (score === null) {
          keep = false;
          reasons.push('动量不可算');
        }
      }

      // ② 流动性：20 日均成交额
      const win = bars.slice(-20);
      const hasAmount = win.length > 0 && win.every((b) => typeof b.amount === 'number');
      const avgAmount = hasAmount ? win.reduce((s, b) => s + (b.amount as number), 0) / win.length : null;
      if (avgAmount === null) {
        keep = false;
        reasons.push('近 20 日无成交额数据');
      } else if (avgAmount < minAmount) {
        keep = false;
        reasons.push(`20 日均额 ${(avgAmount / 1e8).toFixed(2)} 亿 < 门槛 ${(minAmount / 1e8).toFixed(2)} 亿`);
      } else {
        reasons.push(`20 日均额 ${(avgAmount / 1e8).toFixed(2)} 亿`);
      }

      // ③ 波动率区间：太死的没动量，太躁的不追
      const vol = volatility(closes, 20);
      if (vol === null) {
        keep = false;
        reasons.push('波动率不可算');
      } else if (vol < minVol) {
        keep = false;
        reasons.push(`20 日均波动 ${(vol * 100).toFixed(2)}% < ${(minVol * 100).toFixed(1)}%（太死）`);
      } else if (vol > maxVol) {
        keep = false;
        reasons.push(`20 日均波动 ${(vol * 100).toFixed(2)}% > ${(maxVol * 100).toFixed(1)}%（太躁）`);
      } else {
        reasons.push(`20 日均波动 ${(vol * 100).toFixed(2)}%`);
      }

      if (score !== null) reasons.push(`${lookback} 日动量 ${(score * 100).toFixed(2)}%`);
      return { item, score, keep, reasons };
    });

    const eligible = rows.filter((r) => r.keep);
    const above = eligible.filter((r) => r.score !== null && r.score > minScore);
    const picked = topByScore(above, topN);

    ctx.log(`s01 池 ${rows.length} → 过筛 ${eligible.length} → 过阈值 ${above.length} → 取 ${picked.length}`);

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

    // 先卖：掉出本期名单的持仓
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
        reason: { signalRef: 'rebalance:exit', score: -1, rank: 1 },
      });
    }

    if (selection.length === 0) return out;

    // 再买：预算同时受「单标的上限」和「总仓位上限」约束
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
      const last = bars[bars.length - 1]!;
      out.push({
        symbol: sel.symbol,
        name: sel.name,
        side: 'BUY',
        orderType: 'CONDITION',
        trigger: { kind: 'close', op: '<=', value: round(last.close * 1.005) },
        amount,
        validUntil: ctx.validUntil,
        stopLoss: round(last.close * 0.95),
        takeProfit: round(last.close * 1.15),
        reason: {
          signalRef: `momentum:${String(ctx.params.lookbackDays ?? 20)}d`,
          score: sel.score,
          rank: sel.rank,
        },
      });
    }
    return out;
  },
});
