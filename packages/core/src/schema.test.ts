import { describe, expect, it } from 'vitest';
import { mondayOfWeek, isoWeek, addDays } from './calendar.js';
import { validateOrderStructure } from './schema.js';

const baseOrder = {
  schemaVersion: '1.0',
  orderId: 't-2026-W48',
  week: '2026-W48',
  strategy: { id: 's01', version: '0.1.0', paramsHash: 'sha256:abc' },
  asOf: '2026-11-27',
  validFrom: '2026-11-30',
  validUntil: '2026-12-04',
  snapshot: { asOf: '2026-11-27', digest: 'sha256:def' },
  capital: { before: 100000, after: 70000, deployedPct: 0.3, cashPct: 0.7 },
  instructions: [
    {
      seq: 1,
      symbol: '510300',
      name: '沪深300ETF',
      side: 'BUY',
      orderType: 'CONDITION',
      trigger: { kind: 'close', op: '<=', value: 4.2 },
      amount: 30000,
      lot: 100,
      validUntil: '2026-12-04',
      stopLoss: 3.99,
      takeProfit: 4.83,
      reason: { signalRef: 'momentum:20d', score: 0.08, rank: 1 },
    },
  ],
  checks: [],
  hash: 'sha256:xyz',
};

describe('validateOrderStructure', () => {
  it('接受字段完备的策略单', () => {
    const r = validateOrderStructure(baseOrder);
    expect(r.ok).toBe(true);
  });

  it('拒绝 qty 与 amount 同时出现', () => {
    const bad = structuredClone(baseOrder);
    (bad.instructions[0] as Record<string, unknown>).qty = 100;
    const r = validateOrderStructure(bad);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('二选一');
  });

  it('拒绝模糊措辞', () => {
    const bad = structuredClone(baseOrder);
    (bad.instructions[0]!.reason as Record<string, unknown>).signalRef = '择机买入';
    const r = validateOrderStructure(bad);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain('禁用词');
  });

  it('空仓单必须写 note', () => {
    const bad = structuredClone(baseOrder);
    bad.instructions = [];
    expect(validateOrderStructure(bad).ok).toBe(false);
    expect(validateOrderStructure({ ...bad, note: '本期无标的入选' }).ok).toBe(true);
  });
});

describe('calendar', () => {
  it('ISO 周与周一互逆', () => {
    expect(mondayOfWeek('2026-W48')).toBe('2026-11-23');
    expect(isoWeek('2026-11-23')).toBe('2026-W48');
  });

  it('addDays 跨月正确', () => {
    expect(addDays('2026-11-30', 4)).toBe('2026-12-04');
  });
});
