---
name: holdwell
version: 2.0.0
description: "holdwell 策略单工具的元技能，五件事都从这里进：①从可证伪假设出发造一个新策略（strategies/<id>-<slug>/ 五件套 + validate/dry build/12 周回放三重门禁）；②查询、改参数、改标的池、重跑门禁已有策略；③把回放结果上观测台画布并导出 3:4 视频；④做选股：建候选池 + 写筛选规则 + 出选股结果，并上独立的「选股盘面」看板（8091）导出 3:4 视频；⑤补行情数据、看 doctor 诊断。用户说“加一个策略 / 写个新信号 / 回测这个想法”走①；说“s03 现在什么参数 / 帮我调一下阈值 / 这只票为什么没选上”走②；说“上画布 / 看看卡片 / 导个视频 / 版式不对”走③；说“帮我选股 / 筛一批票 / 建个选股池 / 盘面 / treemap / 看哪只没过”走④；说“数据缺了 / doctor 报错 / 灌一批行情”走⑤。"
metadata:
  requires:
    bins: ["node", "python3"]
  workdir: "工作区根（含 .holdwell/holdwell.yaml）"
---

# holdwell

这个工具的全部能力都收敛成一条链：**假设 → 五件套 → 三重门禁 → 策略单 → 回放 → 画布**。手上有四类请求，先认清楚是哪一类，再只读那一份手册——不要通读全部 references，那是浪费上下文。

## 0. 先把 CLI 装上（幂等，先跑这一段）

```bash
node -v                                   # 必须 ≥ 22
holdwell --version                        # 已经有了就跳过安装
```

没装（或报 `command not found`）：

```bash
npm i -g @holdwell/cli
holdwell --version || npm i -g @holdwell/cli --registry=https://registry.npmjs.org
```

- 权限报错（`EACCES`）→ `npm i -g @holdwell/cli --prefix ~/.local`，再把 `~/.local/bin` 加进 PATH
- npm 报 404（包未发布或镜像同步延迟）→ 改用仓库源码安装：`git clone git@github.com:marrviin/holdwell.git /tmp/holdwell-src && cd /tmp/holdwell-src && corepack enable && pnpm install && pnpm --filter @holdwell/cli build && cd packages/cli && npm link`（装完 `holdwell --version` 验证；失败就全程用 `/tmp/holdwell-src/bin/holdwell`，并设 `HOLDWELL_BIN=/tmp/holdwell-src/bin/holdwell`）
- 国内镜像（npmmirror）同步有延迟，报 404 时加 `--registry=https://registry.npmjs.org` 再试，仍 404 才走上面仓库源码兜底

装完先自证一下：`holdwell doctor` 输出「全新工作区…这是正常起点」就说明装好了（这条不算失败）；只有 `command not found` 或 `node < 22` 才算没装好。

装好后**永远只用 `holdwell <group> <sub>`**，不要写 `./bin/holdwell` 或任何仓库路径——那是本仓库开发时才用的形式（开发时设 `HOLDWELL_BIN=./bin/holdwell`）。

## 用户的一句话怎么走（默认主流程）

典型开场：**「帮我创建一个投资策略，策略规则是 ETF 动量轮动，并回测两个月效果」**。这句话里已经给了信号类型和回测长度，剩下的是把它落成一条能过门禁的链——七步，跳一步就会断：

1. **先声明确认**（一句话，不要长篇）：池子候选（ETF 3–5 只，给一版让用户勾）、换仓频率（默认周日 21:00）、回测区间（两个月 ≈ 9 个 ISO 周）、基准（默认 `000300`）。用户点头再动手。
2. **定池子**：ETF 动量轮动就选宽基/行业 ETF，池子归本策略私有写进 `universe.yaml`，每只都要能说出为什么在池里。
3. **取数据**（用户不提供行情表，数据由 agent 自己取）：按 `references/data-acquire.md` 用金融数据检索能力逐只取日线 → 存 `data/raw/<code>.md` → `holdwell data ingest` → 基准单独取一份。**绝不编价格**。
4. **写五件套**：`strategy.yaml`（frozen/experiment 都给）、`strategy.ts`（`select` 排序、`build` 先卖后买，买方只给 `amount`）、`universe.yaml`、`SKILL.md`、`changelog.yaml`。细节见 `references/strategy-create.md` 第 3–5 节。
5. **三重门禁**：`bash <skill 目录>/scripts/check-strategy.sh <dir> <week> <as-of>`，或按 `strategy-create.md` 第 6 节手动跑 validate → dry build → 正式出单 → 12 周回放。
6. **回测用户要的长度**：说“两个月”就 `replay --from 2026-W40 --weeks 9 --snapshot <asOf>`，不要拿 12 周的数糊过去；报数时报这段的口径。
7. **上画布**：全量回放 → `report export --from-date <首日> --to-date <asOf>` → `holdwell dashboard`，附地址与卡片位置；要视频就点右上角「导出 3:4」。

## 新装用户不知道说什么，让他挑一句

| 用户说 | 会发生什么 | 他会看到 | 耗时 |
| --- | --- | --- | --- |
| 「帮我创建一个投资策略，规则是 ETF 动量轮动，回测两个月」 | 上面七步全走 | 1 张策略卡 + 回放四数 + 画布地址 | 10–20 分钟（取决于数据检索次数） |
| 「帮我装 holdwell，先看看观测台长什么样」 | 装 CLI → `holdwell dashboard` | `http://127.0.0.1:8090`，**空画布 + 建策略引导**（包里没有演示卡） | 30 秒 |
| 「先跑个能看的」 | `holdwell demo`（内置演示策略 + 合成行情，一条命令走完出单/9 周回放/导出） | 1 张卡 + 可直接 `holdwell dashboard` 看画布导出 | 1 分钟 |
| 「帮我选股：候选池是这几只 ETF，规则是 20 日动量 > 0 且成交额过 2 亿」 | 建 csv → 写 screen.yaml → `screen run` → `screen replay` → `pulse` | `http://127.0.0.1:8091` 的 treemap 盘面，可导 3:4 视频 | 5–10 分钟 |
| 「没有真实数据，要自己搭链路」 | `data fixture` → `scaffold`（池子改成快照里真有的代码）→ 后续每条命令加 `--allow-synthetic` | 1 张卡，所有数字带「合成、无投资含义」 | 5 分钟 |

三个容易被误解的点：`dashboard` 不带演示策略（空画布是正常的）；`data fixture` 之后默认拒绝（必须 `--allow-synthetic`）；8 张卡是画布硬上限。

## 你要做哪件事

| 用户这么说 | 走哪条 | 读哪份（读完照做） |
| --- | --- | --- |
| 加一个策略 / 写个新信号 / 回测这个想法 / 把 XX 做成策略 | 造新策略 | `references/strategy-create.md` |
| s03 现在什么参数 / 帮我调阈值 / 这只票为什么没选上 / 改下池子 / 重新验一遍 | 管已有策略 | `references/strategy-manage.md` |
| 上画布 / 看看卡片 / 导个 3:4 视频 / 时间轴不齐 / 卡片掉出画框 | 上画布与出片 | `references/board.md` |
| 帮我选股 / 筛一批票 / 建个选股池 / 看哪只没过规则 / 盘面 / 热力图 | 选股与盘面 | `references/screen.md` |
| 数据缺了 / 灌一批行情 / 某只票没数据 | 取行情数据 | `references/data-acquire.md` → `references/strategy-manage.md` 的「改标的池」 |

两件事落在同一句里（“加个策略然后上画布看”）就按顺序做两条，先跑完门禁再上画布。

## 共用口径（四条，任何一条走错都会白干）

1. **工作区先认准**：`holdwell doctor --json` 看 `data.workspace.scope`（`project` = `<项目>/.holdwell`、`global` = `~/.holdwell`、`legacy` = 旧仓库的 `packages/strategies`）。没有工作区先 `holdwell init .`（或 `--global`）。legacy 布局（旧仓库）下把文档里的 `strategies/` 读成 `packages/strategies/`。
2. **命令形式固定**：一律 `holdwell <group> <sub>`。加 `--json` 时 stdout **只有**信封 JSON，可以放心 `| jq`。退出码：`0` 成功、`1` 运行时错、`2` 产物不合规、`3` 数据不足、`4` 用法错——判断成败只看退出码，不要靠 grep 输出里的“✓”。
3. **单策略回放会冲掉画布**：`replay --strategy sXX` 只写这一个策略的产物，之后的 `report export` 会让 `cards.json` 只剩一张卡。要出片必须补一次不带 `--strategy` 的全量回放。
4. **`frozen` 不许在验证期内改**：想试新参数只能改 `params.experiment` 并单独回放；改 frozen 等于换了个没验证过的策略，历史策略单与回放全部失去可比性。
5. **没有真实行情就停下来问用户，不要默默用 fixture**：合成快照（`data fixture`）只能证明链路闭合，数字无投资含义，且选股/出单/结算/回放对它默认拒绝（要加 `--allow-synthetic` 才放行）。真实数据是唯一默认路径；只有用户明确说"先用假数据跑跑看"才允许 fixture，且后续所有产出都要向用户声明是合成验证。

另一个前提：策略产出的操盘动作**只能**落进策略单，代码里直接下单的写法一律不合法。

**holdwell 自己不接任何外部数据源**：CLI 不联网、技能不内置行情接口，所有行情都必须由宿主环境里的金融检索能力（豆包金融数据检索、WorkBuddy 腾讯自选股等）取回、落成 markdown、再 `data ingest`。左栏的上证指数卡也吃同一份快照——每次回放前要灌 `000001`（没有就回退基准 `000300`，两者都没有时卡片显示“指数数据缺失”）。

## 卡住了怎么读报错（每条都能自己救）

| 看到的提示 | 真实原因 | 下一步 |
| --- | --- | --- |
| `工作区还没初始化…先在项目目录跑 holdwell init .` | 当前目录没有 `.holdwell/holdwell.yaml`，scaffold 会把策略写到别处 | 先 `holdwell init .`，再 scaffold |
| `还没有快照：holdwell data ingest 灌真实行情` | 工作区没数据 | 按 `references/data-acquire.md` 取日线 → ingest（先取标的池，再取 `000001`） |
| `还没有策略：先 holdwell strategy scaffold…` | 空工作区 | 走 `references/strategy-create.md`；scaffold 只是骨架，信号要自己写 |
| `未知策略 "sXX"：当前还没有策略` | 目录没建或 id 打错 | `holdwell strategy list` 看真实 id；没有就先 scaffold |
| `池内 N/N 个代码在快照里没有数据…本轮必然 0 条指令` | 池子和快照对不上（常见于刚灌了一只票就想跑三只的池子） | 补齐其它代码，或先把池子改成快照里已有的；`doctor` 的 `pool-data` 同源告警 |
| `指数数据缺失：先 holdwell data ingest --code 000001…` | 快照里既没 `000001` 也没基准 `000300`，左栏卡片没有数据源 | 灌 `000001`（或基准），再 `report export`；画布不认识外部行情接口 |
| `没有可导出的回放结果，先执行 holdwell replay` | 没跑回放或回放失败 | `replay` 后再 `report export` |
| 画布一片空白 + 三步引导（说明画布是空的正常） | `cards.json` 里 `cards: []` | 按屏幕上的三步走：建策略 → 灌行情 → replay + export |

## 收尾（每次交付都要跑，两条都过才算完）

```bash
holdwell doctor            # 无新增告警；快照覆盖、池子缺口、目录五件套都在这查
holdwell strategy list     # 策略数与画布卡片数一致
```

交付时向用户说清四件事：做了什么、数字是多少（真实回放值，不是估计）、判定依据（证伪阈值 vs 实际）、下一步建议。上过画布就附 `holdwell dashboard` 的地址与这张卡在第几行第几列。

## 参考

- `references/strategy-create.md` — 造新策略的完整流程：行情从哪来、行情表格式、否决条件、假设卡、五件套、三重门禁、禁止项。
- `references/data-acquire.md` — 怎么用金融数据检索能力取日线、区间怎么定、三级校验、禁止编价格，以及**多条策略怎么共用一份快照**（按 as-of 存、按代码共享、不重复灌）。
- `references/strategy-manage.md` — 查/改已有策略：describe 看什么字段、改参数与改池子的步骤、重跑门禁。
- `references/board.md` — 上画布与导 3:4 视频：三步命令、三个会踩的点、四条验收。
- `references/screen.md` — 选股与选股盘面：候选池 csv、screen.yaml 的 12 个字段与算子、run/explain/replay、`pulse` 盘面（8091）、`--write-universe` 接进策略、六个会踩的坑。
- `references/api-contract.md` — `StrategyContext` / `Selection` / `DraftInstruction` 全字段、买入预算模板、校验会怎么拒你。
- `references/pitfalls.md` — 已踩过的坑清单（重复 K 线、ETF 无 OHLC、整数手、空单、日期越界）。
- `references/worked-example.md` — s01 从假设到代码的逐段拆解，套模板时照这个来。
