# 清洗与校验规则

规则都在 `clean_build.py` 里实现，可按需重算。凡改动口径，只改 clean，raw 永远保持原始值。

## R01 主键与结构
`fact_daily` 唯一键 `(ts_code, trade_date)`；其余事实表按 `jobs.yaml` 的 `pk` 声明。缺主键列的行在入库时丢弃并计入 `ingest_state.err`。

## R02 单位统一
- 新浪 `volume` 是**股**，tushare `vol` 是**手**：clean 同时给 `volume`（股）与 `volume_hand`（手）
- `amount` 元；`total_share/float_share/free_share` 万股；`total_mv/circ_mv` 万元
- `turnover_rate` 是百分数（%），新浪 `turnover` 是小数 → clean 保留为 `turnover_sina` 不再混用
- `pct_chg` 百分数，`pre_close` 口径为「上一交易日 close」（窗口函数 LAG，不用新浪给的昨收）

## R03 OHLC 一致性
`high >= max(open, close, low)`、`low <= min(open, close, high)` 必须成立，否则打 `OHLC_NULL`/`PRICE_ZERO` 标记（不修数）。实测新浪全市场无结构性违规。

## R04 日期合法性
`trade_date` 必须落在 `dim_calendar.is_open=1` 的集合内；个股在 `list_date` 之前、`delist_date` 之后的行视为脏数据。

## R05 前收与涨跌幅（两套口径并存）
- `pre_close` = 库内上一交易日 `close`（不复权口径）；`pct_chg = (close - pre_close)/pre_close × 100`
- `pre_close_adj` = `pre_close × adj_factor_prev / adj_factor`（把昨收折算到当日因子口径）
- `pct_chg_adj = (close - pre_close_adj)/pre_close_adj × 100` ← **判涨跌停、算收益率一律用这个**
- 为什么必须两套：新浪不给官方除权前收，10 送 10 当天 `pct_chg` 会显示 -50%（假暴跌）。合成用例已验证：`close 20→10`、`adj 1→2`，`pct_chg=-50%`、`pct_chg_adj=0%`，次日 +10% 正确判涨停
- 不取第三方给的昨收：历史上有 121 行因第三方前收误差导致涨跌停误判（差 ±0.02~0.07 元）

## R06 停牌
`volume = 0 或空` → `is_suspend = 1`；或 `suspend_d` 当日有 `suspend_type='S'` 记录。停牌日保留行（价格 = 前收），回测时按 `is_suspend` 过滤。

## R07 涨跌停（三档）
1. **官方价优先**：`stk_limit` 有值时，`close >= up_limit - 0.001` 判涨停，`close <= down_limit + 0.001` 判跌停
2. **无官方价退化**（打 `LIMIT_INFERRED`）：
   - 主板 10%、ST 5%（2026-07-06 起 10%）
   - 创业板 20%（2020-08-24 前 10%）
   - 科创板 20%
   - 北交所 30%，2021-11-15 前无限制
   - 1996-12-16 前全市场无限制
   - 容差 0.5 个百分点
3. **例外撤销**：新股上市前 5 个自然日、退市整理期首日、复牌恢复上市首日不设涨跌停 → 强制 `is_limit_up/down = 0`
4. `is_one_word_up/down`：`high = low` 且封板
5. `is_broken_limit`：盘中触及 up_limit（high ≥ up_limit）但收盘未封
6. `limit_times`（连板高度）直接取 `limit_list_d`，自己不再推算

## R08 极值
`|pct_chg| > 44%`（历史最大合理单日振幅）的怀疑行记 `clean_note`，人工抽查；不自动改数。

## R09 估值缺失
`daily_basic` 覆盖 2020 起。之前年份 `pe_ttm/pb/total_mv` 为 NULL 是**已知缺口**，不是错误；打 `NO_VALU` 标记，回测需自行决定是否用当期截面中位数填补。
`pcf_ttm` 在 tushare 侧也无来源，恒为 NULL。

## R10 复权
- `hfq = price × adj_factor`
- `qfq = price × adj_factor / 该票最新 adj_factor`
- 非除权日的 `adj_factor` 由 tushare 直接给（每票全历史都有值）；若某票整段缺失 → `NO_ADJ`，此时 `_qfq/_hfq` 等于原价
- 与新浪自带 `hfq-factor` 口径不同，**不要混用**

## R11 ST
`namechange` 中名称含 `ST`（含 `*ST`、`S*ST`）的区间 `[start_date, end_date]`，`end_date` 为空表示至今。**end_date 是含端点的**（下一条 start_date = end_date + 1）。

## R12 上市天数
`listing_days = trade_date - list_date`（自然日）。用于：新股过滤、次新股因子、`R05` 前收缺失判断。

## R13 交叉校验（tushare vs 新浪）
抽样比对 `daily_quote` 与 `sina_daily`：对同一 `(ts_code, trade_date)` 比 `close`，偏差 > 0.5% 的进 `clean_note`。历史结论：1993--2001 年有 0.197% 不一致（交易所早期收盘价口径 + 0.01 元取整），2005 年后基本为 0。

## R14 涨跌停交叉校验
`is_limit_up` 与 `limit_list_d` 的 `limit='U'` 对账：官方明细有、我们没标 → 记 `clean_note(kind='LIMIT_MISS')`；我们标了、明细没有（可能是新股/复牌例外）→ `LIMIT_EXTRA`。每周跑一次看趋势。

## R15 财务 PIT
`visible_date = COALESCE(f_ann_date, ann_date)`。**禁止用 `end_date` 当可见日**（会提前 1–4 个月拿到未来信息）。同一 `(ts_code, end_date, report_type)` 多次修订时，按 `visible_date` 取最新一条。

## R16 行数与覆盖度
`clean_manifest` 记录每次构建的行数。`fact_daily` 行数与 `sina_daily` 行数偏差 > 0.1% 视为构建异常；单日覆盖标的数应 ≥ 当日 `is_open` 且已上市标的总数 × 0.95（新股与停牌会略少）。

## R17 采集完整性
`ingest_state` 里任何 `job` 存在 `status='fail'` 或日期缺口（交易日历与已采集合的差集非空）→ 视为未完成，`ashare.py status` 会列出前 3 条错误。**不要在未完成状态下下结论。**

## 制度时间轴（写死在 R07 里的常量来源）

| 日期 | 变化 |
|---|---|
| 1990-12-19 | 上交所开市 |
| 1996-12-16 | 全市场实施 10% 涨跌停 |
| 2009-10-30 | 创业板开市（20% 自 2020-08-24 起） |
| 2019-07-22 | 科创板开市，20% 涨跌停 |
| 2020-08-24 | 创业板注册制改革，涨跌停 10% → 20% |
| 2021-11-15 | 北交所开市，30% 涨跌停 |
| 2023-04-10 | 主板注册制，新股前 5 日无涨跌停 |
| 2024-04-30 | 退市新规，退市整理期首日无涨跌幅限制 |
| 2026-07-06 | 主板 ST 涨跌幅 5% → 10% |
