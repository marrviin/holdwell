import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isoWeek, mondayOfWeek, type Bar } from '@holdwell/core';
import { str } from '../io/args.js';
import { CliError, runCommand } from '../io/envelope.js';
import { resetLayoutCache } from '../io/layout.js';
import { layout, strategiesLabel, strategiesRoot } from '../io/paths.js';
import { listSnapshots, writeSnapshot } from '../io/store.js';
import bundled from '../demo/snapshot.json' with { type: 'json' };
import { cmdInit } from './init.js';
import { cmdOrder } from './order.js';
import { cmdReplay } from './replay.js';
import { cmdReport } from './report.js';

const DEMO_ID = 'demo-momentum';

const STRATEGY_TS = `import { defineStrategy } from '@holdwell/core';
import type { Selection, DraftInstruction } from '@holdwell/core';

// 演示策略：20 日动量，池内最强的一只，动量转负就空仓
export default defineStrategy({
  meta: {
    id: 'd01',
    name: '演示 · 20 日动量',
    version: '0.1.0',
    description: '真实行情片段演示：池内 20 日动量最高者持有，动量转负空仓',
    cadence: 'sunday-2100',
  },
  select(ctx): Selection[] {
    const lookback = Number(ctx.params.lookbackDays ?? 20);
    const rows = ctx.universe.flatMap((item) => {
      const closes = ctx.series(item.code).map((b) => b.close);
      if (closes.length <= lookback) return [];
      const score = closes[closes.length - 1] / closes[closes.length - 1 - lookback] - 1;
      return [{ symbol: item.code, name: item.name, score, reasons: [\`20 日动量 \${(score * 100).toFixed(2)}%\`] }];
    });
    rows.sort((a, b) => b.score - a.score);
    const topN = Number(ctx.params.topN ?? 1);
    return rows.slice(0, topN).map((r, i) => ({ ...r, rank: i + 1 }));
  },
  build(ctx, selection): DraftInstruction[] {
    const out: DraftInstruction[] = [];
    const keep = new Set(selection.map((s) => s.symbol));

    for (const p of ctx.positions) {
      if (keep.has(p.symbol)) continue;
      const last = ctx.series(p.symbol).at(-1);
      if (!last) continue;
      out.push({
        symbol: p.symbol,
        name: p.name,
        side: 'SELL',
        orderType: 'CONDITION',
        trigger: { kind: 'close', op: '>=', value: Math.round(last.close * 0.995 * 1000) / 1000 },
        qty: p.qty,
        validUntil: ctx.validUntil,
        reason: { signalRef: 'exit:rotate', score: -1, rank: 1 },
      });
    }

    const invested = ctx.positions.reduce((s, p) => {
      const last = ctx.series(p.symbol).at(-1);
      return s + (last ? last.close * p.qty : 0);
    }, 0);
    const room = Math.max(0, ctx.equity * ctx.risk.maxDeployedPct - invested);
    for (const s of selection) {
      const last = ctx.series(s.symbol).at(-1);
      if (!last) continue;
      const budget = Math.min(
        ctx.equity * ctx.risk.perSymbolPct,
        room / selection.length,
        ctx.cash / selection.length,
      );
      const amount = Math.floor(budget);
      if (amount < 100) continue;
      out.push({
        symbol: s.symbol,
        name: s.name,
        side: 'BUY',
        orderType: 'CONDITION',
        trigger: { kind: 'close', op: '<=', value: Math.round(last.close * 1.01 * 1000) / 1000 },
        amount,
        validUntil: ctx.validUntil,
        stopLoss: Math.round(last.close * 0.92 * 1000) / 1000,
        takeProfit: Math.round(last.close * 1.15 * 1000) / 1000,
        reason: { signalRef: 'momentum:20d', score: s.score, rank: s.rank },
      });
    }
    return out;
  },
});
`;

function writeDemoStrategy(): string {
  const dir = join(strategiesRoot(), DEMO_ID);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'strategy.yaml'),
      [
        'id: d01',
        'name: 演示 · 20 日动量',
        'version: 0.1.0',
        'cadence: sunday-2100',
        '',
        'risk:',
        '  maxPositions: 1',
        '  perSymbolPct: 0.30',
        '  maxDeployedPct: 0.95',
        '',
        'params:',
        '  frozen:',
        '    lookbackDays: 20',
        '    topN: 1',
        '  experiment:',
        '    lookbackDays: 10',
        '    topN: 1',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'universe.yaml'),
      [
        'name: 演示标的池',
        'lotSize: 100',
        'items:',
        '  - { code: 510300, name: 沪深300ETF }',
        '  - { code: 510500, name: 中证500ETF }',
        'benchmark: 000001',
        '',
      ].join('\n'),
    );
    writeFileSync(join(dir, 'strategy.ts'), STRATEGY_TS);
    writeFileSync(
      join(dir, 'SKILL.md'),
      [
        '# d01 · 演示 · 20 日动量',
        '',
        '合成数据专用的演示策略：池内 20 日动量最高者持有，动量转负空仓。',
        '真实的 ETF 动量轮动请按 holdwell 技能重建，不要直接改这条当实盘。',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(dir, 'changelog.yaml'),
      `- date: ${new Date().toISOString().slice(0, 10)}\n  version: 0.1.0\n  change: demo 创建\n`,
    );
  }
  return dir;
}

/** 内置的真实行情片段：2026-09-01..2026-11-30 的 510300 / 510500 / 上证指数收盘序列 */
const BUNDLE_AS_OF = (bundled as { asOf: string }).asOf;
const BUNDLE_BARS = (bundled as { bars: Bar[] }).bars;

function seedBundledSnapshot(): string {
  if (listSnapshots().includes(BUNDLE_AS_OF)) return BUNDLE_AS_OF;
  const now = new Date().toISOString();
  writeSnapshot(
    BUNDLE_AS_OF,
    {
      fetchedAt: now,
      provider: 'bundled-sample',
      benchmark: '000001',
      queries: [
        {
          query: '内置演示快照：510300/510500/000001 2026-09-01..2026-11-30 收盘序列',
          provider: 'bundled-sample',
          fetchedAt: now,
        },
      ],
    },
    BUNDLE_BARS,
  );
  return BUNDLE_AS_OF;
}

/**
 * 一键演示：init → 演示策略 → 内置真实行情片段 → 出单 → 9 周回放 → 导出画布数据。
 * 行情是真实收盘价的离线片段（2026-09-01..11-30），但仍只是历史片段演示，不构成投资建议。
 */
/** 每一步都检查信封 ok，失败立刻带步骤名抛出去，不让 demo 假装成功 */
async function step(label: string, fn: () => Promise<unknown>) {
  process.stderr.write(`  · ${label}\n`);
  const env = (await runCommand(label, fn as never)) as { ok: boolean; errors: string[] };
  if (!env.ok) throw new CliError(`${label} 失败：${env.errors[0] ?? '未知错误'}`, 1);
}

export async function cmdDemo(flags: Record<string, string | boolean>) {
  const weeks = Number(str(flags, 'weeks', '9') ?? 9);
  const asOf = BUNDLE_AS_OF;

  const ws = layout();
  if (!existsSync(join(ws.baseDir, 'holdwell.yaml')) && !existsSync(join(ws.baseDir, 'fin.yaml'))) {
    await step('init', () => cmdInit(null, {}) as never);
    resetLayoutCache();
  }

  writeDemoStrategy();
  await step('内置行情快照', () => Promise.resolve(seedBundledSnapshot()));
  await step('order build', () => cmdOrder('build', { strategy: DEMO_ID, 'as-of': asOf }) as never);

  const endWeek = isoWeek(asOf);
  await step('replay', () =>
    cmdReplay({
      'from': weekOffset(endWeek, -(weeks - 1)),
      weeks: String(weeks),
      snapshot: asOf,
    }) as never,
  );
  await step('report export', () =>
    cmdReport({ 'to-date': asOf, 'from-date': mondayOfWeek(weekOffset(endWeek, -(weeks - 1))) }) as never,
  );

  return {
    data: { dir: strategiesLabel(DEMO_ID), asOf, weeks, dashboard: 'holdwell dashboard' },
    summary: [
      `演示完成（内置真实行情片段，历史区间，不构成投资建议）：${strategiesLabel(DEMO_ID)} · ${weeks} 周 · as-of ${asOf}`,
      '看画布：holdwell dashboard（浏览器 http://127.0.0.1:8090），右上角可导出 3:4 视频',
      '要做真实策略：跟 holdwell 技能说「帮我创建 ETF 动量轮动策略，回测两个月」，它会用真实行情重做一遍',
    ].join('\n  '),
  };
}

/** 把 ISO 周按偏移量挪动（跨年也按 52/53 周正确推进） */
function weekOffset(week: string, offset: number): string {
  const monday = new Date(`${mondayOfWeek(week)}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() + offset * 7);
  return isoWeek(monday.toISOString().slice(0, 10));
}
