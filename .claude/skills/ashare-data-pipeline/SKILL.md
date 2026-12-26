---
name: ashare-data-pipeline
description: A 股全市场本地量化数据管道（tushare 15000 档 + 新浪价量）。当需要抓取/更新 A 股行情、复权因子、估值市值、官方涨跌停、涨跌停明细、财报、分红、股东、指数、行业分类、融资融券、北向资金，或构建/重建本地清洗层、排查数据缺口与脏点时使用。覆盖两库分层（raw 采集层 / clean 派生层）、按日与按票两种取数形态、断点续跑与日更周更 SOP。
---

# A 股本地量化数据管道

## 一句话结构

```
~/.holdwell/data/ashare_raw.db     采集层：tushare / 新浪原样落库，只增不改（可回溯一切原始值）
~/.holdwell/data/ashare_clean.db   派生层：统一主键/单位、复权、官方涨跌停、PIT、质量标记，可随时 DROP 重建
~/.holdwell/config/ashare.yaml     连接配置（token / 中转地址 / 节流 / 路径）
```

两层铁律：**raw 只写不改，clean 只读 raw**。任何清洗逻辑变化都只重建 clean，绝不回写 raw；raw 出问题只有两种修法——重拉该单元，或在 clean 里加修复标记（`clean_fix_log` 留痕）。

## 主源分工（实测结论，别改）

| 数据 | 主源 | 理由 |
|---|---|---|
| 日线 OHLCV / 成交额 | **新浪**（`akshare.stock_zh_a_hist_sina`） | 全历史一次到手，4.5 只/s，5,929 只约 25 min；已与腾讯/同花顺/Wind 对账（12 万行 0.197% 差异，集中在 2001 年前） |
| 复权因子 / 估值市值 / 官方涨跌停 / 涨跌停明细 / ST / 财报 / 分红 / 股东 / 指数 / 行业 | **tushare 15000 档** | 官方口径，字段全，`stk_limit` 与 `limit_list_d` 让涨跌停判定从「算容差」变成「对账」 |
| 分钟线 / 逐笔 | 暂不做 | 体量与积分都不划算 |

tushare 价格（`daily`）只保留为抽查作业（`daily_quote`，默认 disabled）：按交易日拉 16 s/日 × 8,600 日 ≈ 38 h，比新浪贵 25 倍。

## 环境

- Python：`~/.holdwell/.venv/bin/python`（3.12，已装 tushare / akshare / pandas / pyyaml）
- 配置：`~/.holdwell/config/ashare.yaml`（token、中转 URL、0.75 s 节流）
- 脚本：本 Skill 的 `scripts/`，作业清单一律改 `scripts/jobs.yaml`

## 常用命令

```bash
S=~/github/financial/.claude/skills/ashare-data-pipeline/scripts
PY=~/.holdwell/.venv/bin/python

$PY $S/ashare.py init                 # 建库 + 状态表（只在首跑/换机器时用）
$PY $S/ashare.py jobs                 # 看作业清单与分组
$PY $S/ashare.py expire               # token 剩余时间
$PY $S/ashare.py status               # 每张表行数、日期跨度、采集单元完成度、失败样例

$PY $S/ashare.py fetch --group dim        # 维度：日历/证券/改名/指数基础
$PY $S/ashare.py fetch --group price      # 官方涨跌停/复权因子/涨跌停明细/停复牌
$PY $S/ashare.py fetch --group fin        # 财报三表+指标+快报+预告+分红
$PY $S/ashare.py fetch --group holder     # 股东户数/十大股东/十大流通股东/解禁
$PY $S/ashare.py fetch --group index      # 指数日线/指数估值/指数权重
$PY $S/ashare.py fetch --group valuation  # daily_basic（估值/市值/换手）
$PY $S/ashare.py fetch --group money      # 北向/两融/个股资金流
$PY $S/ashare.py fetch --group ext        # 申万行业分类与成分

$PY $S/ashare.py fetch --job stk_limit    # 单作业原地续跑（断了就重跑这条）
$PY $S/ashare.py fetch --job stk_limit --limit 50   # 只跑 50 个采集单元，试探吞吐
$PY $S/ashare.py reset --job stk_limit    # 清采集状态以重拉（不动已有数据）

$PY $S/sina_price.py                  # 新浪全历史价量（续跑）
$PY $S/sina_price.py --today          # 只补最近 3 根（日更）
$PY $S/sina_price.py --codes 600519,000001
$PY $S/sina_price.py --retry-fail

$PY $S/clean_build.py --rebuild       # 清洗层全量重建
$PY $S/clean_build.py --only dim      # 只重建某一层（dim / fact_daily / other / fin）
bash $S/run_queue.sh                  # 全量顺序跑（单线程，断点续跑）
```

## 取数形态：三种，别用错

| 形态 | 适用 | 实测 |
|---|---|---|
| `static` | 维度表、一次拉完就能全量 | `trade_cal` 13.5k 行 38 s；`stock_basic` 3 次 1.4 min；`namechange` 14.3k 行 68 s |
| `by_date` | 每日一行、按交易日切片 | `limit_list_d` 0.4 s/日；`stk_limit` 3.5 s/日；`daily_basic` 5.5 s（2005）→45 s（2026） |
| `by_stock` | 单票全历史、有 `ts_code` 维度 | `adj_factor` 2–4 s/票；`fin_*` 0.6–0.7 s/票；`index_weight` 1.1 s/指数 |

同样数据两种形态差几十倍：`stk_limit` 按票全历史约 4 h，按日约 8.4 h；`daily_basic` 按票反而更慢（单日请求能一次拿全市场）。**选形态前先跑 `--limit 20` 量一下。**

## 限速与重试（三层）

| 层 | 机制 | 默认值 |
|---|---|---|
| 1 | 固定最小间隔 `throttle`，每次请求前补齐 | 0.75 s（中转方硬要求） |
| 2 | 每分钟请求上限 `max_per_min`，超了自动停到下一分钟 | 180 次/分 |
| 3 | 命中限频报错时指数退避：20→40→60→90 s，最多 8 次 | `retry: 8` |

- 报错分流：命中「超过访问频率/rate limit/too many」→ 退避重试；命中「参数/fields/不能为空/无效/权限/积分」→ **立即失败不重试**（重试解决不了字段拼错）
- 临时被限流：`--throttle 1.5` 把间隔调大，或改配置 `tushare.throttle`
- 每跑完一个作业会打印 `请求 N 次，退避 M 次`；`M` 长期 > 0 说明该调大间隔
- **实际瓶颈不是限速而是单次响应体积**：`stk_limit` 单票全历史 ~8 s、`daily_basic` 单日 ~45 s，都是数据量决定的；正常请求速率只有 4–7 次/分钟，远低于三层上限
- 新浪侧（`sina_price.py`）默认不限速，实测 4.7 只/s；被限时加 `--delay 0.2`

## 进程守护（跑全量必看）

队列不是"起一次就撒手"，而是挂了能自己爬起来：

| 层 | 做法 |
|---|---|
| 脱离终端 | `nohup bash run_queue.sh &` —— 关终端/会话结束不收到 SIGHUP |
| 防休眠 | `pmset` 里 `sleep 0`（不合盖不睡）；合盖会暂停但不丢数据 |
| 崩溃自愈 | LaunchAgent `com.holdwell.asharequeue` 每 10 分钟跑 `~/.holdwell/bin/ensure_queue.sh`，发现没在跑就拉起来；`RunAtLoad` 让开机后也自动恢复 |
| 断点续跑 | 状态在 `ingest_state`（`pending/ok/fail`），重跑只补没完成的单元 |
| 防空转 | 跑完写 `~/.holdwell/data/.queue.done_YYYYMMDD`，当天不再被拉起；要重跑 `rm` 掉 |

排查：`launchctl print gui/$(id -u)/com.holdwell.asharequeue`、`~/.holdwell/data/logs/watchdog.log`、`pgrep -fl run_queue.sh`。

## 更新 SOP

**日更（收盘后，约 3–5 min）**
```bash
$PY $S/sina_price.py --today                  # 价量补最新
$PY $S/ashare.py fetch --group price --limit 5   # 涨跌停/复权/明细续跑（自动只补缺口日期）
$PY $S/ashare.py fetch --job daily_basic --limit 2
$PY $S/clean_build.py --rebuild               # 重建派生层（19M 行约 5–10 min）
```

**周更**：同上，去掉 `--limit`，另加 `--group fin --group holder --group index`（财报/股东按季变，权重按月变，都靠状态机自动跳已完成的单元）。

**月更/体检**：`ashare.py status` 看单元完成度与失败样例；`--group money`（资金流只做近 2 年）；必要时 `reset --job X` 重拉。

**全量重建**：只有 token 换档、口径变更、raw 大面积缺行时才做，`bash run_queue.sh` 从头跑（已有单元自动跳过）。步骤顺序：①新浪价量 ②价格配套 ③指数 ④申万 ⑤财务 ⑥股东 ⑦资金 ⑧`daily_basic`——**最慢的一步（1995 起约 21 h）放最后**，前面任何一步出问题都不至于把最贵的一步耗在坏环境里。中途想接着跑可 `bash run_queue.sh <起始步号>`，起始步号同时记在 `~/.holdwell/data/.queue_start`，守护进程重启时沿用、不会退回第 1 步。

## 扩展新表（唯一正确姿势）

1. 在 `scripts/jobs.yaml` 的 `jobs:` 下加一条：`api`（tushare 接口名）、`mode`、`group`、`pk`、`fields`、`since`/`page`。
2. `fields` **一定要显式写**——接口默认字段往往被截断（`stock_basic` 不给 `list_status/delist_date`）。
3. 先 `fetch --job <新表> --limit 2` 验证字段名拼写；错一个字段整个请求会 400。
4. 加入到对应 `groups:` 列表。
5. clean 层按需在 `clean_build.py` 里加 `DROP TABLE / CREATE TABLE AS SELECT * FROM raw.<表>`。

## 已知坑（都踩过）

1. **单次响应上限**：不带 `limit` 时 `trade_cal` 只给 10,000 行（拿到 2000-08 之后的），`index_basic(CSI)` 只给 8,000 行。大结果集必须配 `page`。
2. **`fields` 里混入未知字段**会整个请求失败，不会静默丢列。
3. `dividend` / `share_float` **不支持** `start_date/end_date`（传了返回空），用 `no_range: true` 只按 `ts_code` 拉。
4. `index_weight` 必填 `index_code`（不是 `ts_code`），用 `code_param: index_code`。
5. `adj_factor` 必须按票拉；按日拉 8.4 h 且容易被截断。
6. 中转端限吞吐（2–3 次/分钟量级），节流 0.75 s 是下限不是上限，别并发。
7. 抓取进程会被回收，**所有作业必须可续跑**——`ingest_state` 以 (job, 采集单元) 记状态，重跑即续跑。
8. 复权：raw 只有 `adj_factor`，`hfq = price × adj_factor`，`qfq = price × adj_factor / 该票最新 adj_factor`。**别混用新浪自带的 `hfq-factor`**，两套因子口径不同。
9. 财务 PIT：可见日必须用 `f_ann_date`（实际公告日），退化为 `ann_date`，**绝不能用 `end_date`**，否则回测偷看未来。
10. `limit_list_d` 的 `limit_type` **默认 `U`（涨停）**，跌停必须另建作业传 `limit_type: D`（`limit_list_d_d`）。曾经只跑默认值，跌停 0 行、`fact_limit` 里 `limit='D'` 完全缺失。跌停明细上游从 2020-01 起才有。
11. `empty` 状态默认视为已完成（否则每轮增量把成千上万条空结果重拉一遍，实测白烧 45 分钟）。要复查加 `fetch --retry-empty`。
12. 停牌不能只看 `volume=0`：停牌日新浪没有该股 K 线行，`is_suspend` 必须以官方 `suspend_d` 为准回填；仍约有 44 万条官方停牌日因无行情行无法标记。

## 质量口径速查

- 涨跌停：官方 `stk_limit.up_limit/down_limit` 优先（容差 0.001 元）；无官方价时按板别档位退化并打 `LIMIT_INFERRED` 标记
- 板别档位：主板 10%、ST 5%（2026-07-06 起 10%）、创业板 20%（2020-08-24 前 10%）、科创 20%、北交 30%（2021-11-15 前无限制）
- 新股上市前 5 个自然日不设涨跌停，撤销误标
- ST 判定：`namechange` 名称含 `ST` 的 `[start_date, end_date]` 闭区间
- `data_flag` 记录质量异常：`OHLC_NULL / PRICE_ZERO / PRE_CLOSE_MISS / NO_VALU / NO_ADJ / LIMIT_INFERRED`
- `fact_limit` = 涨停明细（`limit_list_d`）+ 跌停明细（`limit_list_d_d`）合并，`limit` 字段区分 `U`/`D`
- `is_suspend` 以官方 `suspend_d` 为准，`volume=0` 兜底

细则见 `references/rules.md`，表结构与字段口径见 `references/schema.md`。
