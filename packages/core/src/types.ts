/**
 * 运行时类型。schema（zod）负责校验，这里负责策略作者看得懂的形状。
 */

export interface Bar {
  code: string;
  name?: string;
  /** YYYY-MM-DD，交易日 */
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  amount?: number;
}

export interface UniverseItem {
  code: string;
  name: string;
  sector?: string;
  lotSize?: number;
  tradable?: boolean;
}

export interface RiskConfig {
  capital: number;
  maxPositions: number;
  perSymbolPct: number;
  maxDeployedPct: number;
  lotSize: number;
  feeRate: number;
  slippageBps: number;
  fillPolicy: 'next-open' | 'next-close';
  allowMargin: boolean;
}

export interface Position {
  symbol: string;
  name: string;
  qty: number;
  avgCost: number;
}

export interface Selection {
  symbol: string;
  name: string;
  score: number;
  rank: number;
  reasons: string[];
}

export interface Trigger {
  kind: 'close' | 'price';
  op: '<=' | '>=';
  value: number;
}

export interface DraftInstruction {
  symbol: string;
  name: string;
  side: 'BUY' | 'SELL';
  orderType: 'LIMIT' | 'CONDITION';
  trigger: Trigger;
  limitPrice?: number;
  qty?: number;
  amount?: number;
  validUntil: string;
  stopLoss?: number;
  takeProfit?: number;
  reason: {
    signalRef: string;
    score: number;
    rank: number;
  };
}

export interface StrategyContext {
  asOf: string;
  week: string;
  validFrom: string;
  validUntil: string;
  /** 取某标的截至 asOf 的升序日线（已按交易日去重） */
  series: (code: string) => Bar[];
  universe: UniverseItem[];
  risk: RiskConfig;
  params: Record<string, number | string | boolean>;
  cash: number;
  positions: Position[];
  equity: number;
  /** 只写 stderr，不污染 JSON 输出 */
  log: (msg: string) => void;
}

export interface Fill {
  symbol: string;
  name: string;
  side: 'BUY' | 'SELL';
  qty: number;
  price: number;
  amount: number;
  fee: number;
  date: string;
  orderId: string;
}

export interface LedgerState {
  cash: number;
  positions: Position[];
  /** 最近一次结算的净值 */
  equity: number;
  lastWeek: string | null;
}

export interface StrategyMeta {
  id: string;
  name: string;
  version: string;
  description: string;
  cadence: string;
  /** 相对仓库根的策略目录，用于回指 SKILL.md */
  skillDir: string;
}

export interface Strategy {
  meta: StrategyMeta;
  select: (ctx: StrategyContext) => Selection[];
  build: (ctx: StrategyContext, selection: Selection[]) => DraftInstruction[];
  review?: (input: { ctx: StrategyContext; fills: Fill[]; order: unknown }) => unknown;
}

export function defineStrategy<S extends Strategy>(strategy: S): S {
  return strategy;
}
