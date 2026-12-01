import { readFileSync } from 'node:fs';
import {
  addDays,
  markToMarket,
  mondayOfWeek,
  simulateFills,
  type Fill,
  type Order,
} from '@holdwell/core';
import { bool, required } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import { assertNotSynthetic, listOrders, loadLedgerState, loadSnapshot, saveLedgerState, writeJson, writeWeekLedger } from '../io/store.js';
import { outPath } from '../io/paths.js';
import { resolveStrategy } from '../lib/resolve.js';

/** 结算一周：把策略单按下一交易日的成交价变成真实持仓与净值 */
export async function cmdSettle(flags: Record<string, string | boolean>) {
  const week = required(flags, 'week');
  const { snapshot } = loadSnapshot(undefined);
  assertNotSynthetic(snapshot.meta, bool(flags, 'allow-synthetic'));
  const files = listOrders(week);
  if (files.length === 0) throw new CliError(`周 ${week} 没有策略单，先执行 order build`);

  const orders = files.map((f) => JSON.parse(readFileSync(outPath('orders', week, f), 'utf8')) as Order);
  const weekEnd = addDays(mondayOfWeek(week), 6);
  const allFills: Fill[] = [];
  const skippedAll: string[] = [];
  const perStrategy: Record<string, unknown> = {};

  // 各策略独立账本：先按资本比例拆分现金
  for (const order of orders) {
    const resolved = await resolveStrategy(order.strategy.id);
    const state = loadLedgerState(resolved.risk.capital);
    const { fills, state: next, skipped } = simulateFills(order.instructions, state, {
      tradingDays: snapshot.tradingDays,
      barsByCode: snapshot.barsByCode,
      risk: resolved.risk,
      orderId: order.orderId,
      validFrom: order.validFrom,
    });
    const equity = markToMarket(next, snapshot.barsByCode, weekEnd);
    saveLedgerState({ ...next, equity, lastWeek: week });
    allFills.push(...fills);
    skippedAll.push(...skipped);
    perStrategy[order.strategy.id] = { fills: fills.length, skipped, equity: Math.round(equity * 100) / 100 };
  }

  writeWeekLedger(week, {
    week,
    settledAt: new Date().toISOString(),
    weekEnd,
    fills: allFills,
    skipped: skippedAll,
    perStrategy,
  });
  writeJson(outPath('fills', `${week}.json`), allFills);

  return {
    asOf: snapshot.asOf,
    data: { week, weekEnd, fills: allFills.length, skipped: skippedAll, perStrategy },
    warnings: skippedAll,
    summary: `${week} 结算完成：${allFills.length} 笔成交，${skippedAll.length} 笔未成交`,
  };
}
