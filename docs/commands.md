# 命令参考

所有命令支持 `--json`：stdout 只有信封 JSON（`{ ok, command, runId, generatedAt, asOf, summary?, data, warnings[], errors[] }`），日志走 stderr。退出码：`0` 成功、`1` 运行时错误、`2` 产物不合规、`3` 数据不足、`4` 用法错误。

## 工作区

| 命令 | 作用 |
| --- | --- |
| `init [dir] [--global]` | 创建/补齐工作区（`.holdwell/` 或 `~/.holdwell`），幂等，生成 config 与空策略目录 |
| `doctor` | 环境与配置自检：快照覆盖、池子缺口、五件套齐备 |

工作区按 cwd 向上查找：任一上层有 `.holdwell/holdwell.yaml`（或有 `.git`/`package.json`）→ project 作用域 `<项目>/.holdwell/`；都没有 → global 作用域 `~/.holdwell/`。旧仓库布局（`pnpm-workspace.yaml` + `packages/strategies`）兼容为 legacy 作用域。

`init` 自动追加 gitignore 规则：`output/` 可重建的不入库，`orders`/`fills`/`ledger`/`review` 四条证据链入库。**不要整目录忽略 `.holdwell`**，否则策略和 config 会一起丢掉。

## 数据

| 命令 | 作用 |
| --- | --- |
| `data fixture --as-of --days [--seed]` | 生成合成快照（仅验链路；后续命令需 `--allow-synthetic`） |
| `data ingest --file --code --as-of [--name]` | 单只入库：解析 markdown 表 → 按交易日去重 → 写快照 |
| `data ingest-batch --dir --as-of` | 批量入库：目录里文件名以 6 位代码开头（`510300.md`） |
| `data verify --as-of [--gap 0.12]` | 重复交易日、价格越界、覆盖度、单日跳空（疑似未复权）、基准口径差异 |
| `data list` | 快照清单 |

行情表格式：markdown 表格，一行一个交易日，表头认「交易日期/日期」「开盘价/今开」「最高」「最低」「收盘价/当日收盘价/最新价/股价」「成交量」「成交额」等别名；只有日期 + 收盘价是必需的；数字可带单位（`1.2亿` / `8,120万`）。检索时取**前复权**序列。

## 选股与出单

| 命令 | 作用 |
| --- | --- |
| `universe scan --file --as-of [--top] [--min-amount]` | 候选名单打分排序（流动性/波动/动量），产出建议池 JSON |
| `universe build --strategy --as-of` | 选标的留档，附 paramsHash 与信号理由 |
| `order build --strategy --week --as-of [--params frozen\|experiment] [--dry]` | 生成策略单 + manifest |
| `order validate --file` | 结构 / 纪律 / 哈希三重校验 |
| `order list --week` | 本周策略单清单 |

## 结算与回放

| 命令 | 作用 |
| --- | --- |
| `settle --week` | 按下一交易日开盘价成交，更新账本与净值 |
| `replay --weeks 12 [--from 2026-W37] [--strategy] [--params]` | 12 周回放，与实盘共用 `composeOrder`；单策略回放会冲掉画布，出片前补一次全量回放 |
| `report export [--from-date] [--to-date]` | 导出到 `output/export`，dashboard 读这里的 JSON |

## 观测台

| 命令 | 作用 |
| --- | --- |
| `dashboard [--port 8090] [--dir] [--cards]` | 起观测台；卡片数据每次请求现解析，`report export` 后刷新浏览器即可，无需重启 |
| `dashboard` 页内「导出 3:4」 | 1080×1440 mp4（需支持 WebCodecs 的 Chrome，否则回退 WebM） |

## 策略管理

| 命令 | 作用 |
| --- | --- |
| `strategy list` | 扫描策略目录，列出 id / 版本 / 文件齐备情况 |
| `strategy validate [--strategy]` | 逐个真加载 `strategy.ts` |
| `strategy describe --strategy` | 打印某个 skill 的目录、文件齐备情况与配置 |
| `strategy scaffold --id --sid --name` | 新建一个空 skill 骨架 |

## 合成数据门禁

`universe` / `order build` / `replay` / `settle` 对 `provider=synthetic-fixture` 的快照**默认拒绝**（退出码 3），需显式加 `--allow-synthetic`。合成快照上的任何数字都只证明链路闭合，没有投资含义——正式使用必须先 `data ingest` 灌真实行情。
