import { Gauge } from "@holdwell/ui/components/gauge";

/**
 * 任务运行中的可视化组件集（features/tasks 共用）：
 * RunGauge 行内进度（执行记录表，Linear Gauge + 无 total 时的扫描动画）、
 * deriveLogActivity 活动重建（执行对话框活动卡）。
 */

/** 激活段用 foreground/85，与表格数据文字同一灰阶，避免整条进度比文字还黑 */
const ACTIVE_FILL = "color-mix(in oklab, var(--foreground) 85%, transparent)";

/** 表格行内进度：有 total 用确定态 Gauge（运行中随广播实时推进）；
 * 运行中但无 total（total=0 或尚未上报）渲染满格轨道 + .gauge-scan 扫描动画
 * （main.css），进度不可知时给出"活着且在忙"的信号而非哑条。 */
export function RunGauge({
  done,
  total,
  running,
  className = "",
}: {
  done: number;
  total: number;
  running: boolean;
  className?: string;
}) {
  if (total > 0) {
    return (
      <Gauge
        value={(done / total) * 100}
        totalNotches={10}
        spacing={25}
        activeFill={ACTIVE_FILL}
        inactiveFill="var(--muted)"
        height={10}
        ariaLabel={`进度 ${done}/${total}`}
        className={className}
      />
    );
  }
  return (
    <Gauge
      value={100}
      totalNotches={10}
      spacing={25}
      activeFill={ACTIVE_FILL}
      inactiveFill="var(--muted)"
      height={10}
      ariaLabel="进行中"
      className={`${className} gauge-scan`}
    />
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
