/**
 * 把「策略 + 快照 + 账本」组合成一张可校验的策略单。
 * build 和 replay 共用这一个函数——实盘与回放同一条代码路径。
 */
import {
  addBusinessDays,
  deployedPct,
  markToMarket,
  mondayOfWeek,
  nextTradingDay,
  nextBusinessDay,
  nthTradingDay,
  sha256,
  validateOrderConstraints,
  validateOrderStructure,
  type Bar,
  type Check,
  type Instruction,
  type LedgerState,
  type Order,
} from '@holdwell/core';
import type { ResolvedStrategy } from './resolve.js';
import { seriesUntil } from '../io/store.js';
import { CliError } from '../io/envelope.js';

export interface ComposeInput {
  resolved: ResolvedStrategy;
  params: Record<string, number | string | boolean>;
  asOf: string;
  week: string;
  snapshot: { asOf: string; digest: string };
  barsByCode: Map<string, Bar[]>;
  tradingDays: string[];
  ledger: LedgerState;
  validUntilTradingDays: number;
  /** 休市日（交易日历未覆盖时的估算依据）；有基准序列覆盖时不会用到 */
  holidays?: string[];
  log?: (msg: string) => void;
}

export interface ComposeResult {
  order: Order;
  errors: string[];
  checks: Check[];
  warnings: string[];
  selection: { symbol: string; name: string; score: number; rank: number }[];
}

export function composeOrder(input: ComposeInput): ComposeResult {
  const { resolved, params, asOf, week, snapshot, barsByCode, tradingDays, ledger } = input;
  const log = input.log ?? (() => {});

  const equity = markToMarket(ledger, barsByCode, asOf);
  const monthMonday = mondayOfWeek(week);
  const anchor = monthMonday > asOf ? monthMonday : asOf;
  const warnings: string[] = [];
  const calNext = nextTradingDay(tradingDays, anchor);
  const holidays = input.holidays ?? [];
  const validFrom = calNext ?? nextBusinessDay(anchor, holidays);
  if (!calNext) {
    warnings.push(
      `交易日历只覆盖到 ${tradingDays.at(-1) ?? '未知'}，执行日 ${validFrom} 按工作日估算（已跳过 config/calendar.yaml 中的 ${holidays.length} 个休市日）`,
    );
  }
  const validUntil =
    nthTradingDay(tradingDays, validFrom, input.validUntilTradingDays) ??
    addBusinessDays(validFrom, input.validUntilTradingDays, holidays);

  const ctx = {
    asOf,
    week,
    validFrom,
    validUntil,
    series: seriesUntil(barsByCode, asOf),
    universe: resolved.universe.items,
    risk: resolved.risk,
    params,
    cash: ledger.cash,
    positions: ledger.positions,
    equity,
    log,
  };

  const selection = resolved.strategy.select(ctx);
  const drafts = resolved.strategy.build(ctx, selection);

  const instructions: Instruction[] = drafts.map((d, i) => ({
    seq: i + 1,
    symbol: d.symbol,
    name: d.name,
    side: d.side,
    orderType: d.orderType,
    trigger: d.trigger,
    limitPrice: d.limitPrice,
    qty: d.qty,
    // amount 只给买方推算；卖方必须用 qty，避免 qty/amount 同时出现
    amount:
      d.side === 'BUY'
        ? d.amount ?? (d.qty !== undefined ? d.qty * d.trigger.value : undefined)
        : undefined,
    lot: resolved.universe.items.find((x) => x.code === d.symbol)?.lotSize ?? resolved.risk.lotSize,
    validUntil: d.validUntil ?? validUntil,
    stopLoss: d.stopLoss,
    takeProfit: d.takeProfit,
    reason: d.reason,
  }));

  const buyAmount = instructions.filter((i) => i.side === 'BUY').reduce((s, i) => s + (i.amount ?? 0), 0);
  const sellEstimate = instructions
    .filter((i) => i.side === 'SELL')
    .reduce((s, i) => s + (i.qty ?? 0) * i.trigger.value, 0);

  const before = equity;
  const after = before - buyAmount + sellEstimate;
  // 计划仓位 = 既有持仓市值 + 本期买入 - 本期卖出
  const positionValue = before - ledger.cash;
  const plannedDeployed = positionValue + buyAmount - sellEstimate;

  const draftOrder: Omit<Order, 'hash'> = {
    schemaVersion: '1.0',
    orderId: `${resolved.yaml.id}-${week}-${asOf.replaceAll('-', '')}`,
    week,
    strategy: {
      id: resolved.yaml.id,
      version: resolved.yaml.version,
      paramsHash: sha256(params),
    },
    asOf,
    validFrom,
    validUntil,
    snapshot,
    capital: {
      before: round2(before),
      after: round2(after),
      // 计划仓位占比（含既有持仓），这才是仓位上限该校验的口径
      deployedPct: round4(before > 0 ? plannedDeployed / before : 0),
      cashPct: round4(before > 0 ? after / before : 0),
    },
    instructions,
    note:
      instructions.length === 0
        ? `本期无标的入选（阈值 paramsHash=${sha256(params).slice(7, 15)}），保持空仓`
        : undefined,
    checks: [],
  };
  // 空仓时投入占比应为 0
  if (instructions.length === 0) {
    draftOrder.capital.deployedPct = round4(before > 0 ? (before - ledger.cash) / before : 0);
    draftOrder.capital.cashPct = round4(before > 0 ? ledger.cash / before : 0);
  }

  // hash 最后算：先占位通过 schema 校验，再对最终对象（含 checks）取哈希
  const provisional: Order = { ...draftOrder, hash: 'sha256:pending' };
  const structural = validateOrderStructure(provisional);
  const errors = [...structural.errors];
  const constraintErrors = structural.ok ? validateOrderConstraints(provisional, resolved.risk) : [];
  errors.push(...constraintErrors);

  const checks: Check[] = [
    ...structural.checks,
    {
      name: 'schema',
      pass: structural.ok,
      detail: structural.ok ? '字段完备' : errors.slice(0, 3).join('; '),
    },
    {
      name: 'banned-words',
      pass: !errors.some((e) => e.includes('禁用词')),
      detail: '无“择机/关注/视情况”类模糊措辞',
    },
    {
      name: 'position-limits',
      pass: constraintErrors.length === 0,
      detail: constraintErrors.length === 0 ? '仓位/单标的/持仓数均在上限内' : constraintErrors.join('; '),
    },
  ];

  const body = { ...draftOrder, checks };
  const order: Order = { ...body, hash: sha256(body) };

  return {
    order,
    errors,
    checks,
    warnings,
    selection: selection.map(({ symbol, name, score, rank }) => ({ symbol, name, score, rank })),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
