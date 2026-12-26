#!/usr/bin/env bash
# 一键顺序跑全量（单线程、断点续跑）。中断后原样重跑即可接着干。
# 用法：bash run_queue.sh [起始步骤号 1-8]
#   起始步骤也可写入 ~/.holdwell/data/.queue_start（守护重启时沿用，避免重跑已完成的前序步骤）
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
PY="$HOME/.holdwell/.venv/bin/python"
DATA="$HOME/.holdwell/data"
LOG_DIR="$DATA/logs"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/queue_$(date +%Y%m%d).log"
START="${1:-$(cat "$DATA/.queue_start" 2>/dev/null || echo 1)}"

say() { echo "[$(date '+%F %T')] $*" | tee -a "$LOG"; }

say "=== queue start (from step $START) ==="

if [ "$START" -le 1 ]; then
  say "1/8 新浪全历史价格"
  "$PY" "$HERE/sina_price.py" >>"$LOG" 2>&1
  "$PY" "$HERE/sina_price.py" --retry-fail >>"$LOG" 2>&1
fi

if [ "$START" -le 2 ]; then
  say "2/8 价格配套：stk_limit / adj_factor / limit_list_d / suspend_d"
  "$PY" "$HERE/ashare.py" fetch --group price >>"$LOG" 2>&1
fi

if [ "$START" -le 3 ]; then
  say "3/8 指数：idx_daily / idx_dailybasic / idx_weight"
  "$PY" "$HERE/ashare.py" fetch --group index >>"$LOG" 2>&1
fi

if [ "$START" -le 4 ]; then
  say "4/8 行业分类（申万）"
  "$PY" "$HERE/ashare.py" fetch --group ext >>"$LOG" 2>&1
fi

if [ "$START" -le 5 ]; then
  say "5/8 财务：指标 + 三表 + 快报 + 预告 + 分红"
  "$PY" "$HERE/ashare.py" fetch --group fin >>"$LOG" 2>&1
fi

if [ "$START" -le 6 ]; then
  say "6/8 股东与股本"
  "$PY" "$HERE/ashare.py" fetch --group holder >>"$LOG" 2>&1
fi

if [ "$START" -le 7 ]; then
  say "7/8 资金：hsgt / 融资融券 / 个股资金流"
  "$PY" "$HERE/ashare.py" fetch --group money >>"$LOG" 2>&1
fi

if [ "$START" -le 8 ]; then
  say "8/8 估值市值换手（daily_basic 1995 起，最慢的一步放最后）"
  "$PY" "$HERE/ashare.py" fetch --group valuation >>"$LOG" 2>&1
fi

echo 1 > "$DATA/.queue_start"
touch "$DATA/.queue.done_$(date +%Y%m%d)"
say "=== queue done ==="
