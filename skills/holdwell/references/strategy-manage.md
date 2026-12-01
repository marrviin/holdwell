# 管已有策略

**不要为查询类请求重跑回放或改文件。** 大部分问题用下面几条命令回答完就够了，字段名按实际输出写死，别凭记忆复述参数。

| 想问什么 | 跑这条 | 输出里看哪里 |
| --- | --- | --- |
| 有哪些策略、五件套齐不齐 | `holdwell strategy list --json` | `data` 是**数组**（不是对象），每项 `dir` / `id` / `name` / `version` / `files`（`skill`/`config`/`code`/`changelog`/`universe` 五个布尔） |
| 这个策略现在什么参数 | `holdwell strategy describe --strategy s03 --json` | `data.yaml.params.frozen`、`data.yaml.params.experiment`、`data.yaml.risk`、`data.yaml.cadence` |
| 它的标的池有哪些票 | 同上，但 describe **不返回**池子 | 读 `data.dir` 目录下的 `universe.yaml` |
| 它最近跑成什么样 | `holdwell replay --strategy s03 --from 2026-W37 --weeks 12 --snapshot 2026-11-30 --json` | `data.summaries[]` 里该策略那项的 `totalReturn` / `maxDrawdown` / `avgDeployedPct` / `orders` / `fills`；已有结果也可直接读 `<工作区>/output/replay/<runId>/summary.json`（project 作用域即 `.holdwell/output/replay/...`） |
| 结构有没有坏 | `holdwell strategy validate --strategy s03` | 退出码 0 = 合规，2 = 有不合规项；文案会给出具体文件与原因 |

## 改参数（最常见的请求）

1. **只改 `params.experiment`**。`frozen` 在验证期内不动——改 frozen 等于换了一个没验证过的策略，历史回放与策略单全部失去可比性。
2. 改完先单策略回放，看它有没有比 frozen 好：
   ```bash
   holdwell replay --strategy s03 --from 2026-W37 --weeks 12 --snapshot 2026-11-30 --params experiment
   ```
3. 结论是“更好”，也别直接搬进 frozen：另开一段 12 周验证期，把数字写进 `changelog.yaml`，再转正。
4. **单策略回放会覆盖 `<工作区>/output/replay`**，之后的 `report export` 会让 `cards.json` 只剩一张卡。要让画布恢复成 8 张，必须补一次全量回放（见 `references/board.md`）。

## 改标的池

- 池子是本策略私有的 `universe.yaml`；加代码后**先灌数据**，否则回放会把它当成“无数据”淘汰：`holdwell data ingest --code <代码> --as-of <日期> --file <行情表.md>`。
- 灌完用 `holdwell doctor --json` 找 `pool-data` 条目确认缺口清零，再跑单策略回放验证信号还成立。
- 不要在 `strategy.yaml` 里引用别的策略的池——池子共享会让“谁选得好”无法归因。

## 重跑门禁

改完 `strategy.ts`、`strategy.yaml`、`universe.yaml` 中任何一个，都要重走一遍 `references/strategy-create.md` 第 6 节的三重门禁（`bash ~/.claude/skills/holdwell/scripts/check-strategy.sh <策略目录> <week> <as-of>`，skill 装在别处就换对应路径），不能只跑 `validate`。

## 什么时候该建新策略

用户说要“加一个更像 X 的策略”，先按 `references/strategy-create.md` 第 0 节做三条否决判断；差在参数或周期上的，一律走 `experiment`，不开新目录。
