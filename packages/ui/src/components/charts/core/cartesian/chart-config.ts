// bklit's chart config: the spring numbers composed children can read (bklit drove motion/react with them; react/kit/cartesian/chart-config.tsx
// provides them). The native charts animate with `motion()` tweens and do not consume the springs.
import { CROSSHAIR_SPRING, HIGHLIGHT_SPRING, TOOLTIP_BOX_SPRING } from "../motion/springs";
import type { ChartConfigValue } from "../types/context";

/** The default `ChartConfigValue`. */
export const DEFAULT_CHART_CONFIG: ChartConfigValue = {
  tooltipSpring: CROSSHAIR_SPRING,
  tooltipBoxSpring: TOOLTIP_BOX_SPRING,
  highlightSpring: HIGHLIGHT_SPRING,
};
