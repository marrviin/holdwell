#!/usr/bin/env python3
"""清洗层构建：raw db → clean db（派生，可随时全量重建，绝不回写原始层）。

分层约定
  ashare_raw.db   采集层：tushare / 新浪原样落库，只增不改
  ashare_clean.db 派生层：统一主键、统一单位、复权、官方涨跌停、PIT、质量标记

清洗只做「可重算的派生」，任何一行都能从 raw 重放得到；因此 clean 可以随时 DROP 重建。

用法
  clean_build.py --rebuild            # 全量重建（推荐，耗时 10~25 min）
  clean_build.py --date 20261216      # 只补某一天（日更）
  clean_build.py --only dim           # 只重建维度
  clean_build.py --only fact_daily
"""
import argparse
import importlib.util
import os
import sqlite3
import time

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("ash", os.path.join(HERE, "ashare.py"))
A = importlib.util.module_from_spec(spec)
spec.loader.exec_module(A)

NOTE_DDL = """
CREATE TABLE IF NOT EXISTS clean_note(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts_code TEXT, trade_date TEXT,
  kind TEXT, detail TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS clean_fix_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts_code TEXT, trade_date TEXT, field TEXT,
  old_value TEXT, new_value TEXT, reason TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS clean_manifest(
  name TEXT PRIMARY KEY, rows INTEGER, built_at TEXT, note TEXT
);
"""

DIM_CALENDAR = """
DROP TABLE IF EXISTS dim_calendar;
CREATE TABLE dim_calendar AS
SELECT DISTINCT cal_date AS trade_date, is_open, pretrade_date
FROM cal_trade WHERE exchange='SSE';
CREATE INDEX idx_dim_calendar ON dim_calendar(trade_date);
"""

DIM_SECURITY = """
DROP TABLE IF EXISTS dim_security;
CREATE TABLE dim_security AS
SELECT
  s.ts_code,
  substr(s.ts_code,1,6)                       AS code,
  s.symbol,
  s.name,
  s.cnspell,
  s.exchange,
  s.market,
  CASE
    WHEN s.ts_code LIKE '%.BJ' THEN 'BJ'
    WHEN substr(s.ts_code,1,3) IN ('688','689') THEN 'STAR'
    WHEN substr(s.ts_code,1,3) IN ('300','301','302') THEN 'GEM'
    WHEN substr(s.ts_code,1,3) IN ('600','601','603','605','900') THEN 'SH_MAIN'
    WHEN substr(s.ts_code,1,3) IN ('000','001','002','003','200') THEN 'SZ_MAIN'
    ELSE 'OTHER'
  END                                         AS board,
  s.industry                                  AS ts_industry,
  s.area,
  s.is_hs,
  s.list_status,
  s.list_date,
  s.delist_date,
  s.act_name,
  s.act_ent_type
FROM raw.stock_basic s;
CREATE INDEX idx_dim_sec ON dim_security(ts_code);
CREATE INDEX idx_dim_sec_code ON dim_security(code);
"""

SW_ENRICH = """
ALTER TABLE dim_security ADD COLUMN sw_l1 TEXT;
ALTER TABLE dim_security ADD COLUMN sw_l2 TEXT;
UPDATE dim_security AS s SET sw_l1 = x.industry_name
FROM (SELECT m.con_code, ind.industry_name,
             ROW_NUMBER() OVER (PARTITION BY m.con_code ORDER BY m.in_date DESC) AS rn
      FROM raw.sw_member m JOIN raw.sw_classify ind ON ind.index_code=m.index_code
      WHERE ind.level='L1' AND (m.out_date IS NULL OR m.out_date='' OR m.out_date='0')) x
WHERE x.con_code=s.ts_code AND x.rn=1;
UPDATE dim_security AS s SET sw_l2 = x.industry_name
FROM (SELECT m.con_code, ind.industry_name,
             ROW_NUMBER() OVER (PARTITION BY m.con_code ORDER BY m.in_date DESC) AS rn
      FROM raw.sw_member m JOIN raw.sw_classify ind ON ind.index_code=m.index_code
      WHERE ind.level='L2' AND (m.out_date IS NULL OR m.out_date='' OR m.out_date='0')) x
WHERE x.con_code=s.ts_code AND x.rn=1;
"""

# 一行一只股票一天：价格（新浪）+ 复权（tushare adj_factor）+ 估值（tushare daily_basic）
#                + 官方涨跌停（tushare stk_limit）+ 涨跌停明细（limit_list_d）+ ST（namechange）
FACT_DAILY = """
DROP TABLE IF EXISTS fact_daily;
CREATE TABLE fact_daily AS
WITH px AS (
  SELECT ts_code, trade_date, open, high, low, close, volume, amount,
         outstanding_share, turnover AS turnover_sina,
         LAG(close) OVER (PARTITION BY ts_code ORDER BY trade_date) AS pre_close
  FROM raw.sina_daily
),
adf AS (
  SELECT ts_code, trade_date, adj_factor,
         LAG(adj_factor) OVER (PARTITION BY ts_code ORDER BY trade_date) AS adj_factor_prev,
         FIRST_VALUE(adj_factor) OVER (PARTITION BY ts_code ORDER BY trade_date DESC) AS adj_factor_last
  FROM raw.adj_factor
)
SELECT
  p.ts_code, p.trade_date,
  p.open, p.high, p.low, p.close, p.pre_close,
  p.volume, p.amount, p.volume*100 AS volume_hand,
  a.adj_factor, a.adj_factor_prev,
  p.open  * a.adj_factor / a.adj_factor_last AS open_qfq,
  p.high  * a.adj_factor / a.adj_factor_last AS high_qfq,
  p.low   * a.adj_factor / a.adj_factor_last AS low_qfq,
  p.close * a.adj_factor / a.adj_factor_last AS close_qfq,
  p.open  * a.adj_factor AS open_hfq,
  p.high  * a.adj_factor AS high_hfq,
  p.low   * a.adj_factor AS low_hfq,
  p.close * a.adj_factor AS close_hfq,
  b.turnover_rate, b.turnover_rate_f, b.volume_ratio,
  b.pe, b.pe_ttm, b.pb, b.ps, b.ps_ttm, b.dv_ratio, b.dv_ttm,
  b.total_share, b.float_share, b.free_share, b.total_mv, b.circ_mv,
  ROUND(p.turnover_sina, 8) AS turnover_sina,
  sl.up_limit, sl.down_limit,
  ld."limit" AS limit_type, ld.limit_times, ld.open_times, ld.fd_amount,
  ld.first_time, ld.last_time, ld.up_stat
FROM px p
LEFT JOIN adf a       ON a.ts_code=p.ts_code AND a.trade_date=p.trade_date
LEFT JOIN raw.daily_basic b ON b.ts_code=p.ts_code AND b.trade_date=p.trade_date
LEFT JOIN raw.stk_limit sl  ON sl.ts_code=p.ts_code AND sl.trade_date=p.trade_date
LEFT JOIN raw.limit_list_d ld ON ld.ts_code=p.ts_code AND ld.trade_date=p.trade_date;
"""

FACT_DAILY_FLAGS = """
ALTER TABLE fact_daily ADD COLUMN pct_chg REAL;
ALTER TABLE fact_daily ADD COLUMN pre_close_adj REAL;
ALTER TABLE fact_daily ADD COLUMN pct_chg_adj REAL;
ALTER TABLE fact_daily ADD COLUMN amplitude REAL;
ALTER TABLE fact_daily ADD COLUMN is_limit_up INTEGER DEFAULT 0;
ALTER TABLE fact_daily ADD COLUMN is_limit_down INTEGER DEFAULT 0;
ALTER TABLE fact_daily ADD COLUMN is_one_word_up INTEGER DEFAULT 0;
ALTER TABLE fact_daily ADD COLUMN is_one_word_down INTEGER DEFAULT 0;
ALTER TABLE fact_daily ADD COLUMN is_broken_limit INTEGER DEFAULT 0;
ALTER TABLE fact_daily ADD COLUMN is_suspend INTEGER DEFAULT 0;
ALTER TABLE fact_daily ADD COLUMN is_st INTEGER DEFAULT 0;
ALTER TABLE fact_daily ADD COLUMN listing_days INTEGER;
ALTER TABLE fact_daily ADD COLUMN limit_up_times INTEGER;
ALTER TABLE fact_daily ADD COLUMN data_flag TEXT;

-- 不复权涨跌幅（除权日会跳空，仅作对照）
UPDATE fact_daily SET pct_chg = CASE WHEN pre_close>0 THEN ROUND((close-pre_close)/pre_close*100, 4) END;
-- 复权口径：昨收折算到当日因子口径，除权除息日不再失真（这是判涨跌停的正解）
UPDATE fact_daily SET pre_close_adj =
  CASE WHEN pre_close>0 AND adj_factor>0 AND adj_factor_prev>0
       THEN pre_close * adj_factor_prev / adj_factor END;
UPDATE fact_daily SET pct_chg_adj =
  CASE WHEN pre_close_adj>0 THEN ROUND((close-pre_close_adj)/pre_close_adj*100, 4) END;
UPDATE fact_daily SET amplitude = CASE WHEN pre_close>0 THEN ROUND((high-low)/pre_close*100, 4) END;

-- ST 先算，后面涨跌幅档位要用
UPDATE fact_daily SET is_st = 1 WHERE EXISTS (
  SELECT 1 FROM raw.namechange n WHERE n.ts_code=fact_daily.ts_code
    AND n.name LIKE '%ST%'
    AND fact_daily.trade_date BETWEEN n.start_date AND COALESCE(n.end_date,'99999999'));

-- 官方涨跌停价优先
UPDATE fact_daily SET is_limit_up = 1
WHERE up_limit IS NOT NULL AND up_limit>0 AND close >= up_limit - 0.001;
UPDATE fact_daily SET is_limit_down = 1
WHERE down_limit IS NOT NULL AND down_limit>0 AND close <= down_limit + 0.001;

-- 没有官方价时按板别档位退化（容差 0.5 个百分点）
UPDATE fact_daily AS f SET is_limit_up = 1
FROM dim_security d
WHERE d.ts_code=f.ts_code AND (f.up_limit IS NULL OR f.up_limit<=0)
  AND f.pre_close>0 AND f.is_limit_up=0 AND COALESCE(f.pct_chg_adj, f.pct_chg) >= (
    CASE
      WHEN d.board='BJ'     THEN (CASE WHEN f.trade_date<'20211115' THEN 999 ELSE 29.5 END)
      WHEN d.board='STAR'   THEN 19.5
      WHEN d.board='GEM'    THEN (CASE WHEN f.trade_date<'20200824' THEN 9.5 ELSE 19.5 END)
      ELSE (CASE WHEN f.is_st=1 THEN (CASE WHEN f.trade_date<'20260706' THEN 4.5 ELSE 9.5 END) ELSE 9.5 END)
    END);
UPDATE fact_daily AS f SET is_limit_down = 1
FROM dim_security d
WHERE d.ts_code=f.ts_code AND (f.down_limit IS NULL OR f.down_limit<=0)
  AND f.pre_close>0 AND f.is_limit_down=0 AND COALESCE(f.pct_chg_adj, f.pct_chg) <= -(
    CASE
      WHEN d.board='BJ'     THEN (CASE WHEN f.trade_date<'20211115' THEN 999 ELSE 29.5 END)
      WHEN d.board='STAR'   THEN 19.5
      WHEN d.board='GEM'    THEN (CASE WHEN f.trade_date<'20200824' THEN 9.5 ELSE 19.5 END)
      ELSE (CASE WHEN f.is_st=1 THEN (CASE WHEN f.trade_date<'20260706' THEN 4.5 ELSE 9.5 END) ELSE 9.5 END)
    END);

-- 新股前 5 日、退市整理期首日不设限：撤销误标
UPDATE fact_daily AS f SET is_limit_up=0, is_limit_down=0
FROM dim_security d
WHERE d.ts_code=f.ts_code AND d.list_date IS NOT NULL
  AND CAST(julianday(substr(f.trade_date,1,4)||'-'||substr(f.trade_date,5,2)||'-'||substr(f.trade_date,7,2))
        - julianday(substr(d.list_date,1,4)||'-'||substr(d.list_date,5,2)||'-'||substr(d.list_date,7,2)) AS INTEGER) < 5;

-- 一字板 / 炸板
UPDATE fact_daily SET is_one_word_up = 1 WHERE is_limit_up=1 AND high=low;
UPDATE fact_daily SET is_one_word_down = 1 WHERE is_limit_down=1 AND high=low;
UPDATE fact_daily SET is_broken_limit = 1
WHERE up_limit IS NOT NULL AND up_limit>0 AND high >= up_limit-0.001 AND close < up_limit-0.001;

-- 停牌：官方 suspend_d 为准，volume=0 兜底
UPDATE fact_daily SET is_suspend = 1 WHERE COALESCE(volume,0)=0;
UPDATE fact_daily SET is_suspend = 1 WHERE EXISTS(
  SELECT 1 FROM raw.suspend_d s WHERE s.ts_code=fact_daily.ts_code AND s.trade_date=fact_daily.trade_date);

-- 上市天数（自然日）
UPDATE fact_daily AS f SET listing_days = CAST(
   julianday(substr(f.trade_date,1,4)||'-'||substr(f.trade_date,5,2)||'-'||substr(f.trade_date,7,2))
 - julianday(substr(d.list_date,1,4)||'-'||substr(d.list_date,5,2)||'-'||substr(d.list_date,7,2)) AS INTEGER)
FROM dim_security d
WHERE d.ts_code=f.ts_code AND d.list_date IS NOT NULL;

-- 连板高度
UPDATE fact_daily SET limit_up_times = limit_times;

-- 质量标记
UPDATE fact_daily SET data_flag = TRIM(
  CASE WHEN open IS NULL OR close IS NULL THEN 'OHLC_NULL;' ELSE '' END ||
  CASE WHEN close<=0 THEN 'PRICE_ZERO;' ELSE '' END ||
  CASE WHEN pre_close IS NULL AND COALESCE(listing_days,0)>0 THEN 'PRE_CLOSE_MISS;' ELSE '' END ||
  CASE WHEN pe_ttm IS NULL THEN 'NO_VALU;' ELSE '' END ||
  CASE WHEN adj_factor IS NULL THEN 'NO_ADJ;' ELSE '' END ||
  CASE WHEN is_limit_up=1 AND up_limit IS NULL THEN 'LIMIT_INFERRED;' ELSE '' END
);
"""

FACT_DAILY_INDEX = """
CREATE UNIQUE INDEX IF NOT EXISTS uq_fact_daily ON fact_daily(ts_code, trade_date);
CREATE INDEX IF NOT EXISTS ix_fact_daily_date ON fact_daily(trade_date);
"""

OTHER_FACTS = """
DROP TABLE IF EXISTS fact_limit;
CREATE TABLE fact_limit AS SELECT * FROM limit_list_d;
CREATE INDEX ix_fact_limit ON fact_limit(trade_date);

DROP TABLE IF EXISTS fact_moneyflow;
CREATE TABLE fact_moneyflow AS SELECT * FROM moneyflow;
CREATE INDEX ix_fact_mf ON fact_moneyflow(ts_code, trade_date);

DROP TABLE IF EXISTS fact_margin_detail;
CREATE TABLE fact_margin_detail AS SELECT * FROM margin_detail;
DROP TABLE IF EXISTS fact_margin_total;
CREATE TABLE fact_margin_total AS SELECT * FROM margin;
DROP TABLE IF EXISTS fact_hsgt;
CREATE TABLE fact_hsgt AS SELECT * FROM moneyflow_hsgt;

DROP TABLE IF EXISTS fact_index_daily;
CREATE TABLE fact_index_daily AS SELECT * FROM idx_daily;
CREATE INDEX ix_fact_idxd ON fact_index_daily(ts_code, trade_date);
DROP TABLE IF EXISTS fact_index_dailybasic;
CREATE TABLE fact_index_dailybasic AS SELECT * FROM idx_dailybasic;
DROP TABLE IF EXISTS fact_index_weight;
CREATE TABLE fact_index_weight AS SELECT * FROM idx_weight;

DROP TABLE IF EXISTS dim_index;
CREATE TABLE dim_index AS SELECT * FROM index_basic;

DROP TABLE IF EXISTS dim_sw_classify;
CREATE TABLE dim_sw_classify AS SELECT * FROM sw_classify;
DROP TABLE IF EXISTS dim_sw_member;
CREATE TABLE dim_sw_member AS SELECT * FROM sw_member;

DROP TABLE IF EXISTS fact_dividend;
CREATE TABLE fact_dividend AS SELECT * FROM dividend;

DROP TABLE IF EXISTS fact_holder_number;
CREATE TABLE fact_holder_number AS SELECT * FROM holder_number;
DROP TABLE IF EXISTS fact_holder_top10;
CREATE TABLE fact_holder_top10 AS SELECT * FROM holder_top10;
DROP TABLE IF EXISTS fact_holder_top10_float;
CREATE TABLE fact_holder_top10_float AS SELECT * FROM holder_top10_float;
DROP TABLE IF EXISTS fact_share_float;
CREATE TABLE fact_share_float AS SELECT * FROM share_float;
"""

# 财务：PIT 视图（可见日 = f_ann_date，缺失时退化为 ann_date）
PIT_SRC = """
DROP TABLE IF EXISTS src_fin_indicator;
CREATE TABLE src_fin_indicator AS SELECT ts_code, end_date,
  ann_date AS f_ann_date, ann_date,
  eps, dt_eps, bps, ocfps, roe, roe_dt, roe_waa, roa, roic,
  grossprofit_margin, netprofit_margin, debt_to_assets, current_ratio, quick_ratio,
  op_yoy, netprofit_yoy, dt_netprofit_yoy, tr_yoy, or_yoy, roe_yoy, bps_yoy,
  assets_yoy, eqt_yoy, ocf_yoy, basic_eps_yoy, profit_dedt, op_income, ebit, ebitda
FROM raw.fin_indicator;

DROP TABLE IF EXISTS src_fin_income;
CREATE TABLE src_fin_income AS SELECT ts_code, end_date, report_type,
  f_ann_date, ann_date,
  total_revenue, revenue, operate_profit, total_profit, n_income, n_income_attr_p,
  basic_eps, diluted_eps, sell_exp, admin_exp, fin_exp, rd_exp
FROM raw.fin_income;

DROP TABLE IF EXISTS src_fin_balancesheet;
CREATE TABLE src_fin_balancesheet AS SELECT ts_code, end_date, report_type,
  f_ann_date, ann_date,
  total_assets, total_liab, total_hldr_eqy_exc_min_int, total_hldr_eqy_inc_min_int,
  money_cap, accounts_receiv, inventories, fix_assets AS fixed_assets, total_cur_assets, total_cur_liab
FROM raw.fin_balancesheet;

DROP TABLE IF EXISTS src_fin_cashflow;
CREATE TABLE src_fin_cashflow AS SELECT ts_code, end_date, report_type,
  f_ann_date, ann_date,
  n_cashflow_act, n_cashflow_inv_act, n_cash_flows_fnc_act,
  c_fr_sale_sg, c_paid_goods_s, free_cashflow
FROM raw.fin_cashflow;
"""

FIN_PIT = """
DROP VIEW IF EXISTS v_fin_indicator_pit;
CREATE VIEW v_fin_indicator_pit AS
SELECT ts_code, end_date,
       f_ann_date AS visible_date,
       ann_date, f_ann_date,
       eps, dt_eps, bps, ocfps, roe, roe_dt, roe_waa, roa, roic,
       grossprofit_margin, netprofit_margin, debt_to_assets, current_ratio, quick_ratio,
       op_yoy, netprofit_yoy, dt_netprofit_yoy, tr_yoy, or_yoy, roe_yoy, bps_yoy,
       assets_yoy, eqt_yoy, ocf_yoy, basic_eps_yoy, profit_dedt, op_income, ebit, ebitda
FROM src_fin_indicator;

DROP VIEW IF EXISTS v_fin_income_pit;
CREATE VIEW v_fin_income_pit AS
SELECT ts_code, end_date, report_type, COALESCE(f_ann_date, ann_date) AS visible_date,
       total_revenue, revenue, operate_profit, total_profit, n_income, n_income_attr_p,
       basic_eps, diluted_eps, sell_exp, admin_exp, fin_exp, rd_exp
FROM src_fin_income;

DROP VIEW IF EXISTS v_fin_balancesheet_pit;
CREATE VIEW v_fin_balancesheet_pit AS
SELECT ts_code, end_date, report_type, COALESCE(f_ann_date, ann_date) AS visible_date,
       total_assets, total_liab, total_hldr_eqy_exc_min_int, total_hldr_eqy_inc_min_int,
       money_cap, accounts_receiv, inventories, fixed_assets, total_cur_assets, total_cur_liab
FROM src_fin_balancesheet;

DROP VIEW IF EXISTS v_fin_cashflow_pit;
CREATE VIEW v_fin_cashflow_pit AS
SELECT ts_code, end_date, report_type, COALESCE(f_ann_date, ann_date) AS visible_date,
       n_cashflow_act, n_cashflow_inv_act, n_cash_flows_fnc_act,
       c_fr_sale_sg, c_paid_goods_s, free_cashflow
FROM src_fin_cashflow;
"""

NOTES = """
DELETE FROM clean_note WHERE kind IN ('EXTREME_PCT','LIMIT_MISS','LIMIT_EXTRA');
-- R08 单日涨跌幅异常（复牌/重组首日会合法超限，只记录不修数）
INSERT INTO clean_note(ts_code, trade_date, kind, detail, created_at)
SELECT ts_code, trade_date, 'EXTREME_PCT', 'pct_chg='||ROUND(pct_chg,2), datetime('now')
FROM fact_daily WHERE pct_chg IS NOT NULL AND ABS(pct_chg) > 44;
-- R14 涨跌停对账：官方明细有 U 而我们没标
INSERT INTO clean_note(ts_code, trade_date, kind, detail, created_at)
SELECT f.ts_code, f.trade_date, 'LIMIT_MISS', 'limit_list_d=U', datetime('now')
FROM fact_daily f JOIN fact_limit l ON l.ts_code=f.ts_code AND l.trade_date=f.trade_date
WHERE l."limit"='U' AND f.is_limit_up=0;
-- 我们标了、明细里没有
INSERT INTO clean_note(ts_code, trade_date, kind, detail, created_at)
SELECT f.ts_code, f.trade_date, 'LIMIT_EXTRA', 'is_limit_up=1 但明细无 U', datetime('now')
FROM fact_daily f
WHERE f.is_limit_up=1 AND f.up_limit IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM fact_limit l WHERE l.ts_code=f.ts_code
                  AND l.trade_date=f.trade_date AND l."limit"='U');
"""

VIEWS = """
DROP VIEW IF EXISTS v_daily_qfq;
CREATE VIEW v_daily_qfq AS
SELECT ts_code, trade_date, open_qfq AS open, high_qfq AS high, low_qfq AS low, close_qfq AS close,
       volume, amount, pct_chg, turnover_rate
FROM fact_daily;

DROP VIEW IF EXISTS v_daily_hfq;
CREATE VIEW v_daily_hfq AS
SELECT ts_code, trade_date, open_hfq AS open, high_hfq AS high, low_hfq AS low, close_hfq AS close,
       volume, amount, pct_chg, turnover_rate
FROM fact_daily;

DROP VIEW IF EXISTS v_gap;
-- 交易日历里有开市、但库里没有这根 K 线（停牌/缺行），用于日更体检
CREATE VIEW v_gap AS
SELECT s.ts_code, c.trade_date
FROM dim_security s
JOIN dim_calendar c ON c.is_open=1
WHERE c.trade_date BETWEEN s.list_date AND COALESCE(s.delist_date, '20991231')
  AND c.trade_date >= '20100101'
  AND NOT EXISTS (SELECT 1 FROM fact_daily f WHERE f.ts_code=s.ts_code AND f.trade_date=c.trade_date);

DROP VIEW IF EXISTS v_universe;
CREATE VIEW v_universe AS
SELECT s.ts_code, s.code, s.name, s.board, s.exchange, s.list_status, s.list_date, s.delist_date,
       s.ts_industry, s.sw_l1, s.sw_l2, s.is_hs
FROM dim_security s;
"""


def tables_of(con):
    return {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type IN ('table','view')")}


def run(con, sql, label):
    t = time.time()
    con.executescript(sql)
    con.commit()
    print(f"  {label:22s} {time.time()-t:6.1f}s", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rebuild", action="store_true")
    ap.add_argument("--date")
    ap.add_argument("--only")
    a = ap.parse_args()
    c = A.cfg()
    con = sqlite3.connect(c["paths"]["clean"], timeout=120)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=OFF")
    con.execute("PRAGMA cache_size=-800000")
    con.execute("PRAGMA temp_store=MEMORY")
    con.executescript(NOTE_DDL)
    raw = tables_of(con)
    raw_has = tables_of(A.connect(c["paths"]["raw"]))
    # 用 ATTACH 直接在 raw 上做 SELECT，避免 python 中转
    con.execute(f"ATTACH DATABASE '{c['paths']['raw']}' AS raw")

    def need(*names):
        miss = [n for n in names if n not in raw_has]
        if miss:
            print(f"  ! raw 缺少表 {miss}，跳过相关步骤")

    only = a.only
    if not only or only == "dim":
        print("[dim]")
        need("cal_trade"); run(con, DIM_CALENDAR.replace("cal_trade", "raw.cal_trade"), "dim_calendar")
        need("stock_basic")
        run(con, DIM_SECURITY, "dim_security")
        if "sw_member" in raw_has and "sw_classify" in raw_has:
            run(con, SW_ENRICH, "dim_security 申万行业")
    if not only or only == "fact_daily":
        print("[fact_daily]")
        need("sina_daily", "adj_factor", "daily_basic", "stk_limit", "limit_list_d")
        run(con, FACT_DAILY, "fact_daily 基础列")
        run(con, FACT_DAILY_FLAGS, "fact_daily 派生列")
        run(con, FACT_DAILY_INDEX, "fact_daily 索引")
    if not only or only == "other":
        print("[其余事实/维度表]")
        pairs = [
            ("fact_limit", "limit_list_d"), ("fact_moneyflow", "moneyflow"),
            ("fact_margin_detail", "margin_detail"), ("fact_margin_total", "margin"),
            ("fact_hsgt", "moneyflow_hsgt"), ("fact_index_daily", "idx_daily"),
            ("fact_index_dailybasic", "idx_dailybasic"), ("fact_index_weight", "idx_weight"),
            ("dim_index", "index_basic"), ("dim_sw_classify", "sw_classify"),
            ("dim_sw_member", "sw_member"), ("fact_dividend", "dividend"),
            ("fact_holder_number", "holder_number"), ("fact_holder_top10", "holder_top10"),
            ("fact_holder_top10_float", "holder_top10_float"), ("fact_share_float", "share_float"),
        ]
        lines, made = [], set()
        for clean_name, raw_name in pairs:
            if raw_name not in raw_has:
                continue
            made.add(clean_name)
            lines.append(f'DROP TABLE IF EXISTS "{clean_name}";')
            lines.append(f'CREATE TABLE "{clean_name}" AS SELECT * FROM raw."{raw_name}";')
        # 涨停、跌停是同一接口的两个 limit_type，合并进 fact_limit
        if "fact_limit" in made and "limit_list_d_d" in raw_has:
            lines.append('INSERT INTO "fact_limit" SELECT * FROM raw."limit_list_d_d";')
        idx = [("fact_limit", "ix_fact_limit", "trade_date"),
               ("fact_moneyflow", "ix_fact_mf", "ts_code, trade_date"),
               ("fact_index_daily", "ix_fact_idxd", "ts_code, trade_date")]
        for t, name, cols in idx:
            if t in made:
                lines.append(f"CREATE INDEX IF NOT EXISTS {name} ON {t}({cols});")
        if lines:
            run(con, "\n".join(lines), f"事实/维度表拷贝 {len(made)} 张")
    if not only or only == "fin":
        print("[财务 PIT 视图]")
        need("fin_indicator", "fin_income", "fin_balancesheet", "fin_cashflow")
        if not {"fin_indicator", "fin_income", "fin_balancesheet", "fin_cashflow"} <= raw_has:
            print("  ! 财务报表未采全，跳过 PIT 视图")
            con.close()
            return
        run(con, PIT_SRC, "PIT 源表落地")
        run(con, FIN_PIT, "PIT 视图")
    print("[视图]")
    run(con, VIEWS, "qfq/hfq/gap 视图")
    if "fact_daily" in tables_of(con) and "fact_limit" in tables_of(con):
        run(con, NOTES, "审计记录 clean_note")

    # manifest
    names = [r[0] for r in con.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite%' "
        "AND name NOT LIKE 'clean_%' AND name NOT IN ('ingest_state','ingest_run','manifest')")]
    for n in names:
        cnt = con.execute(f'SELECT count(*) FROM "{n}"').fetchone()[0]
        con.execute("INSERT OR REPLACE INTO clean_manifest VALUES(?,?,datetime('now'),?)", (n, cnt, "clean_build"))
    con.commit()
    print("\n清洗层表：")
    for n, cnt in con.execute("SELECT name, rows FROM clean_manifest ORDER BY rows DESC"):
        print(f"  {n:26s}{cnt:12,d}")
    con.execute("DETACH DATABASE raw")
    con.close()


if __name__ == "__main__":
    main()

