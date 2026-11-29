/**
 * 唯一真相：策略单 schema。
 * 缺字段、出现模糊词、qty/amount 冲突，都在这里被拒绝。
 */
import { z } from 'zod';

/** 禁止出现的措辞：策略单必须可被机器执行 */
export const VAGUE_WORDS = ['择机', '关注', '视情况', '看情况', '逢低', '适当', '酌情', '待定'] as const;

const zCode = z.string().regex(/^\d{6}$/, '标的代码必须是 6 位数字');
const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期必须是 YYYY-MM-DD');

export const zTrigger = z.object({
  kind: z.enum(['close', 'price']),
  op: z.enum(['<=', '>=']),
  value: z.number().finite().positive(),
});

export const zInstruction = z
  .object({
    seq: z.number().int().positive(),
    symbol: zCode,
    name: z.string().min(1),
    side: z.enum(['BUY', 'SELL']),
    orderType: z.enum(['LIMIT', 'CONDITION']),
    trigger: zTrigger,
    limitPrice: z.number().finite().positive().optional(),
    qty: z.number().int().positive().optional(),
    amount: z.number().finite().positive().optional(),
    lot: z.number().int().positive(),
    validUntil: zDate,
    stopLoss: z.number().finite().positive().optional(),
    takeProfit: z.number().finite().positive().optional(),
    reason: z.object({
      signalRef: z.string().min(1),
      score: z.number().finite(),
      rank: z.number().int().positive(),
    }),
  })
  .refine((d) => (d.qty === undefined) !== (d.amount === undefined), {
    message: 'qty 与 amount 必须二选一，不能同时给也不能都不给',
  })
  .refine((d) => d.orderType !== 'LIMIT' || d.limitPrice !== undefined, {
    message: 'LIMIT 单必须带 limitPrice',
  })
  .refine((d) => d.trigger.kind !== 'price' || d.orderType === 'CONDITION', {
    message: '按盘中价触发的 trigger 只能用于 CONDITION 单',
  });

export const zCapital = z.object({
  before: z.number().finite(),
  after: z.number().finite(),
  deployedPct: z.number().finite(),
  cashPct: z.number().finite(),
});

export const zCheck = z.object({
  name: z.string(),
  pass: z.boolean(),
  detail: z.string(),
});

export const zOrder = z.object({
  schemaVersion: z.literal('1.0'),
  orderId: z.string().min(1),
  week: z.string().regex(/^\d{4}-W\d{2}$/),
  strategy: z.object({
    id: z.string().min(1),
    version: z.string().min(1),
    paramsHash: z.string().startsWith('sha256:'),
  }),
  asOf: zDate,
  validFrom: zDate,
  validUntil: zDate,
  snapshot: z.object({
    asOf: zDate,
    digest: z.string().startsWith('sha256:'),
  }),
  capital: zCapital,
  /** 允许空指令数组：空仓也是本周的正式决策，但必须写清 note */
  instructions: z.array(zInstruction),
  note: z.string().optional(),
  checks: z.array(zCheck),
  hash: z.string().startsWith('sha256:'),
}).refine((o) => o.instructions.length > 0 || (o.note !== undefined && o.note.length > 0), {
  message: '空仓单个必须给出 note，说明为何不交易',
});

export type Order = z.infer<typeof zOrder>;
export type Instruction = z.infer<typeof zInstruction>;
export type Check = z.infer<typeof zCheck>;

/** 扫描任意字符串里有没有模糊词 */
export function findVagueWords(input: unknown, path = '$'): string[] {
  const hits: string[] = [];
  if (typeof input === 'string') {
    for (const w of VAGUE_WORDS) {
      if (input.includes(w)) hits.push(`${path}: 含禁用词「${w}」`);
    }
    return hits;
  }
  if (Array.isArray(input)) {
    input.forEach((v, i) => hits.push(...findVagueWords(v, `${path}[${i}]`)));
    return hits;
  }
  if (input && typeof input === 'object') {
    for (const [k, v] of Object.entries(input)) hits.push(...findVagueWords(v, `${path}.${k}`));
  }
  return hits;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  checks: { name: string; pass: boolean; detail: string }[];
}

/** 结构校验 + 纪律校验。纪律部分不依赖策略实现，任何策略都必须过。 */
export function validateOrderStructure(raw: unknown): ValidationResult {
  const errors: string[] = [];
  const parsed = zOrder.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`${issue.path.join('.') || '<root>'}: ${issue.message}`);
    }
    return { ok: false, errors, checks: [] };
  }
  // 只扫指令与备注；checks 里本身就在描述规则，不算违规
  errors.push(...findVagueWords({ instructions: parsed.data.instructions, note: parsed.data.note }));

  const order = parsed.data;
  const checks: { name: string; pass: boolean; detail: string }[] = [];

  const totalBuy = order.instructions
    .filter((i) => i.side === 'BUY')
    .reduce((s, i) => s + (i.amount ?? 0), 0);
  const cap = order.capital.before * 1;
  checks.push({
    name: 'cash-sufficiency',
    pass: totalBuy <= cap + 1e-6,
    detail: `买入合计 ${totalBuy.toFixed(2)} / 可用 ${cap.toFixed(2)}`,
  });

  const dup = new Set<string>();
  for (const i of order.instructions) {
    if (dup.has(i.symbol)) {
      errors.push(`同一标的出现多条指令: ${i.symbol}`);
    }
    dup.add(i.symbol);
  }

  for (const i of order.instructions) {
    if (i.side === 'BUY' && i.stopLoss !== undefined && i.stopLoss >= i.trigger.value) {
      errors.push(`${i.symbol}: 止损价 ${i.stopLoss} 应低于触发价 ${i.trigger.value}`);
    }
    if (i.side === 'BUY' && i.takeProfit !== undefined && i.takeProfit <= i.trigger.value) {
      errors.push(`${i.symbol}: 止盈价 ${i.takeProfit} 应高于触发价 ${i.trigger.value}`);
    }
  }
  checks.push({
    name: 'risk-reward-sanity',
    pass: !errors.some((e) => e.includes('止损价') || e.includes('止盈价')),
    detail: '止损/止盈方向校验',
  });

  return { ok: errors.length === 0, errors, checks };
}

/** 组合约束：仓位上限、单标的上限、持仓数量 */
export function validateOrderConstraints(
  order: Order,
  risk: { maxPositions: number; perSymbolPct: number; maxDeployedPct: number },
): string[] {
  const errors: string[] = [];
  const buys = order.instructions.filter((i) => i.side === 'BUY' && i.amount !== undefined);
  if (buys.length > risk.maxPositions) {
    errors.push(`买入标的数 ${buys.length} 超过上限 maxPositions=${risk.maxPositions}`);
  }
  const cap = order.capital.before;
  for (const i of buys) {
    const pct = (i.amount as number) / cap;
    if (pct > risk.perSymbolPct + 1e-6) {
      errors.push(`${i.symbol}: 单标的占比 ${(pct * 100).toFixed(1)}% 超过 ${(risk.perSymbolPct * 100).toFixed(0)}%`);
    }
  }
  const deployed = order.capital.deployedPct;
  if (deployed > risk.maxDeployedPct + 1e-6) {
    errors.push(`总仓位 ${(deployed * 100).toFixed(1)}% 超过 ${(risk.maxDeployedPct * 100).toFixed(0)}%`);
  }
  return errors;
}
