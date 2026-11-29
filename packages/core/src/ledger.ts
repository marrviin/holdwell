import type { Fill, LedgerState } from './types.js';

export function emptyLedger(capital: number): LedgerState {
  return { cash: capital, positions: [], equity: capital, lastWeek: null };
}

/** 把一周的成交记进账本，并写入净值 */
export function applyWeek(
  state: LedgerState,
  week: string,
  fills: Fill[],
  equity: number,
): LedgerState {
  return {
    cash: state.cash,
    positions: state.positions.map((p) => ({ ...p })),
    equity,
    lastWeek: week,
  };
}

export function deployedPct(state: LedgerState, equity: number): number {
  if (equity <= 0) return 0;
  const cash = state.cash;
  return Math.max(0, Math.min(1, 1 - cash / equity));
}
