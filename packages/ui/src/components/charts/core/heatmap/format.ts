const heatmapTooltipMonthFmt = /* @__PURE__ */ new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });
const heatmapTooltipWeekdayFmt = /* @__PURE__ */ new Intl.DateTimeFormat("zh-CN", { weekday: "short" });
const heatmapMonthShortFmt = /* @__PURE__ */ new Intl.DateTimeFormat("en-US", { month: "short" });

export const formatHeatmapMonthShort = (date: Readonly<Date>): string => heatmapMonthShortFmt.format(date);


/**
 * Tooltip header date, e.g. `2026年1月20日`.
 * @internal
 */
export const formatHeatmapTooltipDate = (date: Readonly<Date>): string => {
  return heatmapTooltipMonthFmt.format(date);
}

/**
 * Tooltip weekday line, e.g. `Monday`.
 * @internal
 */
export const formatHeatmapTooltipWeekday = (date: Readonly<Date>): string => heatmapTooltipWeekdayFmt.format(date);


/**
 * Tooltip contribution line, e.g. `3 contributions`; `_secondaryDate` is unused (call-site symmetry with other formatters).
 * @internal
 */
export const formatHeatmapContributionLabel = (count: number, _secondaryDate?: Readonly<Date>): string => {
  const word = count === 1 ? "contribution" : "contributions";
  return `${count} ${word}`;
}
