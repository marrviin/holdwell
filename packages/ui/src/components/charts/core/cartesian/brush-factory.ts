// The native `brushX` factory, supplied by the ChartBrush carrier (enable-brush.ts) so charts that never use ChartBrush do not bundle d3-brush.
import type { brushX } from "@tanstack/charts/interaction/brush";

export type BrushXFactory = typeof brushX;

let factory: BrushXFactory | undefined;

export const registerBrushX = (next: BrushXFactory): void => {
  factory = next;
};

export const getBrushX = (): BrushXFactory | undefined => factory;
