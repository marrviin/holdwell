import { defineStrategy, momentum, round, topByScore } from '@holdwell/core';
import type { DraftInstruction, Selection } from '@holdwell/core';

/**
 * s04 · 配对相对强弱
 * 假设：同一"族"里两只可替代的 ETF，短中期相对强弱一旦拉开（|spread| ≥ minSpread），
 *       强者会继续强一段；只要持有族内更强的那只即可，不必判断大盘方向。
 * 与 s01/s02/s03 的区别：这里不做全池横截面排序，而是先在 5 个预先配对的"族"里比较，
 * 比较的是"同族内谁更强"（价差/相对强弱），信号与绝对涨跌无关，天然去除市场 beta。
 * 退出：族内强弱翻转（持仓不再是本族强者），或差价收敛到 minSpread 以下。
 */
const PAIRS: { a: string; b: string; note: string }[] = [
  { a: '510300', b: '510500', note: '大盘 vs 中盘' },
  { a: '159915', b: '159949', note: '创业板 vs 创业板50' },
  { a: '512880', b: '512800', note: '证券 vs 银行' },
  { a: '512690', b: '159928', note: '酒 vs 消费' },
  { a: '515790', b: '515030', note: '光伏 vs 新能源车' },
];

export default defineStrategy({
  meta: {
    id: 's04',
    name: '配对相对强弱',
    version: '0.1.0',
    description: '5 个同类族内比较相对强弱，差价拉开才持有强者，强弱翻转则换手',
    cadence: 'sunday-2100',
    skillDir: 'packages/strategies/s04-pair-rotation',
  },

  select(ctx): Selection[] {
    const look = Number(ctx.params.spreadWindow ?? 20);
    const minSpread = Number(ctx.params.minSpread ?? 0.03);
    const topN = Number(ctx.params.topN ?? 2);
    const nameOf = (code: string) => ctx.universe.find((u) => u.code === code)?.name ?? code;

    const rows: { symbol: string; name: string; score: number; pairNote: string; detail: string }[] = [];

    for (const pair of PAIRS) {
      const momA = momentum(ctx.series(pair.a).map((b) => b.close), look);
      const momB = momentum(ctx.series(pair.b).map((b) => b.close), look);
      if (momA === null || momB === null) {
        ctx.log(`s04 ${pair.note}: ${pair.a}/${pair.b} 历史不足 ${look + 1} 日，跳过`);
        continue;
      }
      const spread = momA - momB;
      if (Math.abs(spread) < minSpread) continue;
      const winner = spread > 0 ? pair.a : pair.b;
      const detail =
        `${nameOf(pair.a)} ${(momA * 100).toFixed(2)}% vs ${nameOf(pair.b)} ${(momB * 100).toFixed(2)}%，` +
        `差 ${(spread * 100).toFixed(2)}pp`;
      rows.push({ symbol: winner, name: nameOf(winner), score: Math.abs(spread), pairNote: pair.note, detail });
    }

    const picked = topByScore(
      rows.map((r) => ({ ...r, reasons: [r.pairNote, r.detail] })),
      topN,
    );
    ctx.log(`s04 ${PAIRS.length} 对 → 差价达标 ${rows.length} → 取 ${picked.length}`);

    return picked.map((r, i) => ({
      symbol: r.symbol,
      name: r.name,
      score: r.score,
      rank: i + 1,
      reasons: r.reasons,
    }));
  },

  build(ctx, selection: Selection[]): DraftInstruction[] {
    const out: DraftInstruction[] = [];
    const keep = new Set(selection.map((s) => s.symbol));

    // 先卖：族内强弱翻转，或差价收敛——持仓不在本期名单即卖出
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
        reason: { signalRef: 'pair:flip', score: -1, rank: 1 },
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
        stopLoss: round(last.close * 0.95),
        takeProfit: round(last.close * 1.12),
        reason: {
          signalRef: `pair:spread${String(ctx.params.spreadWindow ?? 20)}d`,
          score: sel.score,
          rank: sel.rank,
        },
      });
    }
    return out;
  },
});
