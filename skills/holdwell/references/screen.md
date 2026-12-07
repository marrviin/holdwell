# 选股与选股盘面（screen / pulse）

这条链是**独立的第二条主线**，不和「造策略」混在一起：它只回答一个问题——**在某个候选池里，按一组可复算的规则，今天哪些标的过关、哪些卡在哪一条**。产出两样东西：一份能留档的选股结果，和一块完全独立的盘面看板（`pulse`，默认 8091 端口），可导出 3:4 视频。

三条边界先说清：

1. **选股规则不属于任何策略**。它落在 `<工作区>/screens/<name>.yaml`，一份规则可以被多个策略共用；想让它变成某个策略的标的池，用 `--write-universe <strategy-id>` 覆写，并会写入 `generatedBy` 留痕。
2. **盘面看板是独立入口**，和策略看板（8090）并存，两个端口、两个静态页、两份产物（`.output/pulse/pulse.json` vs `cards.json`），互不影响。
3. **取数还是老规矩**：holdwell 自己不联网，行情由宿主金融检索能力取回后 `holdwell data ingest`。选股池里每只标的 + 上证指数 `000001` 都要在同一份快照里。

## 一句话流程

建候选池 csv → 写 `screen.yaml` → `screen run`（今天过几只）→ `screen explain`（为什么不通过）→ `screen replay`（逐日重算成时间序列）→ `holdwell pulse`（开盘面）→ 页面右上角导出 3:4 视频。

## 1. 建候选池

一个 csv，每行 `代码,名称[,板块]`，`#` 开头是注释。放哪都行，相对路径按工作区根解析，惯例是 `<工作区>/data/<pool>.csv`。

```csv
# data/etf-pool.csv
510300,沪深300
510500,中证500
588000,科创50
512480,半导体
512880,证券
518880,黄金
```

想少写一层：直接复用某策略的 `universe.yaml` 里的代码，拷成 csv 即可——选股池和策略标的池是两份独立文件，改动互不影响。

## 2. 写选股规则 `screens/<name>.yaml`

```yaml
name: momentum
candidates: data/etf-pool.csv   # 候选池，相对工作区根
filters:
  - field: avgAmount20         # 20 日均成交额（元）
    op: gte
    value: 200000000
    label: 成交额
  - field: distMA60            # 相对 60 日均线的偏离（%）
    op: gt
    value: -8
    label: 距MA60
  - field: mom20               # 20 日动量（%）
    op: gt
    value: 0
    label: 动量
  - field: vol20               # 20 日波动率（%）
    op: lte
    value: 70
    label: 波动
rank: mom20        # 通过者按这条排名
limit: 6           # 最多取前 N
```

可用字段（全部只用 as-of 当日及之前的数据，天然无前视）：

| field | 含义 |
| --- | --- |
| `close` | 收盘价 |
| `chg1` / `chg5` / `chg20` | 1 / 5 / 20 日涨跌幅（%） |
| `mom20` | 20 日动量（%） |
| `vol20` | 20 日年化波动率（%） |
| `avgAmount20` / `avgVolume20` | 20 日均成交额（元）/ 均成交量 |
| `distMA20` / `distMA60` | 距 20 / 60 日均线偏离（%） |
| `rsi14` | 14 日 RSI |
| `maxDD60` | 60 日最大回撤（%） |

`op` 支持 `gt / gte / lt / lte / eq / ne`。**每一条都要有 `label`**，因为盘面方块底部要拿它拼人话（`× 距MA60 -11.5% ≥ -8.00% 不满足`）。

## 3. 跑一次（今天过几只）

```bash
holdwell screen run --screen momentum
holdwell screen run --screen momentum --json      # stdout 只有信封 JSON，可 | jq
```

输出：`通过 6/14`、通过名单（带 rank 分数）、每只被淘汰的 reason，产物写 `.output/screens/<asOf>/momentum.json`（含规则 digest、每条规则的实际值）。

想看某只票为什么没过：

```bash
holdwell screen explain --screen momentum --code 588000
```

逐条列出「规则 / 实际值 / 是否通过」，未通过的那条直接给出人话原因。

## 4. 逐日回放（给动画用）

```bash
holdwell screen replay --screen momentum                    # 从第 21 个交易日起
holdwell screen replay --screen momentum --from 2026-09-01  # 指定起点
holdwell screen replay --screen momentum --to 2026-11-30    # 指定终点（默认快照 asOf）
```

每天只喂 as-of 及之前的 K 线、重算一遍筛选，得到 `{date, items[], passed, total}[]`，写 `.output/pulse/pulse.json`。这就是盘面动画的全部数据源；`items` 里每只都带 `passed / rank / chg / reason / spark` 等字段，`passed=false` 的也保留（盘面上要显示它被淘汰的原因）。

门槛：快照至少 25 个交易日，否则 20 日指标算不出来，直接报错退出（退出码 3）。

## 5. 开盘面

```bash
holdwell pulse                # 默认 http://127.0.0.1:8091
holdwell pulse --port 8092    # 换端口
```

页面里：顶部是日期刻度尺 + 涨跌分布条 + 右上「通过数/总数」，主体是按 20 日均成交额铺面积的 treemap（面积 ∝ 成交额，`pow(amount,0.55)` 压缩），颜色是当日涨跌，**±0.3% 以内落灰**（平盘不用红绿，否则满屏都亮，抓不到重点），通过者带金色描边 + 块底迷你走势 + 规则原因文字。

底部是四条读图规则；右下角「导出 3:4」产出 1080×1440 的 mp4，含现场合成的音效（开场、滴答、通过数变化的 pop、收尾和弦）。

## 6. 把它接进策略（可选）

```bash
holdwell screen run --screen momentum --write-universe s03
```

会把通过名单写成 `strategies/s03/universe.yaml`，保留原文件里的 `lotSize` / `benchmark`，并写入：

```yaml
generatedBy: momentum.yaml@<digest>
generatedAt: 2026-11-30
```

之后这个策略就吃这套选出来的票，`generatedBy` 保证你能回溯是哪一版规则选出来的。

## 会踩的坑

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `候选池文件不存在` | csv 路径相对工作区根，不是相对当前目录 | 用 `data/xxx.csv` 形式，或写绝对路径 |
| `候选池里没有解析出任何 6 位代码` | 代码被写成 `sh510300` / `510300.SH` 这类 | 只写 6 位数字，交易所前缀由数据层处理 |
| `快照只有 N 个交易日` | 数据不够 20 日均线 | 补 ingest，或缩短 `--from` |
| 盘面上大面积灰色 | 当天涨跌幅都在 ±0.3% 内，或快照日期对不上 | 先 `screen run` 看当天数字，别怀疑渲染 |
| `screen replay` 后盘面还是旧的 | 页面有缓存 | 地址后加 `?v=N` 或强制刷新；`pulse` 不会自己重算 |
| 盘面数据是 3 天短样本 | 快照只灌了几天 | `screen replay --from <更早日期>` 需要快照本身覆盖该区间 |
