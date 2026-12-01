#!/usr/bin/env bash
# 策略三重门禁。在任何工作区里都能跑（CLI 来自全局 holdwell 或 HOLDWELL_BIN）：
#   bash <本 SKILL.md 所在目录>/scripts/check-strategy.sh <strategy-dir> <week> <as-of>
# 例：bash ~/.claude/skills/holdwell/scripts/check-strategy.sh s02-vol-compress 2026-W48 2026-11-27
set -uo pipefail

STR="${1:-}"
WEEK="${2:-}"
ASOF="${3:-}"

if [[ -z "$STR" || -z "$WEEK" || -z "$ASOF" ]]; then
  echo "用法: bash <skill 目录>/scripts/check-strategy.sh <strategy-dir> <week(YYYY-Wnn)> <as-of(YYYY-MM-DD)>" >&2
  exit 4
fi

cd "$(dirname "$0")" 2>/dev/null && SKILL_DIR="$(pwd)" && cd - >/dev/null 2>&1 || SKILL_DIR="?"

# 工作区定位：HOLDWELL_ROOT（兼容 FIN_ROOT）> 向上找 .holdwell 或 packages/strategies > 当前目录
ROOT="${HOLDWELL_ROOT:-${FIN_ROOT:-}}"
if [[ -z "$ROOT" ]]; then
  d="$PWD"
  while [[ "$d" != "/" ]]; do
    if [[ -d "$d/.holdwell/strategies" || -d "$d/packages/strategies" ]]; then ROOT="$d"; break; fi
    d="$(dirname "$d")"
  done
  [[ -z "$ROOT" ]] && ROOT="$PWD"
fi
cd "$ROOT" || { echo "进不去工作区 $ROOT" >&2; exit 4; }

# 新布局 .holdwell/strategies，旧仓库 packages/strategies
if [[ -d ".holdwell/strategies" ]]; then
  SDIR=".holdwell/strategies"; OUT=".holdwell/output"
elif [[ -d "packages/strategies" ]]; then
  SDIR="packages/strategies"; OUT=".output"
else
  echo "找不到策略目录：先在工作区根跑 holdwell init，或设置 HOLDWELL_ROOT" >&2
  exit 4
fi

# CLI：优先 HOLDWELL_BIN，其次仓库内 bin/holdwell，最后全局 holdwell
CLI=()
if [[ -n "${HOLDWELL_BIN:-}" ]]; then
  CLI=("$HOLDWELL_BIN")
elif [[ -x "./bin/holdwell" ]]; then
  CLI=(./bin/holdwell)
elif command -v holdwell >/dev/null 2>&1; then
  CLI=(holdwell)
else
  echo "找不到 holdwell 命令：先 npm i -g @holdwell/cli，或用 HOLDWELL_BIN 指向可执行文件" >&2
  exit 4
fi
FAIL=0

step() { printf '\n=== %s ===\n' "$1"; }
err()  { echo "  ✗ $1" >&2; FAIL=1; }

step "0. 目录形态"
DIR="$SDIR/$STR"
for f in SKILL.md strategy.yaml strategy.ts changelog.yaml universe.yaml; do
  [[ -f "$DIR/$f" ]] || err "缺少 $DIR/$f"
done
for junk in package.json node_modules src; do
  [[ -e "$DIR/$junk" ]] && err "$DIR 混入了 $junk（skill 目录不允许包结构）"
done

# 合成快照：CLI 默认拒绝，门禁这里显式放行但大声告知（数字无投资含义）
SYN=()
LATEST_SNAP=$(ls -1 "$OUT/snapshots" 2>/dev/null | tail -1)
if [[ -n "$LATEST_SNAP" && -f "$OUT/snapshots/$LATEST_SNAP/meta.json" ]] \
   && python3 -c "import json,sys; sys.exit(0 if json.load(open('$OUT/snapshots/$LATEST_SNAP/meta.json'))['provider']=='synthetic-fixture' else 1)" 2>/dev/null; then
  SYN=(--allow-synthetic)
  echo "  ! 当前快照是合成数据（fixture）：门禁只验证链路，数字无投资含义，不可用于任何投资判断"
fi

step "1. 池子是否落在快照里"
SNAP=$(ls -1 "$OUT/snapshots" 2>/dev/null | tail -1)
if [[ -z "$SNAP" ]]; then
  echo "  ! 无快照，跳过（先 holdwell data fixture 或 ingest）"
else
python3 - "$STR" "$SNAP" "$SDIR" "$OUT" <<'PY' || err "标的池在快照里缺数据（先 holdwell data ingest）"
import json, re, sys
d, snap, sdir, out = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
codes = re.findall(r"code:\s*(\d{6})", open(f"{sdir}/{d}/universe.yaml").read())
meta = json.load(open(f"{out}/snapshots/{snap}/meta.json"))
missing = [c for c in codes if c not in meta["codes"]]
print(f"  池 {len(codes)} 个代码，快照 {snap} 覆盖 {len(codes)-len(missing)}")
if missing:
    print("  快照里缺:", ",".join(missing)); sys.exit(1)
PY
fi
"${CLI[@]}" strategy validate || err "strategy validate 失败"

step "2. 出单预演 --dry（不落盘）"
"${CLI[@]}" order build --strategy "$STR" --week "$WEEK" --as-of "$ASOF" --dry "${SYN[@]}" || err "dry build 失败（信号层或 schema 有问题）"

step "3. 正式出单 + 校验"
if "${CLI[@]}" order build --strategy "$STR" --week "$WEEK" --as-of "$ASOF" "${SYN[@]}"; then
  ORDER="$OUT/orders/$WEEK/$STR.json"
  [[ -f "$ORDER" ]] || err "预期产物不存在: $ORDER"
  "${CLI[@]}" order validate --file "$ORDER" || err "order validate 失败（结构/仓位/哈希）"
else
  err "order build 失败"
fi

step "4. 12 周回放 frozen"
"${CLI[@]}" replay --strategy "$STR" --from 2026-W37 --weeks 12 --snapshot "$ASOF" "${SYN[@]}" || err "frozen 回放失败"

step "5. 12 周回放 experiment（对照）"
"${CLI[@]}" replay --strategy "$STR" --from 2026-W37 --weeks 12 --snapshot "$ASOF" "${SYN[@]}" --params experiment || echo "  ! experiment 未跑通（可先留空 variants）" >&2

step "6. 四数汇总（最近两次回放）"
python3 - "$STR" "$OUT" <<'PY' || true
import json, glob, os, sys
strategy, out = sys.argv[1], sys.argv[2]
files = sorted(glob.glob(f'{out}/replay/*/summary.json'), key=os.path.getmtime)[-2:]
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
if "${CLI[@]}" replay --from 2026-W37 --weeks 12 --snapshot "$ASOF" "${SYN[@]}" 2>&1 | tail -3; then
  if "${CLI[@]}" report export >/dev/null 2>&1; then
    echo "  已刷新导出数据（$OUT/dashboard/cards.json）"
  else
    echo "  ! 导出失败，手工跑 holdwell report export" >&2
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
