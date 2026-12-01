# holdwell

投资策略的**策略单工厂**：每个策略是一个 skill，每周日晚上产出一张可执行的策略单；所有操盘动作只能通过这张单落地；任意 12 周回看用同一套引擎重放。

三条设计底线，都写死在代码里而不是靠自觉：

1. **策略单是唯一交易入口**——缺字段、qty/amount 同时出现、出现「择机/关注/视情况」等词，schema 直接拒绝。
2. **快照固化，回放不回查网络**——检索结果落成带 digest 的快照，回放按 as-of 截断，杜绝前视偏差。
3. **实盘与回放同一代码路径**——都走 `composeOrder`，不存在「回测能跑、实盘不行」。

## 快速开始（skill 优先）

大多数用户的入口是 **skill**，不是 CLI：装好 skill 后，安装 CLI、建工作区、灌数据、造策略、上画布全部由 agent 按 skill 引导完成。

```bash
git clone git@github.com:marrviin/holdwell.git
mkdir -p ~/.claude/skills && cp -R holdwell/skills/holdwell ~/.claude/skills/
```

然后对 agent（Claude Code 等）说：

- 「帮我装 holdwell」→ 按 skill 第 0 节装 CLI（npm 上就是 `@holdwell/cli`）、init 工作区、自检
- 「加一个策略，20 日动量取前 1」→ 走造策略分流：假设卡 → 五件套 → 三重门禁
- 「s03 现在什么参数 / 这只票为什么没选上」→ 走管策略分流
- 「上画布 / 导个视频」→ 走画布分流
- 「数据缺了 / 灌一批行情」→ 走数据分流

**数据环节 agent 必须先问你要真实行情**（检索日 K、取前复权、落 markdown 文件后 ingest），只有你明确同意才允许用合成数据验链路——CLI 对合成快照默认拒绝出单/回放，防止假数字悄悄混进决策。

不用 agent 也可以：`npm i -g @holdwell/cli`，然后照下面「命令」一节手动走。要求 node ≥ 22。

## 工作区

`holdwell` 从 cwd 向上找工作区，命中即停：

| 作用域 | 触发条件 | 目录 |
| --- | --- | --- |
| `project` | 任一上层有 `.holdwell/holdwell.yaml`，或有 `.git` / `package.json` | `<项目>/.holdwell/{config,strategies,data,output}` |
| `global` | 以上都没有 | `~/.holdwell/{config,strategies,data,output}` |
| `legacy` | 任一上层有 `pnpm-workspace.yaml` + `packages/strategies` | 旧仓库布局兼容 |

```bash
holdwell init            # 当前项目 → .holdwell/（幂等，已有文件不覆盖）
holdwell init --global   # 固定初始化 ~/.holdwell
```

工作区**不需要 `npm install`**：策略里的 `@holdwell/core` 由 CLI 加载时注入（发布版随包带 `dist/core.js`），策略与回放引擎永远共用同一份实现。gitignore 规则由 `init` 自动追加：`output/` 里可重建的不入库，`orders` / `fills` / `ledger` / `review` 四条证据链入库——**不要整目录忽略 `.holdwell`**，否则策略和 config 会一起丢掉。

## 行情数据

数据由 agent 侧检索、CLI 固化，**CLI 本身不联网**：

```
检索日 K 线（东财/新浪行情页或行情 MCP，取前复权）
→ 每只标的一个 markdown 文件（510300.md），表头认「交易日期/开盘/最高/最低/收盘/成交量/成交额」等别名
→ holdwell data ingest --code 510300 --file 510300.md     （或 ingest-batch --dir 整目录）
→ holdwell data verify --as-of 2026-11-27                 （重复交易日/越界/跳空检测）
```

检索时取**前复权**序列；`data verify` 用单日跳空 > 12% 兜底检测未复权。交易日历以基准序列为准，未覆盖的未来日期按工作日估算（可用 `config/calendar.yaml` 补休市日）。快照 meta 记录 provider、查询原文与 digest，任何回放数字都能追溯。

合成数据（`data fixture`）只用于验证链路，`universe` / `order build` / `replay` / `settle` 对它**默认拒绝**，需显式 `--allow-synthetic`。

## 命令

| 命令 | 作用 |
| --- | --- |
| `init [dir] [--global]` | 创建/补齐工作区，生成 config 与空策略目录 |
| `data fixture` | 合成快照（仅验链路，后续命令需 `--allow-synthetic`） |
| `data ingest --file --code --as-of` | 单只入库：解析 markdown 表 → 按交易日去重 → 写快照 |
| `data ingest-batch --dir --as-of` | 批量入库：目录里文件名以 6 位代码开头 |
| `data verify --as-of [--gap 0.12]` | 重复交易日、价格越界、覆盖度、单日跳空、基准口径 |
| `data list` | 快照清单 |
| `universe scan --file --as-of` | 候选名单打分排序（流动性/波动/动量），产出建议池 |
| `universe build --strategy --as-of` | 选标的留档，附 paramsHash 与信号理由 |
| `order build --strategy --week --as-of [--dry]` | 生成策略单 + manifest |
| `order validate --file` | 结构 / 纪律 / 哈希三重校验 |
| `order list --week` | 本周策略单清单 |
| `settle --week` | 按下一交易日开盘价成交，更新账本与净值 |
| `replay --weeks 12 [--from]` | 12 周回放，与实盘共用 `composeOrder` |
| `report export` | 导出到 `output/export`，dashboard 读这里的 JSON |
| `dashboard [--port 8090]` | 起观测台；卡片数据热更新，export 后刷新即可 |
| `strategy list / validate / describe / scaffold` | 策略 skill 的扫描 / 真加载校验 / 查看 / 骨架 |
| `doctor` | 环境与配置自检 |

所有命令支持 `--json`（stdout 只有信封 JSON，日志走 stderr）。退出码：`0` 成功、`1` 运行时错误、`2` 产物不合规、`3` 数据不足、`4` 用法错误。

每周操盘循环：周日晚上 `universe build` → `order build` → `order validate`；收盘后 `settle --week`；随时 `replay` 回看。

## 策略 skill

`.holdwell/strategies` 下每个子目录是一个策略 skill，**不是 npm 包**（不许有 `package.json`/`node_modules`/`src`）：

```
s01-etf-momentum/
├── SKILL.md          何时用 / 一条命令 / 参数 / 禁止事项
├── strategy.yaml     id / version / cadence / risk / params(frozen|experiment)
├── universe.yaml     本策略私有候选池（不与其它策略共享）
├── strategy.ts       export default defineStrategy({ meta, select, build })
├── changelog.yaml    每次改参数或逻辑必须落一条
└── fixtures/         单测用的历史片段
```

- 池子归策略私有：`universe.yaml` 写「可交易范围」，`select` 里的阈值写「这周买谁」，人工只定范围不做决定。
- 策略只能 `import` `@holdwell/core` 与 node 内置模块；core 由 CLI 运行时别名注入，用户装什么版本都不影响口径。
- `frozen` 参数在验证期内不许改；试新参数走 `params.experiment` 单独回放。

新策略必须过三重门禁才能交付：`strategy validate`（真加载）→ `order build --dry`（预演）→ 12 周回放（frozen + experiment 对照）。一键跑：

```bash
bash ~/.claude/skills/holdwell/scripts/check-strategy.sh <策略目录> <week> <as-of>
```

写新策略的完整手册在 `skills/holdwell/references/`：strategy-create（假设卡 → 五件套 → 门禁）、api-contract（ctx/Selection/DraftInstruction 全字段）、worked-example（s01 逐段拆解）、pitfalls（已踩过的坑）、strategy-manage（改参数/改池子）、board（画布与 3:4 视频导出）。

## 当前策略

8 个策略信号方向彼此独立（区间动量 / 均值回归 / 事件突破 / 族内价差 / 波动压缩 / 均线趋势 / 月末效应 / 缩量），可同池并行回放对比。**下表全部基于合成快照，数字没有投资含义**：

| 策略 | 机制 | 12 周（合成） |
| --- | --- | --- |
| s01 ETF 动量轮动 | 宽池 22 只，流动性/波动率筛 → 20 日动量取前 1 | −2.00% / MDD 2.65% |
| s02 均线超跌反转 | 偏离 N 日均线最深者买入，回归即卖 | −0.21% / MDD 1.54% |
| s03 量价突破 | 20 日新高 + 量能 1.5x 双条件 | +0.03% / MDD 0.02%（2 笔成交，未过可执行性） |
| s04 配对相对强弱 | 5 个族内比相对强弱，持强者 | −0.54% / MDD 0.83% |
| s05 波动压缩 | 波动率收敛后押方向 | +0.71% / MDD 0.87% |
| s06 均线趋势 | 多均线多头排列跟随 | +0.75% / MDD 2.10% |
| s07 月末效应 | 月末窗口的季节性 | −0.89% / MDD 1.28% |
| s08 缩量探底 | 缩量后的超跌反弹 | −1.82% / MDD 1.98% |

判对错必须先灌真实行情。

## 本仓库开发

本仓库自己就是一份 project 工作区（`.holdwell/`），与用户装 CLI 后的形态完全一致。

```bash
corepack enable && pnpm install
./bin/holdwell doctor            # 自检（工作区按 cwd 解析，与发布版一致）
pnpm typecheck && pnpm test
./bin/holdwell strategy validate
```

仓库布局：`packages/core`（类型与计算，零 IO）· `packages/cli`（操盘工具）· `packages/web`（观测前端，构建产物随 CLI 分发）· `skills/holdwell`（agent 元技能）· `.holdwell/`（工作区与策略）。

## 发布

```bash
pnpm --filter @holdwell/cli build      # 先构建 web，再 esbuild 出 dist/main.js + dist/core.js，复制 dashboard/
cd packages/cli
npm pack --dry-run                     # 核实清单（dist / dashboard，不含示例数据）
npm publish --access public --registry=https://registry.npmjs.org
```

- `@holdwell/core` 保持 `private` 不单独发布，避免「用户装错版本、口径分叉」。
- `dashboard` 支持导出 3:4 视频（1080×1440，需支持 WebCodecs 的 Chrome，否则回退 WebM）。
- 版本变更记得同步 bump `packages/cli/package.json`。

## 当前限制

- 交易日历未覆盖未来时，执行日按工作日估算（会告警）。
- 多策略共用 `config/risk.yaml` 的初始资金，但结算按策略各自独立虚拟账户；跨策略资金分配未做。
- 回放的胜率/归因字段留空，需 `settle` + `review` 补齐。
