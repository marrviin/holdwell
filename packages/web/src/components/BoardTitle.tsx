import { fmtDateCn } from "@/types";

/** 画框页眉：品牌 + 当前回放日期（导出视频的第一屏也用它） */
export default function BoardTitle({
  day,
  runId,
  weeks,
}: {
  day: string | null;
  runId?: string;
  weeks?: number;
}) {
  return (
    <div className="flex h-full items-start justify-between gap-6">
      <div className="min-w-0">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[30px] leading-none font-semibold tracking-tight">
            策略观测台
          </h1>
          <span className="rounded-full border border-border px-2 py-0.5 text-[11px] tracking-wide opacity-55">
            策略单工厂
          </span>
        </div>
        <div className="mt-1.5 text-[12px] opacity-50">
          {weeks ? `${weeks} 周回放 · ` : ""}同一套引擎重放全部策略
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="font-mono text-[17px] tabular-nums leading-none">
          {day ? fmtDateCn(day) : "—"}
        </div>
        <div className="mt-1.5 truncate font-mono text-[10px] opacity-45">
          {runId ?? "runId —"}
        </div>
      </div>
    </div>
  );
}
