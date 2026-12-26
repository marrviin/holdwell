# 表结构与字段口径

两套库同构思路：**raw 用 tushare 原生字段名**（`ts_code` / `trade_date`，日期一律 `YYYYMMDD` 文本），**clean 用统一业务名**（`code` 六位、`trade_date`、`visible_date` 等）。

## 一、raw 层（`~/.holdwell/data/ashare_raw.db`）

采集层只增不改；每张表由 `scripts/jobs.yaml` 的一个作业维护，`ingest_state(job,key)` 记录已完成的采集单元（按日 / 按票 / 按调用）。

### 维度

| 表 | 来源 | 主键 | 说明 |
|---|---|---|---|
| `cal_trade` | `trade_cal` | `(exchange, cal_date)` | SSE + SZSE，1990-12-19 ~ 2027-12-31；`is_open`、`pretrade_date` |
| `stock_basic` | `stock_basic` | `ts_code` | L/D/P 三种状态合并；含 `list_status / list_date / delist_date / exchange / market / industry / is_hs / act_name` |
| `namechange` | `namechange` | `(ts_code, start_date)` | 14,295 行；`name / start_date / end_date / ann_date / change_reason`；**end_date 含端点** |
| `index_basic` | `index_basic` | `ts_code` | SSE 621 / SZSE 502 / CSI 10,948；含 `publisher / category / base_date / base_point` |
| `sw_classify` | `index_classify` | `index_code` | 申万 2021 版 L1/L2/L3：`industry_name / level / parent_code` |
| `sw_member` | `index_member` | `(index_code, con_code)` | 成分与 `in_date / out_date / is_new`（out_date 为空 = 仍在成分内） |

### 行情 / 复权 / 涨跌停

| 表 | 来源 | 主键 | 关键字段 |
|---|---|---|---|
| `sina_daily` | 新浪 `stock_zh_a_hist_sina` | `(ts_code, trade_date)` | `open/high/low/close/volume(股)/amount(元)/outstanding_share(流通股本)/turnover(小数)`；**不复权** |
| `adj_factor` | `adj_factor` | `(ts_code, trade_date)` | 复权因子；非除权日需 ffill |
| `stk_limit` | `stk_limit` | `(ts_code, trade_date)` | 官方 `up_limit / down_limit / pre_close` |
| `limit_list_d` | `limit_list_d` | `(ts_code, trade_date, limit)` | `limit`(U涨停/D跌停/Z炸板)、`limit_times`(连板数)、`open_times`(炸板次数)、`fd_amount`(封单额)、`first_time/last_time`、`up_stat` |
| `suspend_d` | `suspend_d` | `(ts_code, trade_date, suspend_type)` | `suspend_type`(S停牌/R复牌)、`suspend_timing` |
| `daily_quote` | `daily` | `(ts_code, trade_date)` | **默认 disabled**，仅抽查用 |

### 估值 / 市值 / 换手（`daily_basic`）

`turnover_rate`(总股本换手%) / `turnover_rate_f`(流通股本换手%) / `volume_ratio`(量比) / `pe` / `pe_ttm` / `pb` / `ps` / `ps_ttm` / `dv_ratio`(股息率%) / `dv_ttm` / `total_share`(万股) / `float_share`(万股) / `free_share`(万股) / `total_mv`(万元) / `circ_mv`(万元)。主键 `(ts_code, trade_date)`。

### 财务（PIT）

| 表 | 来源 | 主键 | 规模 |
|---|---|---|---|
| `fin_indicator` | `fina_indicator` | `(ts_code, end_date, report_type)` | 108 列：`eps / dt_eps / bps / roe / roe_dt / roa / roic / grossprofit_margin / netprofit_margin / debt_to_assets / op_yoy / netprofit_yoy / dt_netprofit_yoy / tr_yoy / q_*` 等 |
| `fin_income` | `income` | 同上 | 85 列：`total_revenue / revenue / operate_profit / total_profit / n_income / n_income_attr_p / basic_eps / rd_exp` 等 |
| `fin_balancesheet` | `balancesheet` | 同上 | 152 列：`total_assets / total_liab / total_hldr_eqy_* / money_cap / inventories / fixed_assets / total_cur_assets / total_cur_liab` 等 |
| `fin_cashflow` | `cashflow` | 同上 | 97 列：`n_cashflow_act / n_cashflow_inv_act / n_cash_flows_fnc_act / c_fr_sale_sg / free_cashflow` 等 |
| `fin_express` | `express` | `(ts_code, end_date)` | 业绩快报 |
| `fin_forecast` | `forecast` | `(ts_code, end_date)` | 业绩预告 |
| `dividend` | `dividend` | `(ts_code, end_date, div_proc, ex_date)` | `cash_div / cash_div_tax / stk_div / record_date / ex_date / pay_date / div_proc` |

四张主表都带 `ann_date`（公告日）与 `f_ann_date`（实际公告日）。**PIT 只认 `f_ann_date`**。

### 股东 / 股本

`holder_number`（`(ts_code,end_date)`，`holder_num`）、`holder_top10`、`holder_top10_float`（`(ts_code,end_date,holder_name)`）、`share_float`（`(ts_code,float_date,holder_name)`，含 `float_share / float_ratio`）。

### 指数

`idx_daily`（含 `pre_close/change/pct_chg/vol/amount`）、`idx_dailybasic`（`total_mv/float_mv/pe/pe_ttm/pb/turnover_rate`）、`idx_weight`（`(index_code, con_code, trade_date)`，`weight` 单位 %）。白名单在 `scripts/index_codes.txt`（18 个宽基/风格指数），加指数编辑该文件即可。

### 资金

`moneyflow`（20 列：`buy_sm/md/lg/elg_amount`、`net_mf_amount`、`buy_sm_vol`…）、`moneyflow_hsgt`（`hgt/sgt/north_money/south_money`，百万元）、`margin`（交易所两融汇总）、`margin_detail`（个股 `rzye/rqye/rzmre/rqyl/rzche/rzrqye`）。

### 运维表

`ingest_state(job, key, status, rows, secs, ts, err)` — 每个采集单元一行，`status ∈ ok/empty/fail`
`ingest_run(id, job, started, finished, keys_done, rows, err)`
`manifest(table_name, rows, updated_at, note)`

## 二、clean 层（`~/.holdwell/data/ashare_clean.db`）

全部由 `clean_build.py` 从 raw 重算，可随时 `--rebuild`。

### 维度

- `dim_calendar(trade_date, is_open, pretrade_date)`：13,527 行，上市日/交易日判断唯一依据
- `dim_security(ts_code, code, name, cnspell, exchange, market, board, ts_industry, area, is_hs, list_status, list_date, delist_date, act_name, act_ent_type, sw_l1, sw_l2)`
  - `board ∈ SH_MAIN / SZ_MAIN / GEM / STAR / BJ / OTHER`，决定涨跌停档位
  - `sw_l1/sw_l2` 取当前仍在成分内（`out_date` 空）的最新一条申万记录

### 主表 `fact_daily`（一行 = 一票一天，约 1,900 万行）

| 组 | 字段 |
|---|---|
| 价格（不复权） | `open / high / low / close / pre_close` |
| 量额 | `volume`(股) / `volume_hand`(手) / `amount`(元) / `turnover_sina`(小数) |
| 复权 | `adj_factor`，`close_hfq = close × adj_factor`，`close_qfq = close × adj_factor / 该票最新 adj_factor`（OHLC 各有 `_qfq/_hfq`） |
| 涨跌 | `pct_chg`(%)（不复权口径，除权日会跳空）/ `pre_close_adj` + `pct_chg_adj`(%)（复权口径，**判涨跌停与算收益用这个**）/ `amplitude`(%) |
| 换手 / 量比 | `turnover_rate / turnover_rate_f / volume_ratio` |
| 估值 | `pe / pe_ttm / pb / ps / ps_ttm / dv_ratio / dv_ttm` |
| 市值 / 股本 | `total_share / float_share / free_share / total_mv / circ_mv`（万股 / 万元） |
| 涨跌停 | `up_limit / down_limit`、`is_limit_up / is_limit_down / is_one_word_up / is_one_word_down / is_broken_limit`、`limit_times / limit_up_times / open_times / fd_amount / first_time / last_time / limit_type` |
| 状态 | `is_suspend / is_st / listing_days` |
| 质量 | `data_flag`（分号分隔：`OHLC_NULL / PRICE_ZERO / PRE_CLOSE_MISS / NO_VALU / NO_ADJ / LIMIT_INFERRED`） |

索引：`UNIQUE(ts_code, trade_date)`、`INDEX(trade_date)`。

### 其他事实表

`fact_limit`（涨跌停明细原样）、`fact_moneyflow`、`fact_margin_detail`、`fact_margin_total`、`fact_hsgt`、`fact_index_daily`、`fact_index_dailybasic`、`fact_index_weight`、`fact_dividend`、`fact_holder_number`、`fact_holder_top10`、`fact_holder_top10_float`、`fact_share_float`、`dim_index`、`dim_sw_classify`、`dim_sw_member`。

### 视图

| 视图 | 用途 |
|---|---|
| `v_daily_qfq` | 前复权 OHLC（直接给回测） |
| `v_daily_hfq` | 后复权 OHLC |
| `v_universe` | 当期证券主档（含板别、申万行业） |
| `v_fin_indicator_pit` | 财务指标 + `visible_date = COALESCE(f_ann_date, ann_date)` |
| `v_fin_income_pit` / `v_fin_balancesheet_pit` / `v_fin_cashflow_pit` | 三表 PIT 精选列 |

### 审计表

`clean_note`（异常说明）、`clean_fix_log`（字段级修复留痕：`field / old_value / new_value / reason`）、`clean_manifest`（各表行数与构建时间）。
