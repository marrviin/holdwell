/**
 * Heatmap（任务执行热力图等）专用子集，源自 shadcn.io chart-kit（Bklit）。
 * 只暴露 heatmap 家族；完整 kit 未引入，避免拖入其余图表家族与依赖。
 */
export {
  HeatmapChart,
  type HeatmapChartProps,
  HeatmapChartLoading,
} from "./heatmap/chart";
export {
  useHeatmap,
  type HeatmapContextValue,
  HeatmapInteractionProvider,
  HeatmapInteractionBoundary,
} from "./heatmap/context";
export {
  HeatmapCells,
  HeatmapXAxis,
  HeatmapYAxis,
  HeatmapTooltip,
  HeatmapSeparator,
  type HeatmapTooltipProps,
} from "./heatmap/carriers";
export {
  type HeatmapCellsProps,
  type HeatmapXAxisProps,
  type HeatmapYAxisProps,
  type HeatmapSeparatorProps,
  type HeatmapLayout,
  type HeatmapChartLoadingProps,
  type HeatmapLegendVariant,
  type HeatmapLegendProps,
} from "./core/types/heatmap";
export { HeatmapLegend, HEATMAP_LEGEND_LEVELS } from "./heatmap/legend";
export { type HeatmapBin, type HeatmapColumn } from "./core/heatmap/columns";
export {
  type HeatmapWeekStartDay,
  type HeatmapYAxisLabelFormat,
  type HeatmapYAxisTickFilter,
  HEATMAP_DAY_LABELS,
} from "./core/heatmap/day-labels";
export { formatHeatmapContributionLabel } from "./core/heatmap/format";
export { getHeatmapContributionLevel } from "./core/heatmap/contribution-level";
export { buildHeatmapRowOpacity } from "./core/heatmap/hover-style";
export { buildHeatmapLegendGradient } from "./core/heatmap/legend-gradient";
export { getHeatmapSeparatorColumnIndices } from "./core/heatmap/separators";
export {
  HEATMAP_MONTHS_ONE_YEAR,
  HEATMAP_MONTHS_SIX,
  HEATMAP_WEEKS_ONE_YEAR,
  getHeatmapCalendarRangeStart,
  getHeatmapWeekCount,
  getHeatmapWeekStartAlignedToRange,
  getHeatmapWeekStartSunday,
  getHeatmapYearStartMonth,
  resolveHeatmapWeekRange,
  type HeatmapWeekRange,
} from "./core/heatmap/calendar";
export {
  filterHeatmapColumns,
  getHeatmapColumnMonthAnchor,
  getHeatmapTimeExtent,
  inferHeatmapCalendarRangeStart,
} from "./core/heatmap/columns";
export {
  getHeatmapDayLabels,
  shouldShowHeatmapYAxisTick,
  formatHeatmapYAxisLabel,
} from "./core/heatmap/day-labels";
export {
  formatHeatmapTooltipDate,
  formatHeatmapTooltipWeekday,
} from "./core/heatmap/format";
export {
  buildHeatmapColorScale,
  buildHeatmapColorScaleFromStyles,
  buildHeatmapFillScale,
  defaultHeatmapColorScale,
  defaultHeatmapFillScale,
  heatmapLevelPatternId,
  isHeatmapLevelPattern,
  levelStylesFromColors,
  resolveHeatmapLevelStyles,
} from "./core/heatmap/colors";
