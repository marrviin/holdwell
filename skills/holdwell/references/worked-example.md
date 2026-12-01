# 样例：s01 是怎么造出来的

照着这条路径套新策略，可以把“想法 → 代码 → 门禁”走一遍。s01 的真实代码在 `<工作区>/strategies/s01-etf-momentum/strategy.ts`（本仓库即 `.holdwell/strategies/...`），随时可对照；如果你的工作区里没有 s01，就照本文的代码片段写。

## 1. 假设卡

```
假设：宽基/行业 ETF 里，过去 20 个交易日动量最强的，下一周仍跑赢池内中位数。
信号：momentum(closes, 20) = 最新收盘 / 20 日前收盘 - 1
退出：掉出本期 topN 名单即卖（轮动），不做止损式退出
证伪：12 周回放超额收益 ≤ 0，且 MDD 高于池内等权基线
成本：next-open 成交，滑点 5bp，手续费 3bp
```

“退出”写清是轮动而不是止损很重要——它决定 `build` 里卖单的触发条件（s01 用“收盘 ≥ 上一收盘 ×0.995”，不是某个止损价）。

## 2. select：一个分数 + 一个阈值

```ts
const rows = ctx.universe.map((item) => {
  const closes = ctx.series(item.code).map((b) => b.close);
  const score = momentum(closes, lookback);
  return { item, score, reasons: [score === null ? `历史不足 ${lookback + 1} 个交易日` : `${lookback} 日动量 ${(score * 100).toFixed(2)}%`] };
});
const picked = topByScore(rows, topN).filter((r) => r.score > minScore);
```

三处设计值得抄：

- `score === null` 的标的进 `reasons` 但被 `topByScore` 淘汰，**不参与排序**；
- `minScore` 给了一个“什么都不买”的出口（单边下跌市里这是正确行为）；
- `ctx.log` 打出候选数量与阈值，日后排查“为什么这周空单”直接从日志看。

## 3. build：先卖，再算钱，再买

```ts
// ① 卖：掉出名单的持仓
for (const p of ctx.positions) {
  if (keep.has(p.symbol)) continue;
  out.push({ side: 'SELL', qty: p.qty, trigger: { kind: 'close', op: '>=', value: round(last.close * 0.995) }, ... });
}

// ② 钱：三上限取最小（详见 api-contract.md）
const perName = Math.min(equity * perSymbolPct, headroom / n, (cash + sellProceeds) / n);
if (perName < 100) return out;              // 一手都不够就不买
const amount = Math.floor(perName / 100) * 100;

// ③ 买：收盘价不高于上一收盘 1.005 才买，避免追高
out.push({ side: 'BUY', amount, trigger: { kind: 'close', op: '<=', value: round(last.close * 1.005) },
           stopLoss: round(last.close * 0.95), takeProfit: round(last.close * 1.15),
           reason: { signalRef: 'momentum:20d', score, rank } });
```

`≤ last.close × 1.005` 这个上限触发价是一个刻意的取舍：它让“当天已经暴涨的标的”买不进来，代价是可能错过。写新策略时把这个取舍写进 changelog，别当成中性参数。

## 4. 门禁真实输出

```bash
$ holdwell order build --strategy s01 --week 2026-W48 --as-of 2026-11-27
✓ order build
  1 条指令 · 投入 30.0% · sha256:d43b84ed
  ! 交易日历只覆盖到 2026-11-27，执行日 2026-11-30 按工作日估算

$ holdwell order validate --file .holdwell/output/orders/2026-W48/s01-etf-momentum.json
✓ order validate
  s01-2026-W48-20261127 校验通过（1 条指令，哈希一致）

$ holdwell replay --strategy s01 --weeks 12 --snapshot 2026-11-27
✓ replay
  s01: -0.38% / MDD 1.62%
  ! 快照为合成数据，回放结果无投资含义
```

注意最后一行的警告：**这组数字只能证明链路闭合**。任何“策略有效”的结论都必须先把真实行情 `data ingest` 进快照再重跑。

## 5. 反面教材

不要这样写：

```ts
// ✗ 用固定金额，回放时 equity 变了就超仓位上限
amount: 30000
// ✗ 卖方给 amount
{ side: 'SELL', amount: 30000 }
// ✗ 把 null 当 0 排序，弱势标的会被误选
score: momentum(closes, n) ?? 0
// ✗ 模块顶层缓存
const cached: Selection[] = [];
// ✗ 自己造有效期
validUntil: '2026-12-31'
```
