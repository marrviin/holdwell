---
name: holdwell
version: 2.0.0
description: "holdwell 策略单工具的元技能，四件事都从这里进：①从可证伪假设出发造一个新策略（strategies/<id>-<slug>/ 五件套 + validate/dry build/12 周回放三重门禁）；②查询、改参数、改标的池、重跑门禁已有策略；③把回放结果上观测台画布并导出 3:4 视频；④补行情数据、看 doctor 诊断。用户说“加一个策略 / 写个新信号 / 回测这个想法”走①；说“s03 现在什么参数 / 帮我调一下阈值 / 这只票为什么没选上”走②；说“上画布 / 看看卡片 / 导个视频 / 版式不对”走③；说“数据缺了 / doctor 报错 / 灌一批行情”走④。"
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

装好后**永远只用 `holdwell <group> <sub>`**，不要写 `./bin/holdwell` 或任何仓库路径——那是本仓库开发时才用的形式（开发时设 `HOLDWELL_BIN=./bin/holdwell`）。

## 你要做哪件事

| 用户这么说 | 走哪条 | 读哪份（读完照做） |
| --- | --- | --- |
| 加一个策略 / 写个新信号 / 回测这个想法 / 把 XX 做成策略 | 造新策略 | `references/strategy-create.md` |
| s03 现在什么参数 / 帮我调阈值 / 这只票为什么没选上 / 改下池子 / 重新验一遍 | 管已有策略 | `references/strategy-manage.md` |
| 上画布 / 看看卡片 / 导个 3:4 视频 / 时间轴不齐 / 卡片掉出画框 | 上画布与出片 | `references/board.md` |
| 数据缺了 / doctor 报错 / 灌一批行情 | 数据与诊断 | `references/strategy-create.md` 的「行情从哪来」→「行情表格式」→ `references/strategy-manage.md` 的「改标的池」→ 本文末「收尾」 |

两件事落在同一句里（“加个策略然后上画布看”）就按顺序做两条，先跑完门禁再上画布。

## 共用口径（四条，任何一条走错都会白干）

1. **工作区先认准**：`holdwell doctor --json` 看 `data.workspace.scope`（`project` = `<项目>/.holdwell`、`global` = `~/.holdwell`、`legacy` = 旧仓库的 `packages/strategies`）。没有工作区先 `holdwell init .`（或 `--global`）。legacy 布局（旧仓库）下把文档里的 `strategies/` 读成 `packages/strategies/`。
2. **命令形式固定**：一律 `holdwell <group> <sub>`。加 `--json` 时 stdout **只有**信封 JSON，可以放心 `| jq`。退出码：`0` 成功、`1` 运行时错、`2` 产物不合规、`3` 数据不足、`4` 用法错——判断成败只看退出码，不要靠 grep 输出里的“✓”。
3. **单策略回放会冲掉画布**：`replay --strategy sXX` 只写这一个策略的产物，之后的 `report export` 会让 `cards.json` 只剩一张卡。要出片必须补一次不带 `--strategy` 的全量回放。
4. **`frozen` 不许在验证期内改**：想试新参数只能改 `params.experiment` 并单独回放；改 frozen 等于换了个没验证过的策略，历史策略单与回放全部失去可比性。
5. **没有真实行情就停下来问用户，不要默默用 fixture**：合成快照（`data fixture`）只能证明链路闭合，数字无投资含义，且选股/出单/结算/回放对它默认拒绝（要加 `--allow-synthetic` 才放行）。真实数据是唯一默认路径；只有用户明确说"先用假数据跑跑看"才允许 fixture，且后续所有产出都要向用户声明是合成验证。

另一个前提：策略产出的操盘动作**只能**落进策略单，代码里直接下单的写法一律不合法。

## 收尾（每次交付都要跑，两条都过才算完）

```bash
holdwell doctor            # 无新增告警；快照覆盖、池子缺口、目录五件套都在这查
holdwell strategy list     # 策略数与画布卡片数一致
```

交付时向用户说清四件事：做了什么、数字是多少（真实回放值，不是估计）、判定依据（证伪阈值 vs 实际）、下一步建议。上过画布就附 `holdwell dashboard` 的地址与这张卡在第几行第几列。

## 参考

- `references/strategy-create.md` — 造新策略的完整流程：行情从哪来、行情表格式、否决条件、假设卡、五件套、三重门禁、禁止项。
- `references/strategy-manage.md` — 查/改已有策略：describe 看什么字段、改参数与改池子的步骤、重跑门禁。
- `references/board.md` — 上画布与导 3:4 视频：三步命令、三个会踩的点、四条验收。
- `references/api-contract.md` — `StrategyContext` / `Selection` / `DraftInstruction` 全字段、买入预算模板、校验会怎么拒你。
- `references/pitfalls.md` — 已踩过的坑清单（重复 K 线、ETF 无 OHLC、整数手、空单、日期越界）。
- `references/worked-example.md` — s01 从假设到代码的逐段拆解，套模板时照这个来。
