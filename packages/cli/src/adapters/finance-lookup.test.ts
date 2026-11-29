import { describe, expect, it } from 'vitest';
import { parseCnNumber, parseMarkdownTable } from './finance-lookup.js';

describe('parseCnNumber', () => {
  it('解析带单位和千分位的数字', () => {
    expect(parseCnNumber('5.04亿')).toBeCloseTo(504000000);
    expect(parseCnNumber('1,236.99万')).toBeCloseTo(12369900);
    expect(parseCnNumber('12369926692.00')).toBe(12369926692);
    expect(parseCnNumber('3.9亿股')).toBeCloseTo(390000000);
  });
});

describe('parseMarkdownTable', () => {
  it('按交易日期去重，保留首行', () => {
    // 真实检索结果里，工行 20261127 因补周末出现过 3 次
    const text = [
      '|交易日期|日期|当日开盘价|当日收盘价|当日最高价|当日最低价|成交量|',
      '|---|---|---|---|---|---|---|',
      '|20261127|20261129|9.20|9.10|9.30|9.05|5.04亿|',
      '|20261127|20261128|9.20|9.10|9.30|9.05|5.04亿|',
      '|20261127|20261127|9.20|9.10|9.30|9.05|5.04亿|',
      '|20261126|20261126|9.10|9.23|9.27|9.05|3.90亿|',
    ].join('\n');

    const r = parseMarkdownTable(text, '601398', '工商银行');
    expect(r.bars).toHaveLength(2);
    expect(r.duplicates).toBe(2);
    expect(r.bars[1]!.date).toBe('2026-11-27');
    expect(r.bars[1]!.close).toBeCloseTo(9.1);
  });

  it('ETF 缺 OHLC 时用收盘价兜底', () => {
    const text = [
      '|数据日期|当日收盘价|涨跌幅（%）|成交金额（原币）|数据日期|',
      '|---|---|---|---|---|',
      '|20261127|4.1620|5.13|12369926692.00|20261127|',
    ].join('\n');
    const r = parseMarkdownTable(text, '510300', '沪深300ETF');
    expect(r.bars).toHaveLength(1);
    const bar = r.bars[0]!;
    expect(bar.open).toBe(bar.close);
    expect(bar.high).toBe(bar.close);
  });
});
