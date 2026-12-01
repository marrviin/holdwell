import {
  emptyLedger,
  deployedPct,
  addDays,
  isoWeek,
  markToMarket,
  maxDrawdown,
  mondayOfWeek,
  shiftWeek,
  simulateFills,
  type CurvePoint,
  type Fill,
  type LedgerState,
  type Order,
} from '@holdwell/core';
import { listStrategyDirs, resolveStrategy, type ResolvedStrategy } from '../lib/resolve.js';
import { bool, num, str } from '../io/args.js';
import { CliError, newRunId } from '../io/envelope.js';
import { assertNotSynthetic, loadLedgerState, loadSnapshot, readYaml, writeJson } from '../io/store.js';
import { outPath } from '../io/paths.js';
import { paramsOf } from '../lib/resolve.js';
import { composeOrder } from '../lib/compose.js';

interface ReplayItem {
  dir: string;
  id: string;
  resolved: ResolvedStrategy;
  ledger: LedgerState;
  curve: CurvePoint[];
  orders: Order[];
  fills: Fill[];
  errors: string[];
}

export async function cmdReplay(flags: Record<string, string | boolean>) {
  const { snapshot, warning } = loadSnapshot(str(flags, 'snapshot'));
  assertNotSynthetic(snapshot.meta, bool(flags, 'allow-synthetic'));
  const weeks = num(flags, 'weeks', 12)!;
  const variant = str(flags, 'params', 'frozen') === 'experiment' ? 'experiment' : 'frozen';
  const cycle = readYaml<{ validUntilTradingDays: number }>('config/cycle.yaml');
  const calendar = readYaml<{ holidays?: string[] }>('config/calendar.yaml');

  const keys = str(flags, 'strategy') && str(flags, 'strategy') !== 'all'
    ? [str(flags, 'strategy')!]
    : listStrategyDirs().map((s) => s.dir);

  const items: ReplayItem[] = await Promise.all(
    keys.map(async (key) => {
      const r = await resolveStrategy(key, variant);
      // 回放永远从空账本开始，不受实盘 ledger 污染
      return {
        dir: r.dir,
        id: r.yaml.id,
        resolved: r,
        ledger: emptyLedger(r.risk.capital),
        curve: [],
        orders: [],
        fills: [],
        errors: [],
      };
    }),
  );

  const startWeek = str(flags, 'from') ?? 'auto';
  const endMonday = mondayOfWeek(isoWeek(snapshot.asOf));
  const startMonday = startWeek !== 'auto' ? mondayOfWeek(startWeek) : shiftWeek(endMonday, -(weeks - 1));

  const skippedWeeks: { week: string; reason: string }[] = [];
  let lastAsOf: string | null = null;

  for (let i = 0; i < weeks; i++) {
    const monday = shiftWeek(startMonday, i);
    const week = isoWeek(monday);
    const sunday = addDays(monday, 6);
    const asOf = [...snapshot.tradingDays].reverse().find((d) => d <= sunday && d <= snapshot.asOf);
    if (!asOf) {
      skippedWeeks.push({ week, reason: '该周无交易日数据' });
      continue;
    }
    if (lastAsOf !== null && asOf === lastAsOf) {
      skippedWeeks.push({ week, reason: `快照未覆盖到 ${sunday}（数据止于 ${asOf}）` });
      continue;
    }
    lastAsOf = asOf;

    for (const item of items) {
      const r = item.resolved;
      try {
        const composed = composeOrder({
          resolved: r,
          params: paramsOf(r, variant),
          asOf,
          week,
          snapshot: { asOf: snapshot.asOf, digest: snapshot.digest },
          barsByCode: snapshot.barsByCode,
          tradingDays: snapshot.tradingDays,
          ledger: item.ledger,
          validUntilTradingDays: cycle.validUntilTradingDays ?? 4,
          holidays: calendar.holidays ?? [],
          log: (m) => process.stderr.write(`  · [${r.dir}/${week}] ${m}\n`),
        });
        if (composed.errors.length > 0) {
          item.errors.push(`${week}: ${composed.errors.slice(0, 2).join('; ')}`);
          continue;
        }
        const { fills, state, skipped } = simulateFills(composed.order.instructions, item.ledger, {
          tradingDays: snapshot.tradingDays,
          barsByCode: snapshot.barsByCode,
          risk: r.risk,
          orderId: composed.order.orderId,
          validFrom: composed.order.validFrom,
        });
        const weekEnd = [...snapshot.tradingDays].reverse().find((d) => d <= sunday) ?? asOf;
        const equity = markToMarket(state, snapshot.barsByCode, weekEnd);
        item.ledger = { ...state, equity, lastWeek: week };
        item.orders.push(composed.order);
        item.fills.push(...fills);
        item.errors.push(...skipped.map((s) => `${week} ${s}`));
        item.curve.push({
          week,
          asOf,
          equity: Math.round(equity * 100) / 100,
          cash: Math.round(state.cash * 100) / 100,
          deployedPct: Math.round(deployedPct({ ...state, equity }, equity) * 10000) / 10000,
        });
      } catch (err) {
        item.errors.push(`${week}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  const runId = newRunId().replace(/^/, 'replay-');
  const dir = outPath('replay', runId);

  const summaries = items.map((item) => {
    const start = item.curve[0]?.equity ?? 0;
    const end = item.curve.at(-1)?.equity ?? 0;
    return {
      strategy: item.id,
      dir: item.dir,
      weeks: item.curve.length,
      startEquity: Math.round(start * 100) / 100,
      endEquity: Math.round(end * 100) / 100,
      totalReturn: start > 0 ? Math.round((end / start - 1) * 10000) / 10000 : 0,
      maxDrawdown: Math.round(maxDrawdown(item.curve.map((c) => c.equity)) * 10000) / 10000,
      avgDeployedPct:
        item.curve.length > 0
          ? Math.round((item.curve.reduce((s, c) => s + c.deployedPct, 0) / item.curve.length) * 10000) / 10000
          : 0,
      orders: item.orders.length,
      fills: item.fills.length,
      errors: item.errors.length,
    };
  });

  writeJson(`${dir}/summary.json`, {
    runId,
    generatedAt: new Date().toISOString(),
    fromWeek: startWeek === 'auto' ? isoWeek(shiftWeek(startMonday, 0)) : startWeek,
    weeks,
    snapshot: { asOf: snapshot.asOf, provider: snapshot.meta.provider, digest: snapshot.digest },
    paramsVariant: variant,
    summaries,
    skippedWeeks,
    note: '净值为按收盘价重估的组合市值；胜率/归因需 settle 后由 review 生成',
  });
  for (const item of items) {
    writeJson(`${dir}/${item.dir}-curve.json`, item.curve);
    writeJson(`${dir}/${item.dir}-orders.json`, item.orders);
    writeJson(`${dir}/${item.dir}-fills.json`, item.fills);
    if (item.errors.length) writeJson(`${dir}/${item.dir}-errors.json`, item.errors);
  }

  return {
    asOf: snapshot.asOf,
    data: { runId, dir: `.output/replay/${runId}`, summaries, skippedWeeks },
    warnings: [
      ...(warning ? [warning] : []),
      ...(snapshot.meta.provider === 'synthetic-fixture' ? ['快照为合成数据，回放结果无投资含义'] : []),
    ],
    summary: summaries
      .map(
        (s) =>
          `${s.strategy}: ${(s.totalReturn * 100).toFixed(2)}% / MDD ${(s.maxDrawdown * 100).toFixed(2)}% / 仓位 ${(s.avgDeployedPct * 100).toFixed(1)}% / 单 ${s.orders} · 成交 ${s.fills}`,
      )
      .join('  |  '),
  };
}
