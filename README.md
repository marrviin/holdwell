# holdwell

投资策略的**策略单工厂**：每个策略是一个 skill，每周日晚上产出一张可执行的策略单；所有操盘动作只能通过这张单落地；任意 12 周回看用同一套引擎重放。

## 目录

```
.holdwell/         工作区（本仓库自己就是一份 project 工作区）
  holdwell.yaml     工作区标记，CLI 从 cwd 向上找它
  config/           风险口径、周期定义、休市日（标的池不在这里，见下）
  strategies/       策略 skill 目录（纯 skill，不是 workspace 包）
    s01-etf-momentum/  一个策略 = 一个 skill：SKILL.md / strategy.yaml / strategy.ts / changelog.yaml
  output/           产物：snapshots / universe / orders / fills / ledger / replay
packages/core/     类型与计算（schema / fill / metrics / calendar），零 IO
packages/cli/      操盘工具 `holdwell`，唯一写产物的对方
packages/web/      观测前端（读 report export 的 JSON）
skills/holdwell/   元技能：造/管策略 + 上画布出片，一个 SKILL.md 四个分流
```

策略、config、产物全在 `.holdwell/` 里，和用户装 CLI 后的形态完全一致——所以本仓库里跑出来的路径可以直接抄进任何文档。


## 开始使用（skill 优先）

大多数用户的入口是 **skill**，不是 CLI：把 `skills/holdwell/` 复制到 agent 的技能目录，之后的安装、建工作区、灌数据、造策略、上画布都由 agent 按 skill 引导完成。

```bash
git clone git@github.com:marrviin/holdwell.git && cd holdwell
mkdir -p ~/.claude/skills && cp -R skills/holdwell ~/.claude/skills/
```

然后对 agent 说「帮我装 holdwell」或「加一个策略」即可——skill 第 0 节会幂等地把 CLI 装好（npm 包未发布期间的兜底方式也写在里面），并按四类请求分流。

没有 agent 的用户直接装 CLI：`npm i -g @holdwell/cli`，随后 `holdwell init` 建工作区（见下节），命令清单见「命令」一节。

## 工作区（用户安装形态）

`holdwell` 从 cwd 向上找工作区，命中即停，三种作用域：

| 作用域 | 触发条件 | 目录 |
| --- | --- | --- |
| `project` | 任一上层有 `.holdwell/holdwell.yaml`，或有 `.git` / `package.json` | `<项目>/.holdwell/{config,strategies,data,output}` |
| `global` | 以上都没有（含 `cd ~` 后无项目标记） | `~/.holdwell/{config,strategies,data,output}` |
| `legacy` | 任一上层有 `pnpm-workspace.yaml` + `packages/strategies` | 仅旧克隆兼容：`config/`、`packages/strategies/`、`.output/`（本仓库已迁到 project，不再命中） |

```bash
npm i -g @holdwell/cli
holdwell init            # 当前项目 → .holdwell/；参数给目录则在该目录初始化
holdwell init --global   # 固定初始化 ~/.holdwell
```

`init` 幂等：已有文件不覆盖。工作区**不需要 `npm install`**：策略里的 `@holdwell/core` 由 CLI 加载时注入（发布版随包带 `dist/core.js`），保证策略与回放引擎共用同一份实现。`.gitignore` 只追加产物规则：`.holdwell/output/*/` 忽略全部子目录，再用 `!` 把 `orders` / `fills` / `ledger` / `review` 四条证据链捞回来——**不要整目录忽略 `.holdwell`**，否则策略和 config 会一起丢掉。

## 快速开始（本仓库开发/维护者）

```bash
corepack enable                 # 若没有全局 pnpm
pnpm install
./bin/holdwell doctor                # 自检
./bin/holdwell strategy validate     # 确认所有策略 skill 可加载

./bin/holdwell data fixture --as-of 2026-11-27 --days 75      # 合成快照（仅验证链路）
./bin/holdwell universe build --strategy s01 --as-of 2026-11-27
./bin/holdwell order build --strategy s01 --week 2026-W48 --as-of 2026-11-27
./bin/holdwell order validate --file .holdwell/output/orders/2026-W48/s01-etf-momentum.json
./bin/holdwell replay --weeks 12 --snapshot 2026-11-27
./bin/holdwell report export
./bin/holdwell dashboard               # http://127.0.0.1:8090
```

`./bin/holdwell` 会自己定位仓库根，可在任意目录调用。

## 命令

| 命令 | 作用 |
| --- | --- |
| `init [dir] [--global]` | 创建/补齐工作区（`.holdwell/` 或 `~/.holdwell`），生成 config 与空策略目录 |
| `data fixture` | 生成合成快照（provider=synthetic-fixture，仅供跑通链路） |
| `data ingest --file --code --as-of` | 单只入库：解析 markdown 表 → 按交易日去重 → 写快照 |
| `data ingest-batch --dir --as-of` | 批量入库：目录里文件名以 6 位代码开头（`510300.md`） |
| `data verify --as-of [--gap 0.12]` | 重复交易日、价格越界、覆盖度、单日跳空（疑似未复权）、基准口径差异 |
| `universe scan --file --as-of [--top] [--min-amount]` | 拿候选名单打分排序（流动性/波动/动量），产出建议池 JSON |
| `data list` | 快照清单 |
| `universe build` | 选标的留档，附 paramsHash 与信号理由 |
| `order build --strategy --week --as-of [--params frozen\|experiment] [--dry]` | 生成策略单 + manifest |
| `order validate --file` | 结构 / 纪律 / 哈希三重校验 |
| `order list --week` | 本周策略单清单 |
| `settle --week` | 按下一交易日开盘价成交，更新账本与净值 |
| `replay --weeks 12 [--from 2026-W37]` | 任意 12 周回放，与实盘共用 `composeOrder` |
| `report export` | 导出到 `.holdwell/output/export`；在本仓库开发时额外同步 `packages/web/public/data` 供 `vite dev` 读 |
| `holdwell dashboard` | 起前端观测台（默认 `127.0.0.1:8090`，运行时注入 `cards.json`） |
| `strategy list` | 扫描当前工作区的策略目录（`<工作区>/strategies/*`），列出 id / 版本 / 文件齐备情况 |
| `strategy validate` | 逐个真加载 `strategy.ts`，确认每个 skill 都能被执行 |
| `strategy describe --strategy` | 打印某个 skill 的目录、文件齐备情况与配置 |
| `strategy scaffold --id --sid --name` | 新建一个空 skill 骨架 |
| `doctor` | 环境与配置自检 |

合成快照（`data fixture`）只用于验证链路：`universe` / `order build` / `replay` / `settle` 对它**默认拒绝**，需显式加 `--allow-synthetic`；正式使用必须先 `data ingest` 灌真实行情。

## 当前策略

| 策略 | 机制 | 自有池 | 12 周（合成数据） | 结论 |
| --- | --- | --- | --- | --- |
| s01 ETF 动量轮动 | 宽池 + 流动性/波动率筛 → N 日动量排序 | 22 只 | −2.00% / MDD 2.65% | 待真实数据 |
| s02 均线超跌反转 | 偏离 N 日均线最深者买入，回归即卖 | 6 只高波动行业 | −0.21% / MDD 1.54% | 信号偏稀 |
| s03 量价突破 | 20 日新高 + 量能 1.5x 双条件 | 12 只活跃标的 | +0.03% / MDD 0.02%（仅 2 笔成交） | 未通过可执行性检验 |
| s04 配对相对强弱 | 5 个族内比相对强弱，持强者 | 10 只（5 对） | −0.54% / MDD 0.83% | 回撤可控，收益待验证 |

四条策略信号方向彼此独立（区间动量 / 均值回归 / 事件突破 / 族内价差），所以能同时回放并排比较；但**全部基于合成快照，数字没有投资含义**，判对错必须先灌真实行情。

## 五个数据缺口的处理方式

| 缺口 | 现状 | 对策 |
| --- | --- | --- |
| 批量取数 | 已解决 | `data ingest-batch`，一个目录一次入库 |
| 交易日历 | 部分解决 | 覆盖范围内以基准序列日期为准（权威）；覆盖外用 `config/calendar.yaml` 的 `holidays` 估算执行日/有效期（project 作用域即 `.holdwell/config/calendar.yaml`） |
| 复权 | 检测，不自动改价 | `data verify` 报单日跳空 > `--gap`（默认 12%）；正确做法是在检索时就取**前复权**序列，自动改价会让数字失真 |
| 全市场列表 | 半自动 | `universe scan` 给候选名单打分排序，人只需维护“候选清单”，选哪只交给数据和阈值 |
| 基准单独抓 | 已解决口径告警 | 基准仍在快照里（交易日历也靠它）；`data verify` 对比“基准当日收益 vs 池内中位数”，差 > 2pp 直接报口径可疑 |

## 造一个新策略

`skills/holdwell/` 是给 agent（或人）看的元技能。一个 `SKILL.md` 一个发布入口，四类请求按分流表进不同的 references——不这样切，用户问“s03 现在什么参数”会先被 232 行的造策略流程堵住。

```
skills/holdwell/
├── SKILL.md                     分流表 + 共用口径（工作区判定 / --json 信封 / 退出码 / 两条致命坑）
├── references/
│   ├── strategy-create.md       造新策略：否决条件 → 假设卡 → 五件套 → 三重门禁 → 禁止项
│   ├── strategy-manage.md       管已有策略：describe 看哪几个字段、改参数、改池子、重跑门禁
│   ├── board.md                 上画布与导 3:4 视频：三步命令、三个会踩的点、四条验收
│   ├── api-contract.md          ctx / Selection / DraftInstruction 全字段、校验拒绝原因表
│   ├── pitfalls.md              已踩过的坑清单
│   └── worked-example.md        s01 从假设到代码的完整拆解
└── scripts/check-strategy.sh    一键跑门禁
```

用法：

```bash
bash skills/holdwell/scripts/check-strategy.sh s02-vol-compress 2026-W48 2026-11-27
```

它按顺序检查目录形态（不许有 `package.json`/`src`/`node_modules`）→ 加载校验 → `--dry` 预演 → 正式出单并校验 → frozen/experiment 双版本 12 周回放 → 打印四个关键数。任一步失败退出码 2。

## 标的池归策略私有

每个 skill 的 `universe.yaml` 决定它能选哪些标的，**互不影响**。s01 用宽基+行业 8 只，s02 只用 6 只高波动行业——理由是反转策略要“偏离够大”，宽基日均波动太小、20 日偏离很难到 −2%，放进池子只会稀释候选。

池子与筛选的分工是刻意的：池子写“可交易范围”（s01 已放宽到 22 只），筛选写“这周买谁”（流动性、波动率、信号阈值都在 `select` 里）。人工只决定范围，不替策略做决定。

留档也跟上了：`.holdwell/output/universe/<asOf>/<策略>.json` 现在同时记录完整 `pool` 列表与 `poolDigest`，改池之后仍能证明“当时是在哪 22 只里选的”。

两条边界要清楚：

- `strategy.yaml` 里**不写** `universe:` 字段时就默认读本目录 `universe.yaml`；写了则按仓库根相对路径解析（一般不需要）。
- 池子可以任意大，但**快照里没有的代码取不到**。`holdwell doctor` 的 `pool-data` 检查会列出“池子里有、快照里缺”的代码；新加标的要先用 `holdwell data ingest` 灌数据。`holdwell data fixture` 默认按所有策略池的并集生成。

## 策略 skill 的结构

`.holdwell/strategies` 下每个子目录就是一个标准 skill，直接由人（或 agent）当作 skill 使用；**不放 `package.json`、`node_modules`、`src`**——它不是 npm 包，只是目录 + 一个可执行入口。`doctor` 会检查这些污染文件是否混入。

```ts
.holdwell/strategies/s01-etf-momentum/
├── SKILL.md          何时用 / 一条命令 / 参数 / 禁止事项
├── strategy.yaml     id / version / cadence / risk / params(frozen|experiment)
├── universe.yaml     本策略私有候选池（不与其它策略共享）
├── strategy.ts       export default defineStrategy({ meta, select, build })
├── changelog.yaml    每次改参数或逻辑必须落一条
└── fixtures/         单测用的历史片段
```

CLI 用文件系统扫描加载 `strategy.ts`：源码直跑时交给 tsx；发布版（纯 node）没有 TS 编译器，改用 esbuild 现场把策略及其本地依赖打成一段 ESM，并把 `@holdwell/core` 别名到随包的 `dist/core.js`。两条路径共用同一份 core 实现，所以策略跑出来的成交/指标口径与回放引擎一致。

- 策略文件里只能 `import` `@holdwell/core` 与 node 内置模块，不要引用 CLI 内部实现，否则回放与实盘会走岔；
- 别名是有意的：用户装不装 `@holdwell/core`、装哪个版本，都不影响运行时口径。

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
2. 第二个策略：`holdwell strategy scaffold s02-...`，验一下「复制目录即新增」的成本。
3. 补 `review` 命令：读 `fills/<week>.json` 做归因，写 `review/<week>/<strategy>.json`，并强制 changelog 留痕。

## 发布

`@holdwell/cli` 自带前端：web 构建产物落在 `packages/cli/dashboard/`，`holdwell dashboard` 运行时再把
`.holdwell/output/dashboard/cards.json`（`report export` 的副本）挂到 `/data/cards.json`，
所以数据不烤进产物，用户自己的回放结果能直接在画布上看到。

```bash
pnpm --filter @holdwell/web build      # 先出 dist
pnpm --filter @holdwell/cli build      # esbuild 打 dist/main.js + dist/core.js，复制 dashboard/（不含示例数据）
cd packages/cli && npm pack --dry-run  # 核实清单（dist / dashboard）
npm publish --access public
```

装好之后：

```bash
npm i -g @holdwell/cli
holdwell dashboard --port 8090        # 没跑过回放也能开：页面提示先建策略，不塞演示数据
holdwell dashboard --cards ./my-cards.json
```

- `dist/main.js`（约 480KB，含 `yaml`、`zod`）+ `dist/core.js`（策略运行时，约 135KB）；运行时唯一外部依赖是 `esbuild`（按需编译用户策略）
- `@holdwell/core` 保持 `private` 不发布：它只作为引擎的一部分随 CLI 走，用户策略通过别名拿到同一份实现。单独发布会多出一个"用户装错版本、口径分叉"的失败面。
- 导出 3:4 视频仍需支持 WebCodecs 的 Chrome（否则回退 WebM）
