import { useEffect, useState } from "react";

/**
 * 任务运行中的可视化组件集（features/tasks 共用）：
 * RunSegments 分段进度条（执行记录表行内）、deriveLogActivity 活动重建（执行对话框活动卡）。
 * 动效色统一用 --color-teal（语义：进行中），prefers-reduced-motion 时静帧。
 */

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (): void => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/**
 * 分段进度条：确定态逐格点亮、尾格脉动；运行中但无进度数据（total=0 或尚未上报）
 * 退化为三点扫描的不确定态。段数/高度由调用方控制（segments + className）。
 */
export function RunSegments({
  done,
  total,
  running,
  segments = 24,
  className = "",
}: {
  done: number;
  total: number;
  running: boolean;
  segments?: number;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const filled =
    total > 0
      ? Math.min(segments, Math.floor((done / total) * segments))
      : 0;
  const marquee = running && filled === 0;
  const [sweep, setSweep] = useState(segments - 3);
  useEffect(() => {
    if (!marquee || reduced) return;
    const timer = setInterval(
      () => setSweep((s) => (s + 1) % segments),
      180,
    );
    return () => clearInterval(timer);
  }, [marquee, reduced, segments]);
  const head = reduced ? segments - 3 : sweep;
  return (
    <div
      className={`flex gap-[2px] ${className}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total > 0 ? total : undefined}
      aria-valuenow={done}
      aria-label={total > 0 ? `进度 ${done}/${total}` : "进行中"}
    >
      {Array.from({ length: segments }, (_, i) => {
        let cls = "flex-1 rounded-[2px] bg-muted";
        if (marquee) {
          if (i === head) cls = "flex-1 rounded-[2px] bg-teal";
          else if (
            i === (head + segments - 1) % segments ||
            i === (head + segments - 2) % segments
          )
            cls = "flex-1 rounded-[2px] bg-teal/40";
        } else if (i < filled) {
          cls =
            i === filled - 1 && running
              ? "flex-1 rounded-[2px] bg-teal motion-safe:animate-pulse"
              : "flex-1 rounded-[2px] bg-teal";
        }
        return <span key={i} className={cls} />;
      })}
    </div>
  );
}

/**
 * 活动重建：从日志行的 ISO 时间戳前缀（runner 写入）还原活动，而非实时差分——
 * 历史 run、秒级快任务、中途打开的对话框都能完整回放，不再依赖采样时机。
 * 格子序号 = 任务的执行秒数（锚定 run 起点）：左上角=第 1 秒，按阅读序左→右、上→下填充，
 * 该秒新日志行越多颜色越深；执行超过 60 秒后窗口整体左移（右下角永远是最新的）。
 * refTime：运行中取当前时间（waffle 随执行推进），已结束取 finishedAt（冻结在结束时刻）。
 * 无时间戳的行（旧格式日志）忽略；全部无时间戳时 hasTimestamps=false，调用方显示占位。
 */
export interface LogActivity {
  /** 60 格计数，bars[0]=执行第 1 秒 … bars[59]=最新一秒 */
  bars: number[];
  /** 距上次日志输出的秒数（相对 refTime） */
  silenceSecs: number | null;
  /** 日志中是否至少有一行带时间戳（旧格式日志为 false） */
  hasTimestamps: boolean;
}

const LOG_TS_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) /;

export function deriveLogActivity(
  lines: string[],
  startMs: number,
  endMs: number,
): LogActivity {
  const counts = new Array<number>(60).fill(0);
  let lastTs: number | null = null;
  let hasTimestamps = false;
  const startBin = Math.max(0, Math.floor((endMs - startMs) / 1000) - 59);
  for (const line of lines) {
    const m = LOG_TS_RE.exec(line);
    if (!m) continue;
    hasTimestamps = true;
    const ts = Date.parse(m[1]);
    if (!Number.isFinite(ts) || ts < startMs || ts > endMs) continue;
    lastTs = lastTs == null ? ts : Math.max(lastTs, ts);
    const idx = Math.floor((ts - startMs) / 1000) - startBin;
    if (idx >= 0 && idx < 60) counts[idx]++;
  }
  return {
    bars: counts,
    silenceSecs:
      lastTs != null ? Math.max(0, Math.round((endMs - lastTs) / 1000)) : null,
    hasTimestamps,
  };
}
