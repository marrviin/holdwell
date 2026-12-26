#!/usr/bin/env python3
"""ashare 本地量化数据管道 —— 采集引擎（原始层，只增不改）。

设计要点
  * 两张库：ashare_raw.db（本脚本写入，tushare/新浪原样落库）、ashare_clean.db（clean_build.py 派生）
  * 列名保持 tushare 原生字段（ts_code / trade_date ...），清洗层再统一改名，避免采集端做映射
  * 表结构首个 DataFrame 自动建表（数值型→REAL，其余→TEXT），新增字段自动 ALTER
  * 所有作业状态写 ingest_state，任何中断都能 `--job X` 原地续跑
  * 单线程 + 0.75s 节流（中转方硬要求），吞吐 2~3 次/秒上限

常用
  ashare.py init                     # 建库、建状态表
  ashare.py jobs                     # 列出作业与分组
  ashare.py fetch --group dim        # 跑维度层
  ashare.py fetch --job stk_limit    # 单作业续跑
  ashare.py status                   # 各表进度
  ashare.py expire                   # token 剩余时间
"""
import argparse
import os
import re
import shutil
import sqlite3
import sys
import time
import traceback
from datetime import datetime, timedelta

import pandas as pd
import yaml

# True 时把 ingest_state 里的 empty 也当作未完成，重新请求（默认 False）
RETRY_EMPTY = False

HOME = os.path.expanduser("~")
SKILL_DIR = os.path.dirname(os.path.abspath(__file__))
CFG_PATH = os.environ.get("ASHARE_CFG", os.path.join(HOME, ".holdwell/config/ashare.yaml"))
JOBS_PATH = os.path.join(SKILL_DIR, "jobs.yaml")

STATE_DDL = """
CREATE TABLE IF NOT EXISTS ingest_state(
  job TEXT NOT NULL,
  key TEXT NOT NULL,
  status TEXT,           -- ok / fail
  rows INTEGER,
  secs REAL,
  ts TEXT,
  err TEXT,
  PRIMARY KEY(job,key)
);
CREATE TABLE IF NOT EXISTS ingest_run(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT, started TEXT, finished TEXT, keys_done INTEGER, rows INTEGER, err TEXT
);
CREATE TABLE IF NOT EXISTS manifest(
  table_name TEXT PRIMARY KEY, rows INTEGER, updated_at TEXT, note TEXT
);
"""


def cfg():
    with open(CFG_PATH, encoding="utf-8") as f:
        c = yaml.safe_load(f)
    c["paths"] = {k: os.path.expanduser(v) for k, v in c["paths"].items()}
    return c


def jobs():
    with open(JOBS_PATH, encoding="utf-8") as f:
        return yaml.safe_load(f)


def now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


# ---------------------------------------------------------------- tushare
class TS:
    """tushare 调用封装：节流 + 分级退避 + 参数错误快速失败。

    限速三层：
      1) 固定最小间隔 throttle（默认 0.75 s，中转方硬要求）
      2) 每分钟请求上限 max_per_min（默认 180，正常根本撞不到，防脚本被改快）
      3) 命中限频报错时指数退避：20s → 40s → 60s → 90s，最多 8 次
    参数类错误（字段拼错/缺必填）直接抛，不做无意义重试，也不占退避预算。
    """

    RATE_KEYS = ("超过访问频率", "每分钟", "访问该接口", "rate limit", "too many", "频率")
    PARAM_KEYS = ("参数", "fields", "不能为空", "无效", "不存在", "权限", "积分")

    def __init__(self, c, throttle=None):
        import tushare as ts

        self.pro = ts.pro_api(c["tushare"]["token"])
        self.pro._DataApi__http_url = c["tushare"]["endpoint"]
        self.throttle = float(throttle if throttle is not None else c["tushare"].get("throttle", 0.75))
        self.max_per_min = int(c["tushare"].get("max_per_min", 180))
        self.retry = max(int(c["tushare"].get("retry", 4)), 8)
        self._last = 0.0
        self._recent = []
        self.calls = 0
        self.throttled = 0

    def _wait(self):
        gap = time.time() - self._last
        if gap < self.throttle:
            time.sleep(self.throttle - gap)
        now = time.time()
        self._recent = [t for t in self._recent if now - t < 60]
        if len(self._recent) >= self.max_per_min:
            sleep = 60 - (now - self._recent[0]) + 0.5
            print(f"    [throttle] 本分钟已 {len(self._recent)} 次，暂停 {sleep:.0f}s", flush=True)
            time.sleep(sleep)
            self._recent = []
        self._recent.append(time.time())
        self._last = time.time()

    def call(self, api, **kw):
        last = None
        for i in range(self.retry):
            self._wait()
            try:
                self.calls += 1
                df = getattr(self.pro, api)(**{k: v for k, v in kw.items() if v is not None})
                if df is None:
                    return pd.DataFrame()
                return df
            except Exception as e:  # noqa: BLE001
                last = e
                msg = str(e)
                if any(k in msg for k in self.RATE_KEYS):
                    self.throttled += 1
                    back = min(20 * (i + 1), 90)
                    print(f"    [throttle] {api} 命中限频，退避 {back}s（第 {i+1} 次）", flush=True)
                    time.sleep(back)
                    continue
                if any(k in msg for k in self.PARAM_KEYS):
                    raise  # 参数/权限错误：重试无意义
                time.sleep(min(3 * (i + 1), 15))
        raise last


# ---------------------------------------------------------------- sqlite
def connect(path):
    con = sqlite3.connect(path, timeout=60)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=NORMAL")
    return con


def _sqltype(s: pd.Series) -> str:
    if pd.api.types.is_numeric_dtype(s) and not pd.api.types.is_bool_dtype(s):
        return "REAL"
    return "TEXT"


def ensure_table(con, table, df, pk):
    cur = con.execute(f"PRAGMA table_info({table})")
    existing = [r[1] for r in cur.fetchall()]
    if not existing:
        cols = []
        for c in df.columns:
            t = _sqltype(df[c])
            if c in (pk or []):
                cols.append(f'"{c}" {t} NOT NULL')
            else:
                cols.append(f'"{c}" {t}')
        pk_sql = f", PRIMARY KEY({','.join('\"%s\"' % p for p in pk)})" if pk else ""
        con.execute(f'CREATE TABLE IF NOT EXISTS "{table}" ({", ".join(cols)}{pk_sql})')
        con.commit()
        return
    # 自动补列
    for c in df.columns:
        if c not in existing:
            con.execute(f'ALTER TABLE "{table}" ADD COLUMN "{c}" {_sqltype(df[c])}')
    con.commit()


def _cell(v):
    if v is None:
        return None
    if isinstance(v, float) and v != v:
        return None
    if isinstance(v, (pd.Timestamp, datetime)):
        return v.strftime("%Y%m%d")
    return v


def upsert(con, table, df, pk):
    if df is None or len(df) == 0:
        return 0
    df = df.copy()
    for c in df.columns:
        if df[c].dtype == object:
            df[c] = df[c].map(lambda x: x.strip() if isinstance(x, str) else x)
    if pk:
        for p in pk:
            if p not in df.columns:
                raise ValueError(f"{table} 主键字段缺列: {p}（返回列: {list(df.columns)[:8]}...）")
        df = df.dropna(subset=[p for p in pk if p in df.columns])
        if len(df) == 0:
            return 0
        df = df.drop_duplicates(subset=pk, keep="last")
    ensure_table(con, table, df, pk)
    tcols = {r[1] for r in con.execute(f'PRAGMA table_info("{table}")')}
    cols = [c for c in df.columns if c in tcols]
    sql = f'INSERT OR REPLACE INTO "{table}" ({",".join(chr(34)+c+chr(34) for c in cols)}) VALUES ({",".join(["?"] * len(cols))})'
    rows = [tuple(_cell(v) for v in rec) for rec in df[cols].itertuples(index=False, name=None)]
    con.executemany(sql, rows)
    con.commit()
    return len(rows)


def state_get(con, job):
    # 默认把 empty 也视为「已处理」，否则每次增量都会把所有空结果重拉一遍
    st = ("ok",) if RETRY_EMPTY else ("ok", "empty")
    q = "SELECT key FROM ingest_state WHERE job=? AND status IN (%s)" % ",".join("?" * len(st))
    return {r[0] for r in con.execute(q, (job, *st))}


def state_put(con, job, key, status, rows, secs, err=None):
    con.execute(
        "INSERT OR REPLACE INTO ingest_state VALUES(?,?,?,?,?,?,?)",
        (job, str(key), status, int(rows or 0), round(secs, 1), now(), (err or "")[:400]),
    )
    con.commit()


# ---------------------------------------------------------------- 基础数据
def trading_days(con, since, end, ts=None, cfg_=None):
    con.executescript(STATE_DDL)
    have = con.execute(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='cal_trade'"
    ).fetchone()[0]
    if not have:
        if ts is None:
            return []
        df = ts.call("trade_cal", exchange="SSE", start_date=cfg_["range"]["calendar_since"], end_date="20271231")
        upsert(con, "cal_trade", df, ["exchange", "cal_date"])
    rows = [
        r[0]
        for r in con.execute(
            "SELECT DISTINCT cal_date FROM cal_trade WHERE is_open=1 AND cal_date BETWEEN ? AND ? ORDER BY cal_date",
            (since, end),
        )
    ]
    return rows


def stock_codes(con):
    have = con.execute("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='stock_basic'").fetchone()[0]
    if not have:
        raise SystemExit("stock_basic 还没拉，先跑 --group dim")
    rows = con.execute(
        "SELECT ts_code, list_date, delist_date FROM stock_basic WHERE list_date IS NOT NULL ORDER BY ts_code"
    ).fetchall()
    return rows


def industry_codes(con):
    have = con.execute("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='sw_classify'").fetchone()[0]
    if not have:
        return []
    return [(r[0], None, None) for r in con.execute("SELECT DISTINCT index_code FROM sw_classify")]


def index_codes():
    p = os.path.join(SKILL_DIR, "index_codes.txt")
    if not os.path.exists(p):
        return []
    out = []
    for line in open(p, encoding="utf-8"):
        line = line.split("#")[0].strip()
        if line:
            out.append((line, None, None))
    return out


# ---------------------------------------------------------------- 三种模式
def run_static(ts, con, job_name, spec, cfg_, limit=None):
    pk = spec.get("pk")
    fields = spec.get("fields")
    page = int(spec.get("page") or 0)
    calls = spec.get("calls") or [{}]
    if spec.get("full"):
        con.execute(f'DROP TABLE IF EXISTS "{job_name}"')
        con.commit()
    done = 0
    for i, args in enumerate(calls):
        if limit and done >= limit:
            break
        t0 = time.time()
        if page:
            parts, offset = [], 0
            while True:
                df = ts.call(spec["api"], **args, limit=page, offset=offset, fields=fields)
                if df is None or df.empty:
                    break
                parts.append(df)
                if len(df) < page:
                    break
                offset += page
            df = pd.concat(parts, ignore_index=True) if parts else pd.DataFrame()
        else:
            df = ts.call(spec["api"], **args, fields=fields)
        n = upsert(con, job_name, df, pk)
        state_put(con, job_name, f"call{i}", "ok", n, time.time() - t0)
        print(f"  [{job_name}] call{i} {args} → {n} 行 {time.time()-t0:.1f}s", flush=True)
        done += 1
    return done


def run_by_date(ts, con, job_name, spec, cfg_, limit=None, end=None):
    since = str(spec.get("since") or cfg_["range"]["since"])
    end = end or datetime.now().strftime("%Y%m%d")
    dates = trading_days(con, since, end, ts, cfg_)
    if spec.get("mode") == "by_month":
        m = {}
        for d in dates:
            m[d[:6]] = d
        dates = [m[k] for k in sorted(m)]
    done = state_get(con, job_name)
    todo = [d for d in dates if d not in done]
    if limit:
        todo = todo[:limit]
    print(f"  [{job_name}] 目标 {len(dates)} 期，待补 {len(todo)}", flush=True)
    pk, args = spec.get("pk"), (spec.get("args") or {})
    fields = spec.get("fields")
    t0, rows = time.time(), 0
    for i, d in enumerate(todo, 1):
        s = time.time()
        try:
            df = ts.call(spec["api"], trade_date=d, fields=fields, **args)
            n = upsert(con, job_name, df, pk)
            rows += n
            state_put(con, job_name, d, "ok" if n else "empty", n, time.time() - s)
        except Exception as e:  # noqa: BLE001
            state_put(con, job_name, d, "fail", 0, time.time() - s, str(e))
            print(f"    {d} FAIL {str(e)[:100]}", flush=True)
        if i % 20 == 0 or i == len(todo):
            el = time.time() - t0
            rate = i / el
            eta = (len(todo) - i) / rate / 60 if rate else 0
            print(f"    {i}/{len(todo)} 累计 {rows:,} 行  {rate:.2f} 期/s  ETA {eta:.0f} min", flush=True)
    return len(todo)


def run_by_stock(ts, con, job_name, spec, cfg_, limit=None, end=None):
    kind = spec.get("codes", "stock")
    if kind == "stock":
        codes = stock_codes(con)
    elif kind == "index":
        codes = index_codes()
    elif kind == "industry":
        codes = industry_codes(con)
    else:
        codes = []
    end = end or datetime.now().strftime("%Y%m%d")
    done = state_get(con, job_name)
    todo = [c for c in codes if c[0] not in done]
    if limit:
        todo = todo[:limit]
    print(f"  [{job_name}] 标的 {len(codes)}，待补 {len(todo)}", flush=True)
    pk, page = spec.get("pk"), int(spec.get("page") or 6000)
    fields = spec.get("fields")
    code_param = spec.get("code_param", "ts_code")
    no_range = bool(spec.get("no_range"))
    t0, rows = time.time(), 0
    for i, (code, ld, dd) in enumerate(todo, 1):
        s, got = time.time(), 0
        start = (ld or "19901219").replace("-", "")
        stop = (dd or end).replace("-", "") or end
        try:
            offset = 0
            while True:
                kw = {code_param: code}
                if not no_range:
                    kw.update(start_date=start, end_date=stop)
                try:
                    df = ts.call(spec["api"], **kw, limit=page, offset=offset, fields=fields)
                except Exception:  # 该接口不支持 limit/offset，退回单次
                    df = ts.call(spec["api"], **kw, fields=fields)
                    got += upsert(con, job_name, df, pk)
                    break
                if df is None or df.empty:
                    break
                got += upsert(con, job_name, df, pk)
                if len(df) < page:
                    break
                offset += page
            rows += got
            state_put(con, job_name, code, "ok" if got else "empty", got, time.time() - s)
        except Exception as e:  # noqa: BLE001
            state_put(con, job_name, code, "fail", 0, time.time() - s, str(e))
            print(f"    {code} FAIL {str(e)[:100]}", flush=True)
        if i % 50 == 0 or i == len(todo):
            el = time.time() - t0
            rate = i / el
            eta = (len(todo) - i) / rate / 60 if rate else 0
            print(f"    {i}/{len(todo)} 累计 {rows:,} 行  {rate:.2f} 票/s  ETA {eta:.0f} min", flush=True)
    return len(todo)


# ---------------------------------------------------------------- 命令
def cmd_init(a):
    c = cfg()
    os.makedirs(os.path.dirname(c["paths"]["raw"]), exist_ok=True)
    os.makedirs(c["paths"]["logs"], exist_ok=True)
    for key in ("raw", "clean"):
        con = connect(c["paths"][key])
        con.executescript(STATE_DDL)
        con.commit()
        con.close()
        print(f"init {key}: {c['paths'][key]}")


def cmd_jobs(a):
    j = jobs()
    print("作业        模式      分组        说明")
    for name, spec in j["jobs"].items():
        flag = " (disabled)" if spec.get("disabled") else ""
        print(f"{name:18s} {spec['mode']:9s} {spec.get('group',''):10s} api={spec['api']}{flag}")
    print("\n分组：")
    for g, lst in j["groups"].items():
        print(f"  {g:10s} {', '.join(lst)}")


def cmd_expire(a):
    c = cfg()
    ts = TS(c)
    print(ts.pro.token_expire().to_string(index=False))
    print("剩余天数判断见上；接口耗时参考 ingest_state")


def _run_names(j, a):
    if a.job:
        return [a.job]
    if a.group:
        return j["groups"][a.group]
    if a.all:
        return [k for k, v in j["jobs"].items() if not v.get("disabled")]
    raise SystemExit("需要 --job / --group / --all")


def cmd_fetch(a):
    c = cfg()
    j = jobs()
    con = connect(c["paths"]["raw"])
    con.executescript(STATE_DDL)
    names = _run_names(j, a)
    ts = TS(c, throttle=getattr(a, "throttle", None))
    for name in names:
        spec = j["jobs"][name]
        if spec.get("disabled") and not a.force:
            print(f"[{name}] 已禁用，跳过（--force 可强跑）")
            continue
        t0 = time.time()
        if spec["mode"] == "static":
            n = run_static(ts, con, name, spec, c, a.limit)
        elif spec["mode"] in ("by_date", "by_month"):
            n = run_by_date(ts, con, name, spec, c, a.limit, a.end)
        elif spec["mode"] == "by_stock":
            n = run_by_stock(ts, con, name, spec, c, a.limit, a.end)
        else:
            raise SystemExit(f"未知模式 {spec['mode']}")
        el = time.time() - t0
        print(f"[{name}] 完成 {n} 单元，{el/60:.1f} min，请求 {ts.calls} 次，退避 {ts.throttled} 次", flush=True)
        if a.fail_fast:
            bad = con.execute("SELECT count(*) FROM ingest_state WHERE job=? AND status='fail'", (name,)).fetchone()[0]
            if bad and not a.continue_on_error:
                print(f"[{name}] 有 {bad} 个失败单元，按 fail-fast 退出", flush=True)
                break
    con.close()


def cmd_status(a):
    c = cfg()
    con = connect(c["paths"]["raw"])
    rows = con.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'ingest%' AND name NOT LIKE 'sqlite%' AND name!='manifest' ORDER BY name"
    ).fetchall()
    print(f"{'表':22s}{'行数':>12s}  {'覆盖':>18s}  {'采集单元':>8s}")
    for (t,) in rows:
        n = con.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0]
        cols = [r[1] for r in con.execute(f'PRAGMA table_info("{t}")')]
        dcol = "trade_date" if "trade_date" in cols else ("cal_date" if "cal_date" in cols else None)
        span = ""
        if dcol and n:
            lo, hi = con.execute(f'SELECT min({dcol}), max({dcol}) FROM "{t}"').fetchone()
            span = f"{lo}~{hi}"
        done = con.execute("SELECT count(*) FROM ingest_state WHERE job=? AND status IN ('ok','empty')", (t,)).fetchone()[0]
        total = con.execute("SELECT count(*) FROM ingest_state WHERE job=?", (t,)).fetchone()[0]
        print(f"{t:22s}{n:12,d}  {span:18s}  {done}/{total:6d}")
    fails = con.execute(
        "SELECT job, count(*) FROM ingest_state WHERE status='fail' GROUP BY job"
    ).fetchall()
    if fails:
        print("\n失败单元：")
        for job, n in fails:
            print(f"  {job}: {n}")
            for key, err in con.execute(
                "SELECT key, err FROM ingest_state WHERE job=? AND status='fail' ORDER BY ts DESC LIMIT 3", (job,)
            ):
                print(f"    {key}  {err[:110]}")
    print(f"\nraw db: {c['paths']['raw']}  {os.path.getsize(c['paths']['raw'])/1e9:.2f} GB")
    con.close()


def cmd_reset(a):
    """清掉某作业的采集状态（重拉），不动已有数据。"""
    c = cfg()
    con = connect(c["paths"]["raw"])
    if a.job:
        con.execute("DELETE FROM ingest_state WHERE job=?", (a.job,))
        print(f"清空 {a.job} 的采集状态")
    con.commit()
    con.close()


def main():
    ap = argparse.ArgumentParser(description="ashare 采集引擎")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init").set_defaults(fn=cmd_init)
    sub.add_parser("jobs").set_defaults(fn=cmd_jobs)
    sub.add_parser("status").set_defaults(fn=cmd_status)
    sub.add_parser("expire").set_defaults(fn=cmd_expire)
    f = sub.add_parser("fetch")
    f.add_argument("--job")
    f.add_argument("--group")
    f.add_argument("--all", action="store_true")
    f.add_argument("--limit", type=int, help="本轮最多处理的采集单元数（按日/按票）")
    f.add_argument("--end")
    f.add_argument("--force", action="store_true")
    f.add_argument("--retry-empty", action="store_true", help="把 empty 状态也重拉一遍（默认跳过）")
    f.add_argument("--fail-fast", action="store_true")
    f.add_argument("--continue-on-error", action="store_true")
    f.add_argument("--throttle", type=float, help="覆盖配置里的最小请求间隔（秒）")
    f.set_defaults(fn=cmd_fetch)
    r = sub.add_parser("reset")
    r.add_argument("--job")
    r.set_defaults(fn=cmd_reset)
    a = ap.parse_args()
    global RETRY_EMPTY
    RETRY_EMPTY = bool(getattr(a, "retry_empty", False))
    a.fn(a)


if __name__ == "__main__":
    main()
