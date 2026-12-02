# @holdwell/core

holdwell 的类型与计算内核：**零 IO、零状态**，被 CLI（`dist/main.js`）和用户策略（运行时别名注入的 `dist/core.js`）共用同一份实现，保证策略产出的成交/指标口径与回放引擎一致。

不发布到 npm（`private`）：单独发布会造成「用户装错版本、口径分叉」，core 只随 CLI 走。

## 模块

| 文件 | 职责 |
| --- | --- |
| `types.ts` | `Bar / Selection / DraftInstruction / StrategyContext` 等全部类型 |
| `schema.ts` | 策略单校验：缺字段、qty/amount 冲突、模糊表述（「视情况/逢低」）一律拒绝；出单编排（`composeOrder`）在 CLI 侧 `lib/compose.ts`，依赖这里的纯计算 |
| `fill.ts` | 成交模拟（next-open / next-close、滑点、费率、整数手） |
| `ledger.ts` | 账本与净值状态 |
| `metrics.ts` | 回测指标（totalReturn / maxDrawdown / avgDeployedPct） |
| `calendar.ts` | 交易日历（基准序列为准，休市日估算） |
| `hash.ts` | digest / sha256（快照与策略单完整性） |

## 约定

- 策略代码只能 `import` 这里与 node 内置模块，**不要引用 CLI 内部实现**，否则回放与实盘会走岔。
- 改校验规则（`schema.ts` / `rules.ts`）要单独提出来说清影响面——所有既有策略的历史产物都按这套规则解释。
