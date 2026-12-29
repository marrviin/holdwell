import { useLayoutEffect, useMemo, useState } from "react";

import { HEIGHT_MAX, HEIGHT_MIN, type DashboardCard } from "./types";

/**
 * 瀑布流布局：固定列数 + skyline 贪心（矮者优先）。
 * 卡片高度是 px 定值 → 布局是纯函数 (cards, 容器宽) → 坐标，只需观测容器宽度，
 * 不测卡片 DOM。列数固定不随视口变宽（变宽的是列），agent 给的 colSpan 语义稳定。
 * 设计见 docs/dashboard.md §3。
 */

export const COLUMN_COUNT = 4;
/** 列间距，对应 gap-3 */
export const GAP = 12;

export interface Placement {
  card: DashboardCard;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MasonryLayout {
  placements: Placement[];
  totalHeight: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function packCards(
  cards: DashboardCard[],
  containerWidth: number,
): MasonryLayout {
  const colW =
    (containerWidth - GAP * (COLUMN_COUNT - 1)) / COLUMN_COUNT;
  const heights = new Array<number>(COLUMN_COUNT).fill(0);
  const placements: Placement[] = cards.map((card) => {
    const span = Math.min(Math.max(1, Math.round(card.colSpan)), COLUMN_COUNT);
    const h = clamp(Math.round(card.height), HEIGHT_MIN, HEIGHT_MAX);
    // 逐列扫合法落点，取最矮者；平局取最左（升序扫描 + 严格小于即左优先）
    let bestC = 0;
    let bestY = Number.POSITIVE_INFINITY;
    for (let c = 0; c + span <= COLUMN_COUNT; c++) {
      let y = 0;
      for (let i = c; i < c + span; i++) y = Math.max(y, heights[i]);
      if (y < bestY) {
        bestY = y;
        bestC = c;
      }
    }
    for (let i = bestC; i < bestC + span; i++) heights[i] = bestY + h;
    return {
      card,
      x: bestC * (colW + GAP),
      y: bestY,
      w: colW * span + GAP * (span - 1),
      h,
    };
  });
  return {
    placements,
    totalHeight: heights.reduce((a, b) => Math.max(a, b), 0),
  };
}

/** 观测画布容器宽度并计算布局。画布容器是条件渲染的（空态显示 Empty），
 *  所以用 callback ref——节点挂上时才开始观测，而不是只在组件挂载时观察一次 */
export function useMasonryLayout(cards: DashboardCard[]): {
  ref: (node: HTMLDivElement | null) => void;
  layout: MasonryLayout | null;
} {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    if (!node) return;
    setWidth(node.clientWidth);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined) setWidth(w);
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, [node]);

  const layout = useMemo(
    () => (width > 0 ? packCards(cards, width) : null),
    [cards, width],
  );
  return { ref: setNode, layout };
}
