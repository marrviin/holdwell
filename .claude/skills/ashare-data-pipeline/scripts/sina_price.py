#!/usr/bin/env python3
"""新浪日线采集（价格主源）。

为什么价格走新浪而不是 tushare：
  * 新浪 stock_zh_a_hist_sina 一次给全历史，0.85 s/只，5,929 只约 1.5 h
  * tushare daily 只能按交易日拉，16 s/日 × 8,600 日 ≈ 38 h，同样数据贵 25 倍
  * 新浪 close 已与腾讯/同花顺/Wind 对账（12 万行 0.197% 差异，集中在 2001 年前）

写入：raw db 的 sina_daily（不复权，含 outstanding_share / turnover 原始字段）
用法：
  sina_price.py --limit 20          # 试跑
  sina_price.py                     # 全量/续跑
  sina_price.py --codes 600519,000001
  sina_price.py --today             # 只补最新一根（日更）
"""
import argparse
import importlib.util
import os
import sys
import time

import akshare as ak
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("ash", os.path.join(HERE, "ashare.py"))
A = importlib.util.module_from_spec(spec)
spec.loader.exec_module(A)

COLS = ["ts_code", "trade_date", "open", "high", "low", "close", "volume", "amount",
        "outstanding_share", "turnover"]
PK = ["ts_code", "trade_date"]


def symbol_of(ts_code):
    code, ex = ts_code.split(".")
    if ex == "SH":
        return "sh" + code
    if ex == "SZ":
        return "sz" + code
    return "bj" + code


def fetch_one(symbol):
    df = ak.stock_zh_a_hist_sina(symbol=symbol)
    if df is None or df.empty:
        return pd.DataFrame(columns=COLS)
    df = df.copy()
    df["ts_code"] = symbol[2:] and None  # 占位，后面覆盖
    return df


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int)
    ap.add_argument("--codes", help="逗号分隔 6 位代码，只跑这些")
    ap.add_argument("--today", action="store_true", help="只补最近 3 根（日更模式）")
    ap.add_argument("--retry-fail", action="store_true", help="只重跑失败单元")
    ap.add_argument("--delay", type=float, default=0.0, help="每只之间的额外间隔（秒），被限流时调大")
    a = ap.parse_args()

    c = A.cfg()
    con = A.connect(c["paths"]["raw"])
    con.executescript(A.STATE_DDL)
    rows = [r for r in A.stock_codes(con) if r[0][0].isdigit()]  # 跳过 T600018.SH 这类非真实代码
    if a.codes:
        want = {x.strip() for x in a.codes.split(",")}
        rows = [r for r in rows if r[0].split(".")[0] in want]

    job = "sina_daily"
    done = A.state_get(con, job)
    todo = [r for r in rows if r[0] not in done] if not a.today else rows
    if a.retry_fail:
        fails = [r[0] for r in con.execute(
            "SELECT key FROM ingest_state WHERE job=? AND status='fail'", (job,))]
        todo = [r for r in rows if r[0] in set(fails)]
    if a.limit:
        todo = todo[: a.limit]
    print(f"[sina_daily] 标的 {len(rows)}，待补 {len(todo)}", flush=True)

    t0, n_rows, ok, bad = time.time(), 0, 0, 0
    for i, (ts_code, *_rest) in enumerate(todo, 1):
        s = time.time()
        try:
            df = ak.stock_zh_a_hist_sina(symbol=symbol_of(ts_code))
            if df is None or df.empty:
                A.state_put(con, job, ts_code, "empty", 0, time.time() - s)
                continue
            df = df.rename(columns={"date": "trade_date", "volume": "volume"})
            df["ts_code"] = ts_code
            df["trade_date"] = pd.to_datetime(df["trade_date"]).dt.strftime("%Y%m%d")
            if a.today:
                df = df.tail(3)
            n = A.upsert(con, "sina_daily", df[COLS], PK)
            n_rows += n
            ok += 1
            A.state_put(con, job, ts_code, "ok", n, time.time() - s)
        except Exception as e:  # noqa: BLE001
            bad += 1
            A.state_put(con, job, ts_code, "fail", 0, time.time() - s, str(e))
            print(f"    {ts_code} FAIL {str(e)[:90]}", flush=True)
        if a.delay:
            time.sleep(a.delay)
        if i % 100 == 0 or i == len(todo):
            el = time.time() - t0
            rate = i / el
            eta = (len(todo) - i) / rate / 60 if rate else 0
            print(f"    {i}/{len(todo)} 累计 {n_rows:,} 行  ok={ok} fail={bad}  "
                  f"{rate:.2f} 只/s  ETA {eta:.0f} min", flush=True)
    con.close()
    print(f"[sina_daily] 完成：{n_rows:,} 行，ok={ok} fail={bad}", flush=True)


if __name__ == "__main__":
    main()
