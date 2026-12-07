import { describe, expect, it } from 'vitest';
import type { Bar } from './types.js';
import { computeFeatures, evaluateFilters, runScreen, type ScreenConfig } from './screen.js';

/** 造一段可控的日线：从 1.0 起按给定日收益走 */
function bars(closes: number[], amounts?: number[]): Bar[] {
  return closes.map((c, i) => ({
    code: '000000',
    date: `2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
    open: c,
    high: c,
    low: c,
    close: c,
    amount: amounts?.[i],
  }));
}

describe('computeFeatures', () => {
  it('算出当日/区间涨跌与动量', () => {
    const closes = Array.from({ length: 61 }, (_, i) => 1 + i * 0.01);
    const f = computeFeatures(bars(closes));
    expect(f.close).toBeCloseTo(1.6, 6);
    expect(f.chg1).toBeCloseTo((1.6 / 1.59 - 1) * 100, 6);
    expect(f.chg20).toBeCloseTo((1.6 / 1.4 - 1) * 100, 6);
    expect(f.mom20).toBeCloseTo((1.6 / 1.4 - 1) * 100, 6);
    expect(f.distMA20).toBeGreaterThan(0);
  });

  it('数据不足的字段给 null，而不是 0', () => {
    const f = computeFeatures(bars([1, 1.1, 1.2]));
    expect(f.mom20).toBeNull();
    expect(f.vol20).toBeNull();
    expect(f.distMA20).toBeNull();
    expect(f.avgAmount20).toBeNull();
    expect(f.rsi14).toBeNull();
  });

  it('成交额缺失时 avgAmount20 为 null', () => {
    const closes = Array.from({ length: 30 }, () => 1);
    expect(computeFeatures(bars(closes)).avgAmount20).toBeNull();
    expect(computeFeatures(bars(closes, closes.map(() => 1e8))).avgAmount20).toBeCloseTo(1e8);
  });
});

describe('evaluateFilters', () => {
  const f = computeFeatures(bars(Array.from({ length: 30 }, () => 1), Array.from({ length: 30 }, () => 1e8)));

  it('全部满足才算通过', () => {
    const r = evaluateFilters(f, [
      { field: 'avgAmount20', op: '>=', value: 5e7 },
      { field: 'chg1', op: '>=', value: 0 },
    ]);
    expect(r.passed).toBe(true);
  });

  it('给出第一条失败规则的人读理由', () => {
    const r = evaluateFilters(f, [
      { field: 'avgAmount20', op: '>=', value: 5e8 },
      { field: 'mom20', op: '>', value: 0 },
    ]);
    expect(r.passed).toBe(false);
    expect(r.failures).toHaveLength(2);
    expect(r.failedAt?.field).toBe('avgAmount20');
    expect(r.failedAt?.text).toContain('20日均成交额');
  });

  it('数据不足按不通过处理并说明原因', () => {
    const empty = computeFeatures([]);
    const r = evaluateFilters(empty, [{ field: 'mom20', op: '>', value: 0 }]);
    expect(r.passed).toBe(false);
    expect(r.failedAt?.text).toContain('数据不足');
  });
});

describe('runScreen', () => {
  const config: ScreenConfig = {
    name: 'test',
    candidates: 'x.csv',
    filters: [{ field: 'mom20', op: '>', value: 0 }],
    rank: 'mom20',
    limit: 2,
  };

  it('按 rank 降序取 limit，超出上限的标记为未通过', () => {
    const up = (k: number) => Array.from({ length: 30 }, (_, i) => 1 * (1 + i * 0.01 * k));
    const flat = Array.from({ length: 30 }, () => 1);
    const result = runScreen(config, [
      { code: 'A', name: '强', bars: bars(up(1)) },
      { code: 'B', name: '中', bars: bars(up(0.5)) },
      { code: 'C', name: '弱', bars: bars(up(0.2)) },
      { code: 'D', name: '平', bars: bars(flat) },
    ]);
    expect(result.passedRows.map((r) => r.code)).toEqual(['A', 'B']);
    expect(result.passedRows[0]!.rank).toBe(1);
    const c = result.rows.find((r) => r.code === 'C')!;
    expect(c.passed).toBe(false);
    expect(c.failedAt?.text).toContain('上限');
  });

  it('rank 字段无数据的标的不参与排名', () => {
    const result = runScreen(config, [{ code: 'X', name: '缺数据', bars: bars([1, 1.1]) }]);
    expect(result.passedRows).toHaveLength(0);
    expect(result.rows[0]!.rank).toBeNull();
  });
});
