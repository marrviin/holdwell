import * as React from "react"

import { cn } from "@holdwell/ui/lib/utils"

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/**
 * 线性分段进度仪表：一行竖向 notch，`value`（0–100）四舍五入到亮起的段数。
 * 几何与原 bklit linear gauge 对齐：notch 占 slot 宽的 `notchWidthPercent`，
 * 段间空隙合计占容器宽的 `spacing`%（均分到 N-1 条缝）。
 */
function Gauge({
  value,
  totalNotches = 10,
  spacing = 25,
  notchWidthPercent = 80,
  notchCornerRadius = 1,
  height = 10,
  activeFill = "var(--foreground)",
  inactiveFill = "var(--muted)",
  className,
  ariaLabel,
  ...props
}: React.ComponentProps<"div"> & {
  /** 0–100 */
  value: number
  totalNotches?: number
  /** 段间空隙合计占容器宽的百分比 */
  spacing?: number
  /** notch 宽度占其 slot 宽的百分比 */
  notchWidthPercent?: number
  notchCornerRadius?: number
  /** notch 高度（px） */
  height?: number
  activeFill?: string
  inactiveFill?: string
  ariaLabel?: string
}) {
  const total = Math.max(1, Math.round(totalNotches))
  const lit = Math.round(clamp01(value / 100) * total)
  const gapPct = total > 1 ? spacing / (total - 1) : 0
  const slotPct = (100 - spacing) / total

  return (
    <div
      data-slot="gauge"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      aria-label={ariaLabel}
      className={cn("flex w-full items-center", className)}
      style={{ columnGap: `${gapPct}%` }}
      {...props}
    >
      {Array.from({ length: total }, (_, i) => (
        <div
          key={i}
          className="flex min-w-0 items-center justify-center"
          style={{ width: `${slotPct}%`, flex: "0 0 auto" }}
        >
          <div
            className="transition-colors duration-300"
            style={{
              width: `${notchWidthPercent}%`,
              height,
              borderRadius: notchCornerRadius,
              backgroundColor: i < lit ? activeFill : inactiveFill,
              opacity: i < lit ? 1 : 0.8,
            }}
          />
        </div>
      ))}
    </div>
  )
}

export { Gauge }
export type GaugeProps = React.ComponentProps<typeof Gauge>
