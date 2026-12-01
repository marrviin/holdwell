---
name: create-strategy
version: 1.0.0
description: "在本仓库（/Users/panmenglin/github/financial）新增或改造一个投资策略 skill：从可证伪的市场假设出发，在 packages/strategies/<id>-<slug>/ 下写 select/build，跑通 validate → dry build → 12 周回放三重门禁，并落 SKILL.md 与 changelog。用户说“加一个策略/写个新信号/回测这个想法/把 XX 策略做成 skill”时使用。"
metadata:
  requires:
    bins: ["node", "corepack", "python3"]
  workdir: "仓库根"
---

# 造一个策略 skill（create-strategy）

**这个仓库里“策略”只有一种合法形态**：`packages/strategies/<id>-<slug>/` 下的五件套（`SKILL.md` / `strategy.yaml` / `strategy.ts` / `universe.yaml` / `changelog.yaml`）。它不是 npm 包，不放 `package.json`、`src`、`node_modules`——`fin doctor` 会直接判失败。策略产出的操盘动作**只能**落进策略单，任何“代码里直接下单”的写法都不允许。

全文读完再动手。下面是唯一正确顺序，跳过任何一步都会在门禁处被打回。

## 0. 先否决，再动手

三个否决条件，命中任一就**不要建新 skill**，直接告诉用户原因：

| 命中 | 处理 |
| --- | --- |
| 想法与现有策略信号高度相关（同一批标的、同一类指标，只是周期不同） | 改现有策略的 `params.experiment`，不建新的 |
| 差异只在参数（20 日改 10 日、topN 1 改 2） | 同上，走 experiment 变体 |
| 说不出一句可被数据证伪的假设 | 先让用户把假设说清楚，再建 |

新建 skill 的正当理由只有两类：**信号来源本质不同**（如动量 → 波动率压缩、均值回归）、或**交易对象不同**（如 ETF 轮动 → 单票事件驱动）。

一次建一个。不要一次提交三个策略，验证期里你分不清收益该归给谁。

## 1. 写假设卡（先写字，后写码）

在回复用户前先填完这五行，写不出来说明想法不够成熟：

```
假设：<一句话，必须是否定式可验证的，例如“行业 ETF 20 日动量靠前的，下周仍跑赢中位数”>
信号：<输入是什么、怎么算成一个可排序的数>
退出：<什么条件下卖，或只是轮动掉出名单>
证伪：<12 周回放里出现什么结果算这个假设不成立，例：超额收益 ≤ 0 且 MDD 高于基准>
成本假设：<滑点 bps / 手续费率 / 是否只用收盘价>
```

“证伪”那一行必须给具体阈值。写“看效果”等于没写，会在第 6 步被回放数字打脸。

## 2. 起骨架

```bash
cd /Users/panmenglin/github/financial
./bin/fin strategy scaffold --id s02-vol-compress --sid s02 --name 波动率压缩
```

命名：`<序号>-<英文短名>`，`id` 用 `s02` 这种短码（策略单里 `orderId` 用它）。目录名一旦进过 `.output` 就不要再改，否则历史单对不上。

## 3. 写配置 `strategy.yaml`

```yaml
id: s02
name: 波动率压缩
version: 0.1.0
cadence: sunday-2100

risk:                                    # 只写与本策略不同的，其余继承 config/risk.yaml
  maxPositions: 2
  perSymbolPct: 0.30
  maxDeployedPct: 0.95

params:
  frozen:                                # 验证期唯一合法口径，12 周内不许改
    volWindow: 10
    expandRatio: 1.5
  experiment:                            # 想试的变体，随时可改，单独回放
    volWindow: 20
    expandRatio: 1.2
```

- `frozen` 和 `experiment` 必须都给，`resolveStrategy` 读到空会报错。
- 参数值只能是 `number | string | boolean`，不要塞数组或对象。
- **标的池写在同目录 `universe.yaml`，归本策略私有**，不与其它策略共享。写清为什么这只进池（如“宽基波动太小，反转信号到不了阈值”）；不要照抄别的策略的池子。
- 池子可以任意大，但快照里没有的代码取不到。加代码后先 `fin data ingest` 灌数据，再用 `./bin/fin doctor` 的 `pool-data` 检查缺口。
- 不要在 `strategy.yaml` 里写 `universe:` 去复用别的策略的池——池子共享会让“谁选得好”无法归因。

## 4. 写 `select`：只负责排序和淘汰

```ts
import { defineStrategy, volatility, round, topByScore } from '@fin/core';
import type { Selection } from '@fin/core';

export default defineStrategy({
  meta: { id: 's02', name: '波动率压缩', version: '0.1.0', description: '...', cadence: 'sunday-2100', skillDir: 'packages/strategies/s02-vol-compress' },

  select(ctx): Selection[] {
    const win = Number(ctx.params.volWindow ?? 10);
    const rows = ctx.universe.map((item) => {
      const closes = ctx.series(item.code).map((b) => b.close);
      const score = volatility(closes, win);              // 返回正态化分数，越小越“压缩”
      return { item, score: score === null ? null : -score, reasons: [score === null ? `历史不足 ${win + 1} 日` : `${win} 日波动 ${(score * 100).toFixed(2)}%`] };
    });
    return topByScore(rows, Number(ctx.params.topN ?? 1)).map((r, i) => ({
      symbol: r.item.code, name: r.item.name, score: r.score, rank: i + 1, reasons: r.reasons,
    }));
  },
```

硬性要求：

- `score` 为 `null` 的标的**必须**被 `topByScore` 或等价逻辑淘汰，不能把 null 当 0 参与排序。
- `reasons` 里要带**数字**，将来复盘靠它。写“表现较好”属于无效证据。
- `ctx.series(code)` 返回截至 `asOf` 的升序日线、已按交易日去重；不要自己再取数据、不要发网络请求。
- `select` 必须是**纯函数**：不能用 `Date.now()`、不能读写文件、不能依赖随机数。同一 `asOf` 两次跑必须得到同一结果。

## 5. 写 `build`：把名单翻译成指令

顺序固定：**先卖（腾出仓位和现金），再买**。

```ts
  build(ctx, selection) {
    const out: DraftInstruction[] = [];
    const keep = new Set(selection.map((s) => s.symbol));

    for (const p of ctx.positions) {
      if (keep.has(p.symbol)) continue;
      const last = ctx.series(p.symbol).at(-1);
      if (!last) continue;
      out.push({
        symbol: p.symbol, name: p.name, side: 'SELL', orderType: 'CONDITION',
        trigger: { kind: 'close', op: '>=', value: round(last.close * 0.995) },
        qty: p.qty,                       // 卖方只给 qty，不要给 amount
        validUntil: ctx.validUntil,
        reason: { signalRef: 'exit:rotate', score: -1, rank: 1 },
      });
    }
    // ... 买入段见 references/api-contract.md 的预算模板
    return out;
  },
```

必须遵守的硬约束（违反直接被 `order build` 拒绝或 `validate` 退 2）：

1. `qty` 与 `amount` 二选一，**不能同时出现**；卖方只能用 `qty`。
2. `orderType: 'LIMIT'` 必须带 `limitPrice`；`trigger.kind: 'price'` 只能配 `CONDITION`。
3. 买入 `amount` 必须整手：`Math.floor(x / 100) * 100`；小于最小一手的资金**直接不发**这笔买（`perName < 100` 就 return）。
4. 每笔必须带 `reason: { signalRef, score, rank }`，`signalRef` 写清信号口径（如 `vol:10d:expand1.5`）。
5. `validUntil` 用 `ctx.validUntil`，不要自己造日期。
6. 买入金额同时受三个约束：`equity * risk.perSymbolPct`、`(equity * maxDeployedPct - 现有仓位)/n`、`(cash + 卖出回款)/n`，取最小。
7. 不要写 `择机`、`关注`、`视情况`、`逢低`、`适当`、`酌情`、`待定`——禁用词扫描会命中 `instructions` 和 `note` 的所有文本。
8. `select` 返回空是**合法结果**（空单），但要在 `ctx.log` 里说明为什么空（历史不足 / 全被阈值淘汰）。空单会被自动补 `note`，不要为此伪造一笔假买。

## 6. 三重门禁（一步都不可跳）

```bash
bash skills/create-strategy/scripts/check-strategy.sh s02-vol-compress 2026-W48 2026-11-27
```

脚本依次跑：目录五件套检查 → 池子在快照里的覆盖情况 → `strategy validate` → 全部策略加载 → `order build --dry` 看信号 → 正式 `order build` + `order validate` → 12 周回放 → frozen/experiment 对照。任何一关失败就停下修，不要“先跳过回放”。

手动等价命令（脚本挂了就用这几条）：

```bash
./bin/fin strategy validate
./bin/fin order build --strategy s02 --week 2026-W48 --as-of 2026-11-27 --dry
./bin/fin order build --strategy s02 --week 2026-W48 --as-of 2026-11-27 --json
./bin/fin replay --strategy s02 --from 2026-W37 --weeks 12 --snapshot 2026-11-27
./bin/fin replay --strategy s02 --from 2026-W37 --weeks 12 --snapshot 2026-11-27 --params experiment
```

**怎么读门禁结果**：不要用“收益是正的就通过”。要对照你在第 1 步写的证伪阈值，并同时看这四个数——

| 指标 | 从哪来 | 警戒线 |
| --- | --- | --- |
| `totalReturn` | 回放 summary | 与证伪阈值比，不看绝对值 |
| `maxDrawdown` | 回放 summary | 明显高于 s01 的 1.62% 就要解释原因 |
| `avgDeployedPct` | 回放 summary | 长期 < 0.1 说明条件几乎不触发，等于没策略 |
| `orders` / `fills` | 回放 summary | `fills` 远小于 `orders` 说明触发价定得太苛刻 |

`errors` 里只有“快照覆盖不到执行日”这类边界提示是正常的；出现 schema / 仓位 / 现金流错误，一律当 bug 处理。

## 7. 交付

1. 写 `SKILL.md`：何时用、一条命令、产出什么、参数含义、禁止事项。**这是给人（和别的 agent）看的**，参数含义必须写清默认值。
2. 写 `changelog.yaml` 一条：日期、版本、参数、**为什么**、回放结果（真实数字）。
3. 向用户汇报四件事：假设、证伪阈值、回放四个数、结论（成立 / 不成立 / 样本不足）。不要只贴一句“回放完成”。
4. 结论是“不成立”时**不要偷偷改参数硬凑**——把 frozen 原样留着，改 `experiment` 再跑一次，并在 changelog 里写清对照结果。

## 8. 禁止

- 改 `packages/core` 里的校验规则来让自己的策略通过（要改规则就单独提，说清影响哪些既有策略）。
- 在 `strategy.ts` 里 `import` CLI 内部实现（`../lib/...`），回放和实盘会走岔；只许 `@fin/core` + node 内置模块。
- 在模块顶层放可变状态（缓存数组、计数器）。回放按 `dir:variant` 缓存策略实例，跨 12 周复用同一个对象，跨周串状态会静默污染结果。
- 在验证期内把 `experiment` 的值搬进 `frozen`。要转正必须另开一段验证期。
- 用 `Date.now()` / 网络请求 / 随机数换取“这次刚好能过”。

## 参考

- `references/api-contract.md` — `StrategyContext` / `Selection` / `DraftInstruction` 全字段、买入预算模板、校验会怎么拒你。
- `references/pitfalls.md` — 已踩过的坑清单（重复 K 线、ETF 无 OHLC、整数手、空单、日期越界）。
- `references/worked-example.md` — s01 从假设到代码的逐段拆解，套模板时照这个来。
