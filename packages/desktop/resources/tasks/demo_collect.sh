#!/bin/bash
# demo_collect.sh — 演示采集任务：生成模拟日线写入独立 demo.db，逐步输出进度。
# 与 ashare 管道完全独立，仅用于验证任务执行链路。
# 用法: demo_collect.sh [--days N] [--fail-at K] [--db PATH]
#   --days N     采集天数（默认 10，每天一步、间隔 1s）
#   --fail-at K  在第 K 步模拟上游报错退出（验证失败路径）
#   --db PATH    产出库路径（默认 ~/.holdwell/tasks/demo.db）
set -u

DB="$HOME/.holdwell/tasks/demo.db"
DAYS=10
FAIL_AT=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --days) DAYS="$2"; shift 2 ;;
    --fail-at) FAIL_AT="$2"; shift 2 ;;
    --db) DB="$2"; shift 2 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

mkdir -p "$(dirname "$DB")"
sqlite3 "$DB" "CREATE TABLE IF NOT EXISTS demo_quote(
  ts_code TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  close REAL NOT NULL,
  volume INTEGER NOT NULL,
  PRIMARY KEY(ts_code, trade_date)
);"

CODES="DEMO001 DEMO002 DEMO003"
for i in $(seq 1 "$DAYS"); do
  if [[ "$FAIL_AT" -gt 0 && "$i" -eq "$FAIL_AT" ]]; then
    echo "[error] 模拟失败：第 $i 步上游接口报错" >&2
    exit 1
  fi
  D=$(date -v-"${i}"d +%Y-%m-%d)
  for C in $CODES; do
    CLOSE=$(awk -v s="$i" -v c="$C" 'BEGIN{srand(s*7+length(c)); printf "%.2f", 10+rand()*90}')
    VOL=$(( (RANDOM % 9000 + 1000) * 100 ))
    sqlite3 "$DB" "INSERT OR REPLACE INTO demo_quote(ts_code,trade_date,close,volume) VALUES('$C','$D',$CLOSE,$VOL);"
  done
  echo "[progress] done=$i total=$DAYS note=已采集 ${D}（3 只标的）"
  sleep 1
done

ROWS=$(sqlite3 "$DB" "SELECT COUNT(*) FROM demo_quote;")
echo "[done] demo_quote 共 $ROWS 行"