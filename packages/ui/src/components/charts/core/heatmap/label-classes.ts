// A reader's classes on the heatmap's drawn labels and separator lines: `HeatmapXAxis` / `HeatmapYAxis` `className` on the month and weekday
// labels, `HeatmapSeparator` `labelClassName` on the quarter labels and `className` on each line, where bklit puts them on its own label
// spans and separator groups. The renderer's text and line marks take no class (UPSTREAM-GAPS #36), so the controller adds them to the
// drawn elements after each draw and each commit (a redraw resets an element's `class` to the renderer's); labels paint `currentColor` on
// a `--chart-label` color (styles.css), so a color utility restyles them. Draw-time work only: hover never runs it.
import { CLS, keyIs, keyStarts } from "../renderer-dom";

/** The classes, each `undefined` when not set. */
export interface HeatmapLabelClasses {
  readonly x: string | undefined;
  readonly y: string | undefined;
  readonly separatorLabel: string | undefined;
  readonly separatorLine: string | undefined;
}

const TARGETS: readonly (readonly [keyof HeatmapLabelClasses, string])[] = [
  ["x", `text${keyStarts("x-tick-label:")}`],
  ["y", `text${keyStarts("y-tick-label:")}`],
  ["separatorLabel", `${CLS.text}${keyIs("heatmap-separator-labels")} > text`],
  ["separatorLine", `${CLS.link}${keyIs("heatmap-separators")} > *`],
];

/** The tokens this layer added to each element, so a changed class drops the old tokens. */
const added = /* @__PURE__ */ new WeakMap<Element, readonly string[]>();

const tokensOf = (value: string | undefined): readonly string[] => (value === undefined ? [] : value.split(/\s+/u).filter((token) => token.length > 0));

/** Puts `classes` on the labels and lines drawn in `surface` (and takes earlier ones off). */
export const applyHeatmapLabelClasses = (surface: HTMLElement, classes: HeatmapLabelClasses | null, previous: HeatmapLabelClasses | null): void => {
  for (const [field, selector] of TARGETS) {
    const tokens = tokensOf(classes?.[field]);
    if (tokens.length === 0 && previous?.[field] === undefined) {continue;}
    for (const el of surface.querySelectorAll(selector)) {
      const before = added.get(el);
      if (before !== undefined && before.length > 0) {el.classList.remove(...before);}
      if (tokens.length > 0) {el.classList.add(...tokens);}
      added.set(el, tokens);
    }
  }
};
