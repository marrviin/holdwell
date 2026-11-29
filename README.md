# financial

投资策略的**策略单工厂**：每个策略是一个 skill，每周日晚上产出一张可执行的策略单；所有操盘动作只能通过这张单落地；任意 12 周回看用同一套引擎重放。

## 目录

```
config/            风险口径、周期定义（标的池不在这里，见下）
packages/core/     类型与计算（schema / fill / metrics / calendar），零 IO
packages/cli/      操盘工具 `fin`，唯一写 .output 的地方
skills/               元技能：教 agent 怎么造策略（create-strategy）
packages/strategies/  策略 skill 目录（纯 skill，不是 workspace 包）
  s01-etf-momentum/   一个策略 = 一个 skill：SKILL.md / strategy.yaml / strategy.ts / changelog.yaml
packages/web/      观测前端（占位，读 report export 的 JSON）
.output/           产物：snapshots / universe / orders / fills / ledger / replay
```

## 快速开始

```bash
corepack enable                 # 若没有全局 pnpm
pnpm install
./bin/fin doctor                # 自检
./bin/fin strategy validate     # 确认所有策略 skill 可加载

./bin/fin data fixture --as-of 2026-11-27 --days 75      # 合成快照（仅验证链路）
./bin/fin universe build --strategy s01 --as-of 2026-11-27
./bin/fin order build --strategy s01 --week 2026-W48 --as-of 2026-11-27
./bin/fin order validate --file .output/orders/2026-W48/s01-etf-momentum.json
./bin/fin replay --weeks 12 --snapshot 2026-11-27
./bin/fin report export
pnpm --filter @fin/web serve     # http://localhost:8090
```

`./bin/fin` 会自己定位仓库根，可在任意目录调用。

## 命令

| 命令 | 作用 |
| --- | --- |
| `data fixture` | 生成合成快照（provider=synthetic-fixture，仅供跑通链路） |
| `data ingest --file --code --as-of` | 把检索工具返回的 markdown 表入库：解析 → 按交易日去重 → 写快照 |
| `data verify --as-of` | 重复交易日、价格越界、相对基准的缺失率 |
| `data list` | 快照清单 |
| `universe build` | 选标的留档，附 paramsHash 与信号理由 |
| `order build --strategy --week --as-of [--params frozen\|experiment] [--dry]` | 生成策略单 + manifest |
| `order validate --file` | 结构 / 纪律 / 哈希三重校验 |
| `order list --week` | 本周策略单清单 |
| `settle --week` | 按下一交易日开盘价成交，更新账本与净值 |
| `replay --weeks 12 [--from 2026-W37]` | 任意 12 周回放，与实盘共用 `composeOrder` |
| `report export` | 导出到 `packages/web/public/data` |
| `strategy list` | 扫描 `packages/strategies/*`，列出 id / 版本 / 四件套是否齐全 |
| `strategy validate` | 逐个真加载 `strategy.ts`，确认每个 skill 都能被执行 |
| `strategy describe --strategy` | 打印某个 skill 的目录、文件齐备情况与配置 |
| `strategy scaffold --id --sid --name` | 新建一个空 skill 骨架 |
| `doctor` | 环境与配置自检 |

## 当前策略

| 策略 | 机制 | 自有池 | 12 周（合成数据） | 结论 |
| --- | --- | --- | --- | --- |
| s01 ETF 动量轮动 | 宽池 + 流动性/波动率筛 → N 日动量排序 | 22 只 | −2.00% / MDD 2.65% | 待真实数据 |
| s02 均线超跌反转 | 偏离 N 日均线最深者买入，回归即卖 | 6 只高波动行业 | −0.21% / MDD 1.54% | 信号偏稀 |
| s03 量价突破 | 20 日新高 + 量能 1.5x 双条件 | 12 只活跃标的 | +0.03% / MDD 0.02%（仅 2 笔成交） | 未通过可执行性检验 |
| s04 配对相对强弱 | 5 个族内比相对强弱，持强者 | 10 只（5 对） | −0.54% / MDD 0.83% | 回撤可控，收益待验证 |

四条策略信号方向彼此独立（区间动量 / 均值回归 / 事件突破 / 族内价差），所以能同时回放并排比较；但**全部基于合成快照，数字没有投资含义**，判对错必须先灌真实行情。

## 造一个新策略

`skills/create-strategy/` 是给 agent（或人）看的元技能：怎么从一句可证伪的假设走到一个能过门禁的策略 skill。

```
skills/create-strategy/
├── SKILL.md                     主流程：否决条件 → 假设卡 → 写码 → 三重门禁 → 交付
├── references/api-contract.md   ctx / Selection / DraftInstruction 全字段、校验拒绝原因表
├── references/pitfalls.md       19 条已踩过的坑
├── references/worked-example.md s01 从假设到代码的完整拆解
└── scripts/check-strategy.sh    一键跑门禁
```

用法：

```bash
bash skills/create-strategy/scripts/check-strategy.sh s02-vol-compress 2026-W48 2026-11-27
```

它按顺序检查目录形态（不许有 `package.json`/`src`/`node_modules`）→ 加载校验 → `--dry` 预演 → 正式出单并校验 → frozen/experiment 双版本 12 周回放 → 打印四个关键数。任一步失败退出码 2。

## 标的池归策略私有

每个 skill 的 `universe.yaml` 决定它能选哪些标的，**互不影响**。s01 用宽基+行业 8 只，s02 只用 6 只高波动行业——理由是反转策略要“偏离够大”，宽基日均波动太小、20 日偏离很难到 −2%，放进池子只会稀释候选。

池子与筛选的分工是刻意的：池子写“可交易范围”（s01 已放宽到 22 只），筛选写“这周买谁”（流动性、波动率、信号阈值都在 `select` 里）。人工只决定范围，不替策略做决定。

留档也跟上了：`.output/universe/<asOf>/<策略>.json` 现在同时记录完整 `pool` 列表与 `poolDigest`，改池之后仍能证明“当时是在哪 22 只里选的”。

两条边界要清楚：

- `strategy.yaml` 里**不写** `universe:` 字段时就默认读本目录 `universe.yaml`；写了则按仓库根相对路径解析（一般不需要）。
- 池子可以任意大，但**快照里没有的代码取不到**。`fin doctor` 的 `pool-data` 检查会列出“池子里有、快照里缺”的代码；新加标的要先用 `fin data ingest` 灌数据。`fin data fixture` 默认按所有策略池的并集生成。

## 策略 skill 的结构

`packages/strategies` 下每个子目录就是一个标准 skill，直接由人（或 agent）当作 skill 使用；**不放 `package.json`、`node_modules`、`src`**——它不是 npm 包，只是目录 + 一个可执行入口。`doctor` 会检查这些污染文件是否混入。

```ts
packages/strategies/s01-etf-momentum/
├── SKILL.md          何时用 / 一条命令 / 参数 / 禁止事项
├── strategy.yaml     id / version / cadence / risk / params(frozen|experiment)
├── universe.yaml     本策略私有候选池（不与其它策略共享）
├── strategy.ts       export default defineStrategy({ meta, select, build })
├── changelog.yaml    每次改参数或逻辑必须落一条
└── fixtures/         单测用的历史片段
```

CLI 用文件系统扫描 + 运行时 `import()` 加载 `strategy.ts`（共享原语来自 `@fin/core`，由根 `node_modules` 解析）。这带来两个约束：

- 策略文件里只能 `import` `@fin/core` 与 node 内置模块，不要引用 CLI 内部实现，否则回放与实盘会走岔；
- 若以后要用 `tsup` 打包 CLI，动态 import 需要改成构建期 glob 或静态注册，否则打包后找不到策略文件。

所有命令支持 `--json`：stdout 只有信封 JSON，日志走 stderr。

信封：

```ts
{ ok, command, runId, generatedAt, asOf, summary?, data, warnings[], errors[] }
```

退出码：`0` 成功、`1` 运行时错误、`2` 产物不合规、`3` 数据不足、`4` 用法错误。

## 三条纪律（都在代码里，不靠自觉）

1. **策略单是唯一交易入口。** `core/schema.ts` 里 `instructions` 缺字段、`qty` 与 `amount` 同时出现、出现「择机/关注/视情况/逢低/酌情」等词，直接拒绝。空仓也必须写 `note`。
2. **快照固化，回放不回查网络。** `data ingest` 把检索结果落成 `snapshots/<as-of>/bars.jsonl` + `meta.json`（含 provider、查询原文、digest）。`replay` 只读快照，且一律按 `as-of` 截断，杜绝前视偏差。
3. **实盘与回放同一代码路径。** 两者都调用 `lib/compose.ts` 的 `composeOrder`；没有独立的 backtest 实现，所以不存在「回测能跑、实盘不行」。

产物完整性：策略单 `hash = sha256(内容)`，`manifest.json` 记 `dataDigest + strategyVersion + paramsHash`。改动任一字段，`order validate` 会报「哈希不匹配」并退出 2（已实测）。

## 当前限制

- **快照是合成数据**（`provider: synthetic-fixture`），仅用于验证链路；真实数据要先用 `data ingest` 落库。
- 交易日历由基准指数日线反推，未覆盖未来时执行日按工作日估算（会告警，不含节假日）。
- 多策略共用一份 `config/risk.yaml` 的初始资金，但结算按策略各自独立虚拟账户；跨策略资金分配还没做。
- `replay` 的胜率、归因字段留空，需 `settle` + `review` 补齐。
- web 只是静止占位页（汇总表 + 净值曲线 canvas）。

## 下一步

1. 接真实数据：把每只 ETF 的检索结果存文件，`data ingest` 逐只入库，`data verify` 过了再回放。
2. 第二个策略：`fin strategy scaffold s02-...`，验一下「复制目录即新增」的成本。
3. 补 `review` 命令：读 `fills/<week>.json` 做归因，写 `review/<week>/<strategy>.json`，并强制 changelog 留痕。
