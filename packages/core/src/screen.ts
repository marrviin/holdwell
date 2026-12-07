/**
 * 选股筛选（screen）：把一份候选池 + 一组可落盘的规则，算成"今天谁进、谁没进、卡在哪"。
 *
 * 三条纪律：
 * 1. **只看 as-of 及之前**：所有指标都从截断后的 bars 算，杜绝前视。
 * 2. **规则必须可序列化**：filter 是 {field, op, value}，能写进 screen.yaml 并算 digest，
 *    回放时用同一份规则重算，防止"调参让回测好看"。
 * 3. **纯函数**：不读文件、不联网，CLI 负责 IO，测试直接喂 bars。
 */
import type { Bar } from './types.js';
import { momentum, sma, volatility } from './rules.js';

export const SCREEN_FIELDS = [
  'close',
  'chg1',
  'chg5',
  'chg20',
  'mom20',
  'vol20',
  'avgAmount20',
  'avgVolume20',
  'distMA20',
  'distMA60',
  'rsi14',
  'maxDD60',
] as const;

export type ScreenField = (typeof SCREEN_FIELDS)[number];
export type ScreenOp = '>=' | '>' | '<=' | '<' | '==' | '!=';

export interface ScreenFilter {
  field: ScreenField;
  op: ScreenOp;
  /** between 时是 [min, max]，其余是标量 */
  value: number | [number, number];
  /** 人读的短说明，缺省由 field 自动生成 */
  label?: string;
}

export interface ScreenConfig {
  name: string;
  /** 候选池文件（csv：code,name），相对工作区根 */
  candidates: string;
  filters: ScreenFilter[];
  /** 排序字段，默认 mom20 */
  rank?: ScreenField;
  /** 取前多少只，默认 20 */
  limit?: number;
}

export type FeatureMap = Record<ScreenField, number | null>;

export interface FilterFailure {
  index: number;
  field: ScreenField;
  op: ScreenOp;
  expected: number | [number, number];
  actual: number | null;
  /** 给用户看的一句话，如"成交额 3.9亿 < 4亿" */
  text: string;
}

export interface ScreenRow {
  code: string;
  name: string;
  sector?: string;
  features: FeatureMap;
  passed: boolean;
  /** 第一条没过的规则；全过为 null */
  failedAt: FilterFailure | null;
  failures: FilterFailure[];
  score: number | null;
  rank: number | null;
}

const FIELD_LABEL: Record<ScreenField, string> = {
  close: '收盘',
  chg1: '当日涨跌',
  chg5: '5日涨跌',
  chg20: '20日涨跌',
  mom20: '20日动量',
  vol20: '20日波动',
  avgAmount20: '20日均成交额',
  avgVolume20: '20日均量',
  distMA20: '距MA20',
  distMA60: '距MA60',
  rsi14: 'RSI14',
  maxDD60: '60日最大回撤',
};

/** 百分比类字段（值已经是百分数，如 3.48 表示 +3.48%） */
const PCT_FIELDS = new Set<ScreenField>(['chg1', 'chg5', 'chg20', 'mom20', 'vol20', 'distMA20', 'distMA60', 'maxDD60']);

/** 金额类字段（元），展示时缩成亿 */
const AMOUNT_FIELDS = new Set<ScreenField>(['avgAmount20']);

export function fieldLabel(field: ScreenField): string {
  return FIELD_LABEL[field] ?? field;
}

export function formatValue(field: ScreenField, v: number | null | [number, number]): string {
  if (v === null) return '无数据';
  if (Array.isArray(v)) return `${formatValue(field, v[0])} ~ ${formatValue(field, v[1])}`;
  if (AMOUNT_FIELDS.has(field)) {
    const yi = v / 1e8;
    return yi >= 1 ? `${yi.toFixed(1)}亿` : `${(v / 1e4).toFixed(0)}万`;
  }
  if (PCT_FIELDS.has(field)) return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
  if (field === 'avgVolume20') return `${(v / 1e4).toFixed(0)}万手`;
  return v.toFixed(2);
}

/** 从升序 bars 算全套特征；数据不足的字段给 null（判定时按不通过处理） */
export function computeFeatures(bars: Bar[]): FeatureMap {
  const closes = bars.map((b) => b.close);
  const n = closes.length;
  const last = n > 0 ? closes[n - 1]! : null;

  const pct = (days: number): number | null => {
    if (n <= days) return null;
    const then = closes[n - 1 - days]!;
    if (then <= 0) return null;
    return ((last! - then) / then) * 100;
  };

  const mom = momentum(closes, 20);
  const vol = volatility(closes, 20);
  const ma20 = sma(closes, 20);
  const ma60 = sma(closes, 60);

  const win20 = bars.slice(-20);
  const avgAmount20 = win20.length === 20 && win20.every((b) => typeof b.amount === 'number')
    ? win20.reduce((s, b) => s + (b.amount as number), 0) / win20.length
    : null;
  const avgVolume20 = win20.length === 20 && win20.every((b) => typeof b.volume === 'number')
    ? win20.reduce((s, b) => s + (b.volume as number), 0) / win20.length
    : null;

  // RSI14：Wilder 平滑
  let rsi14: number | null = null;
  if (n >= 15) {
    let gain = 0;
    let loss = 0;
    for (let i = n - 14; i < n; i++) {
      const d = closes[i]! - closes[i - 1]!;
      if (d >= 0) gain += d;
      else loss -= d;
    }
    const avgGain = gain / 14;
    const avgLoss = loss / 14;
    rsi14 = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  // 60 日最大回撤（百分比，正数）
  let maxDD60: number | null = null;
  if (n >= 2) {
    const win = closes.slice(-Math.min(60, n));
    let peak = -Infinity;
    let mdd = 0;
    for (const c of win) {
      peak = Math.max(peak, c);
      if (peak > 0) mdd = Math.max(mdd, (peak - c) / peak);
    }
    maxDD60 = mdd * 100;
  }

  return {
    close: last,
    chg1: pct(1),
    chg5: pct(5),
    chg20: pct(20),
    mom20: mom === null ? null : mom * 100,
    vol20: vol === null ? null : vol * Math.sqrt(250) * 100, // 年化
    avgAmount20,
    avgVolume20,
    distMA20: ma20 && last ? ((last - ma20) / ma20) * 100 : null,
    distMA60: ma60 && last ? ((last - ma60) / ma60) * 100 : null,
    rsi14,
    maxDD60,
  };
}

function compare(actual: number, op: ScreenOp, expected: number | [number, number]): boolean {
  if (Array.isArray(expected)) {
    const [lo, hi] = expected;
    return actual >= lo && actual <= hi;
  }
  switch (op) {
    case '>=': return actual >= expected;
    case '>': return actual > expected;
    case '<=': return actual <= expected;
    case '<': return actual < expected;
    case '==': return Math.abs(actual - expected) < 1e-9;
    case '!=': return Math.abs(actual - expected) >= 1e-9;
    default: return false;
  }
}

function opText(op: ScreenOp): string {
  return op === '>=' ? '≥' : op === '<=' ? '≤' : op === '==' ? '=' : op;
}

export function evaluateFilters(features: FeatureMap, filters: ScreenFilter[]): {
  passed: boolean;
  failures: FilterFailure[];
  failedAt: FilterFailure | null;
} {
  const failures: FilterFailure[] = [];
  filters.forEach((f, index) => {
    const actual = features[f.field];
    // 数据不足：视为不通过，理由要说清楚是"没数据"而不是"数值不够"
    const ok = actual !== null && actual !== undefined && compare(actual, f.op, f.value);
    if (!ok) {
      const text = actual === null || actual === undefined
        ? `${fieldLabel(f.field)} 数据不足`
        : `${fieldLabel(f.field)} ${formatValue(f.field, actual)} ${opText(f.op)} ${formatValue(f.field, f.value)} 不满足`;
      failures.push({ index, field: f.field, op: f.op, expected: f.value, actual: actual ?? null, text });
    }
  });
  return { passed: failures.length === 0, failures, failedAt: failures[0] ?? null };
}

export interface ScreenInput {
  code: string;
  name: string;
  sector?: string;
  bars: Bar[];
}

export interface ScreenResult {
  name: string;
  rows: ScreenRow[];
  passedRows: ScreenRow[];
  rejectedRows: ScreenRow[];
}

/**
 * 跑一次筛选。rank 决定通过者的名次，limit 截断——被 limit 截掉的也算"未通过"，
 * 理由写 `排名 N > 上限 L`，这样盘面上不会出现"筛选通过但没进池"的歧义块。
 */
export function runScreen(config: ScreenConfig, inputs: ScreenInput[]): ScreenResult {
  const rankField = config.rank ?? 'mom20';
  const limit = config.limit ?? 20;

  const rows: ScreenRow[] = inputs.map((input) => {
    const features = computeFeatures(input.bars);
    const { passed, failures, failedAt } = evaluateFilters(features, config.filters);
    const score = features[rankField];
    return {
      code: input.code,
      name: input.name,
      sector: input.sector,
      features,
      passed,
      failedAt,
      failures,
      score: typeof score === 'number' ? score : null,
      rank: null,
    };
  });

  // 通过者按 rank 字段降序，取前 limit
  const ranked = rows
    .filter((r) => r.passed && r.score !== null)
    .sort((a, b) => (b.score as number) - (a.score as number));

  const kept: ScreenRow[] = [];
  ranked.forEach((r, i) => {
    if (i < limit) {
      r.rank = i + 1;
      kept.push(r);
    } else {
      r.passed = false;
      r.failures = [
        {
          index: config.filters.length,
          field: rankField,
          op: '<=',
          expected: limit,
          actual: i + 1,
          text: `${fieldLabel(rankField)} 排名 ${i + 1} > 上限 ${limit}`,
        },
      ];
      r.failedAt = r.failures[0]!;
    }
  });

  const passedRows = rows.filter((r) => r.passed).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const rejectedRows = rows.filter((r) => !r.passed);

  return { name: config.name, rows, passedRows, rejectedRows };
}

/** 盘面用：单日快照（面积 + 颜色 + 通过状态） */
export interface PulseItem {
  code: string;
  name: string;
  sector?: string;
  close: number | null;
  chg: number;
  amount: number;
  mom20: number | null;
  vol20: number | null;
  distMA20: number | null;
  passed: boolean;
  rank: number | null;
  reason: string | null;
}

export function toPulseItems(result: ScreenResult): PulseItem[] {
  return result.rows.map((r) => ({
    code: r.code,
    name: r.name,
    sector: r.sector,
    close: r.features.close,
    // 盘面按"当日涨跌"，没数据当 0（灰块）
    chg: r.features.chg1 ?? 0,
    amount: r.features.avgAmount20 ?? 0,
    mom20: r.features.mom20,
    vol20: r.features.vol20,
    distMA20: r.features.distMA20,
    passed: r.passed,
    rank: r.rank,
    reason: r.passed ? null : (r.failedAt?.text ?? null),
  }));
}
