import { fmtDateCn } from "@/types";

/** 画框页脚：数据口径 + 回放进度（进度线压在顶边上，导出视频同一版式） */
export default function BoardFooter({
  runId,
  weeks,
  day,
  total,
  index,
}: {
  runId: string;
  weeks: number;
  day: string | null;
  total: number;
  index: number;
}) {
  const progress = total > 1 ? index / (total - 1) : 1;
  return (
    <div className="relative flex h-full flex-col justify-end gap-1 border-t border-border/60 pt-3">
      <div
        className="absolute -top-px left-0 h-[2px] bg-emerald-400/60"
        style={{ width: `${Math.max(1, progress * 100)}%` }}
      />
      <div className="flex items-baseline justify-between font-mono text-[11px] tabular-nums opacity-45">
        <span className="truncate">
          run {runId} · {weeks} 周回放 / 策略单工厂
        </span>
        <span className="shrink-0">
          {Math.min(total, index + 1)} / {total} 个交易日 · {day ? fmtDateCn(day) : "—"}
        </span>
      </div>
      <div className="truncate text-[11px] leading-5 opacity-30">
        全部曲线基于本地快照回放，未接真实行情；页面为策略可执行性与纪律校验用途，不构成投资建议。
      </div>
    </div>
  );
}
