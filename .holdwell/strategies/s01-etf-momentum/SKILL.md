# s01 · ETF 动量轮动

## 何时用

每周日晚上生成下一周策略单时使用。标的池为宽基 + 行业 ETF，逻辑是动量排序，不判断基本面，不适用于单边下跌市（此时基本不会选出标的，产出"空单"是正常结果）。

## 一条命令

```bash
./bin/holdwell order build --strategy s01 --week "$WEEK" --as-of "$AS_OF" --json
```

（在仓库根目录执行；`./bin/holdwell` 会自己定位仓库根，也可从任意目录调用。等价写法 `pnpm holdwell order build ...`。）

`--as-of` 必须显式给，取最近一个交易日。省略时会用最新快照并在 envelope 里告警。

## 产出什么

`.output/orders/<week>/s01-etf-momentum.json` + `manifest.json`，字段见 `packages/core/src/schema.ts`。校验不通过时退出码为 2，命令不会写入产物。

## 标的池与筛选分工（路径 A）

`universe.yaml` 有 **22 只** ETF（宽基 6 / 行业 12 / 策略 4），它只回答“哪些在可交易范围内”，**不回答“这周买谁”**。真正的选股写在 `select` 的三道筛：

| 筛 | 参数 | 作用 |
| --- | --- | --- |
| 历史 | `lookbackDays + 1` 根 | 不够就算不出动量，直接淘汰 |
| 流动性 | `minAmount`（默认 5000 万） | 20 日均成交额太低的不碰 |
| 波动率 | `minVol` / `maxVol`（默认 0.5% / 5%） | 太死的没动量，太躁的不追 |

三道都过才比动量，取前 `topN`。被筛掉的标的会在 `reasons` 里留下具体原因与数值（如“20 日均额 0.32 亿 < 门槛 0.50 亿”），复盘时能看出是没数据、没流动性、还是波动不合格。

实测一轮（合成快照）：`池 22 → 过筛 22 → 过阈值 10 → 取 1`，选中半导体 ETF（均额 3.73 亿 / 均波动 0.98% / 20 日动量 8.98%）。

## 文件

```
SKILL.md         本文件
universe.yaml    本策略私有候选池
strategy.yaml    id/version/cadence/universe/risk/params(frozen|experiment)
strategy.ts      defineStrategy({ meta, select, build })，只依赖 @holdwell/core
changelog.yaml   参数与逻辑变更记录
fixtures/        单测片段
```

## 参数

- `lookbackDays`：动量回看天数，默认 20
- `topN`：取前几只，默认 1
- `minScore`：最低动量阈值（小数），默认 0

参数改动必须写进 `changelog.yaml`，且冻结版（`params.frozen`）在验证期内不允许变更。

## 禁止事项

- 不允许绕过 CLI 手工调仓；所有动作必须落在策略单里
- 不允许在周一盘中修改已生成的单，只能出更正单（`--amend`）
- 不允许手工把 `amount` 改成"看着办"的金额
