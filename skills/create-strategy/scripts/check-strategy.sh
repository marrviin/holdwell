#!/usr/bin/env bash
# 策略三重门禁。用法：
#   bash skills/create-strategy/scripts/check-strategy.sh <strategy-dir> <week> <as-of>
# 例：bash skills/create-strategy/scripts/check-strategy.sh s02-vol-compress 2026-W48 2026-11-27
set -uo pipefail

STR="${1:-}"
WEEK="${2:-}"
ASOF="${3:-}"

if [[ -z "$STR" || -z "$WEEK" || -z "$ASOF" ]]; then
  echo "用法: bash skills/create-strategy/scripts/check-strategy.sh <strategy-dir> <week(YYYY-Wnn)> <as-of(YYYY-MM-DD)>" >&2
  exit 4
fi

cd "$(dirname "$0")/../../.." || exit 1
FIN="./bin/fin"
FAIL=0

step() { printf '\n=== %s ===\n' "$1"; }
err()  { echo "  ✗ $1" >&2; FAIL=1; }

step "0. 目录形态"
DIR="packages/strategies/$STR"
for f in SKILL.md strategy.yaml strategy.ts changelog.yaml universe.yaml; do
  [[ -f "$DIR/$f" ]] || err "缺少 $DIR/$f"
done
for junk in package.json node_modules src; do
  [[ -e "$DIR/$junk" ]] && err "$DIR 混入了 $junk（skill 目录不允许包结构）"
done

step "1. 池子是否落在快照里"
SNAP=$(ls -1 .output/snapshots 2>/dev/null | tail -1)
if [[ -z "$SNAP" ]]; then
  echo "  ! 无快照，跳过（先 fin data fixture 或 ingest）"
else
python3 - "$STR" "$SNAP" <<'PY' || err "标的池在快照里缺数据（先 fin data ingest）"
import json, re, sys
d, snap = sys.argv[1], sys.argv[2]
codes = re.findall(r"code:\s*(\d{6})", open(f"packages/strategies/{d}/universe.yaml").read())
meta = json.load(open(f".output/snapshots/{snap}/meta.json"))
missing = [c for c in codes if c not in meta["codes"]]
print(f"  池 {len(codes)} 个代码，快照 {snap} 覆盖 {len(codes)-len(missing)}")
if missing:
    print("  快照里缺:", ",".join(missing)); sys.exit(1)
PY
fi
$FIN strategy validate || err "strategy validate 失败"

step "2. 出单预演 --dry（不落盘）"
$FIN order build --strategy "$STR" --week "$WEEK" --as-of "$ASOF" --dry || err "dry build 失败（信号层或 schema 有问题）"

step "3. 正式出单 + 校验"
if $FIN order build --strategy "$STR" --week "$WEEK" --as-of "$ASOF"; then
  ORDER=".output/orders/$WEEK/$STR.json"
  [[ -f "$ORDER" ]] || err "预期产物不存在: $ORDER"
  $FIN order validate --file "$ORDER" || err "order validate 失败（结构/仓位/哈希）"
else
  err "order build 失败"
fi

step "4. 12 周回放 frozen"
$FIN replay --strategy "$STR" --from 2026-W37 --weeks 12 --snapshot "$ASOF" || err "frozen 回放失败"

step "5. 12 周回放 experiment（对照）"
$FIN replay --strategy "$STR" --from 2026-W37 --weeks 12 --snapshot "$ASOF" --params experiment || echo "  ! experiment 未跑通（可先留空 variants）" >&2

step "6. 四数汇总（最近两次回放）"
python3 - "$STR" <<'PY' || true
import json, glob, os, sys
strategy = sys.argv[1]
files = sorted(glob.glob('.output/replay/*/summary.json'), key=os.path.getmtime)[-2:]
rows = []
for f in files:
    d = json.load(open(f))
    for s in d.get('summaries', []):
        if s['strategy'] == strategy or s.get('dir') == strategy:
            rows.append((d.get('paramsVariant'), s))
if not rows:
    print('  未找到该策略的回放汇总，检查 strategy id')
for variant, s in rows:
    print(f"  [{variant}] 收益 {s['totalReturn']*100:+.2f}%   MDD {s['maxDrawdown']*100:.2f}%"
          f"   平均仓位 {s['avgDeployedPct']*100:.1f}%   单 {s['orders']} / 成交 {s['fills']}"
          f"   errors {s['errors']}")
print('\n  提醒：provider 为 synthetic-fixture 时，上述数字只能证明链路闭合，没有投资含义。')
PY

step "7. 全策略回放 + 导出（避免看板只剩被测策略）"
if $FIN replay --from 2026-W37 --weeks 12 --snapshot "$ASOF" 2>&1 | tail -3; then
  if $FIN report export >/dev/null 2>&1; then
    echo "  已刷新 packages/web/public/data"
  else
    echo "  ! 导出失败，手工跑 fin report export" >&2
  fi
else
  echo "  ! 全策略回放失败" >&2
fi

printf '\n'
if [[ $FAIL -ne 0 ]]; then
  echo "门禁未通过，先修上面的 ✗ 再交付。" >&2
  exit 2
fi
echo "门禁全部通过。下一步：写 SKILL.md 参数说明 + changelog 一条 + 汇报假设与证伪结论。"
