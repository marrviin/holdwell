# API 契约与校验清单

策略文件只允许 `import { ... } from '@holdwell/core'`（以及 node 内置模块）。下面所有类型都从那里导出。

## StrategyContext（ctx）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `asOf` | `string` | `YYYY-MM-DD`，数据截止日（最近收盘交易日） |
| `week` | `string` | `YYYY-Wnn`，这张单属于哪一周 |
| `validFrom` / `validUntil` | `string` | 有效期，由交易日历算出；指令里直接用它 |
| `series(code)` | `(string) => Bar[]` | 截至 asOf 的升序日线，**已按交易日去重**；不存在的标的返回 `[]` |
| `universe` | `UniverseItem[]` | `{ code, name, sector?, lotSize?, tradable? }`，来自**本策略私有** `universe.yaml`，不是全局池 |
| `risk` | `RiskConfig` | `capital / maxPositions / perSymbolPct / maxDeployedPct / lotSize / feeRate / slippageBps / fillPolicy / allowMargin` |
| `params` | `Record<string, number\|string\|boolean>` | 来自 `strategy.yaml` 的 `params[frozen\|experiment]`，**没有类型收窄，自己 `Number()`** |
| `cash` | `number` | 账本现金 |
| `positions` | `Position[]` | `{ symbol, name, qty, avgCost }` |
| `equity` | `number` | 按 asOf 收盘价重估的组合市值（含现金） |
| `log` | `(msg: string) => void` | 写 stderr，不污染 `--json` 的 stdout |

`Bar = { code, name?, date, open, high, low, close, volume?, amount? }`。注意：**ETF 历史数据可能没有 open/high/low**，适配层用 `close` 兜底，所以策略里不要依赖 `open` 做信号（回放成交用的是 `fillPolicy`，不是你的信号）。

## Selection

```ts
{ symbol: string; name: string; score: number; rank: number; reasons: string[] }
```

`score` 必须是有限数值（`NaN` / `null` 在进入 `Selection` 前就淘汰掉），`rank` 从 1 开始且唯一。`reasons` 会原样进快照留档，写带数字的证据。

## DraftInstruction

```ts
{
  symbol, name,
  side: 'BUY' | 'SELL',
  orderType: 'LIMIT' | 'CONDITION',
  trigger: { kind: 'close' | 'price'; op: '<=' | '>='; value: number },
  limitPrice?: number,          // LIMIT 必填
  qty?: number,                 // 与 amount 互斥；SELL 只给这个
  amount?: number,              // 与 qty 互斥；BUY 只给这个，成交时按成交价折整手
  validUntil: string,
  stopLoss?: number,            // BUY 时须 < trigger.value
  takeProfit?: number,          // BUY 时须 > trigger.value
  reason: { signalRef: string; score: number; rank: number }
}
```

`seq` / `lot` / `validUntil` 的缺省值由 `composeOrder` 补齐，不要自己算。

## 筛选型 select（宽池 + 代码筛）

池子放宽之后，`select` 要承担“筛掉不合格候选”的职责。模板：

```ts
const rows = ctx.universe.map((item) => {
  const bars = ctx.series(item.code);
  const closes = bars.map((b) => b.close);
  const reasons: string[] = [];
  let keep = true;

  if (closes.length <= lookback) { keep = false; reasons.push(`历史不足 ${lookback + 1} 日`); }

  const win = bars.slice(-20);
  const avgAmount = win.length && win.every((b) => typeof b.amount === 'number')
    ? win.reduce((s, b) => s + (b.amount as number), 0) / win.length : null;
  if (avgAmount === null) { keep = false; reasons.push('无成交额数据'); }
  else if (avgAmount < minAmount) { keep = false; reasons.push(`均额 ${(avgAmount/1e8).toFixed(2)} 亿 不足`); }
  else reasons.push(`均额 ${(avgAmount/1e8).toFixed(2)} 亿`);

  const vol = volatility(closes, 20);
  if (vol === null) { keep = false; reasons.push('波动率不可算'); }
  else if (vol < minVol || vol > maxVol) { keep = false; reasons.push(`均波动 ${(vol*100).toFixed(2)}% 越界`); }

  const score = closes.length > lookback ? momentum(closes, lookback) : null;
  return { item, score, keep, reasons };
});
const picked = topByScore(rows.filter((r) => r.keep), topN);
```

三条规矩：

- **每条被淘汰的候选都必须留下带数字的 reason**，否则你无法回答“为什么这周没买它”；
- 流动性用 `amount`（成交额），不要用 `volume`——ETF 的份额口径差异大，成交额才可比；
- 筛完再 `topByScore`：先筛后赛，不要把“不流动但动量高”的标的排进来。

## 买入预算模板

三个上限取最小，缺一个都会在 `validate` 或仓位检查处失败：

```ts
const positionValue = ctx.equity - ctx.cash;                 // 现有持仓市值
const sellProceeds = out.reduce((s, i) => s + (i.qty ?? 0) * i.trigger.value, 0);
const headroom = ctx.equity * ctx.risk.maxDeployedPct - (positionValue - sellProceeds);
const perName = Math.min(
  ctx.equity * ctx.risk.perSymbolPct,   // 单标的上限
  headroom / selection.length,          // 总仓位上限
  (ctx.cash + sellProceeds) / selection.length, // 现金上限
);
if (perName < 100) return out;          // 一手都不够，直接不发
const amount = Math.floor(perName / 100) * 100;
```

## 校验会怎么拒你

| 报错文本（关键片段） | 原因 | 修法 |
| --- | --- | --- |
| `同一标的出现多条指令` | 同一 symbol 既买又卖，或两条买 | 一只标的一周只能有一条指令 |
| `单标的占比 xx% 超过 yy%` | `amount / capital.before` 超 `perSymbolPct` | 用上面的预算模板，别用固定金额 |
| `总仓位 xx% 超过 yy%` | 既有持仓 + 本期买入 - 本期卖出 超 `maxDeployedPct` | 卖出先算进 `sellProceeds` |
| `买入标的数 N 超过上限 maxPositions` | 买入条数超了 | 在 `select` 里 `topByScore(rows, Math.min(topN, maxPositions))` |
| `止损价 应低于触发价` / `止盈价 应高于触发价` | BUY 的止损止盈方向反了 | 检查乘法方向 |
| `含禁用词「择机」` | 任何文本字段出现模糊措辞 | 换具体价或具体条件 |
| `空仓单个必须给出 note` | 空单没说明原因 | `composeOrder` 一般会补；缺说明就在 `select` 里 `ctx.log` 并给出可解释淘汰理由 |
| `当前 schema 校验不通过：...` 退出码 2 | 字段缺失/类型错 | 按报错路径逐个补 |
| `哈希不匹配` | 单落盘后被改过 | 重新 `order build`，不要手改产物 |

## 哈希与只读

`build` 落盘时会算 `hash = sha256(body)`（不含 hash 字段本身）。之后任何改动——哪怕只把 `amount: 30000` 改成 `50000`——`order validate` 都会同时报仓位超限和哈希不匹配。**所以调试参数只能改 `strategy.yaml` 重跑 `build`，不能改产物 JSON。**
