/**
 * 画布布局（世界坐标，单位 = 导出画框内 1px）
 *
 * 左右两栏：左栏是「上证指数 + 排行」竖排，右栏是策略卡（一行两张、共四行，8 张卡）。
 * 3:4 导出画框就是画布的原点区域（1080×1440），所有卡片都落在框内。
 */
import type { Rect } from "./viewport";

/** 3:4 导出画框：视频导出的固定取景（1080×1440） */
export const EXPORT_FRAME: Rect = { x: 0, y: 0, w: 1080, h: 1440 };

const PAD = 40;
const TOP = 100;
const RAIL_W = 300; // 左栏：指数 + 排行
const GAP = 30; // 栏间距
const COL_W = 320; // 右栏单张策略卡（一行两张）
const COL_GAP = 30;
const CARD_H = 215; // 右栏策略卡（一行两张 × 四行，压缩到 215 高）
const RAIL_H = 176; // 左栏指数：按内容撑开（标题 + 价格 + 一条走势），不跟策略卡等高
const RAIL_BOTTOM = 900; // 左栏总底边：吉祥物一直排到这里
const ROW_GAP = 22;
const RANK_PITCH = 40; // 排行每行步长（8 行 × 40，比原来的 ~72 紧凑一半）
const RANK_H = 62 + 7 * RANK_PITCH + 26; // 首行中线 62 → 末行 + 底部留白 = 368
/** 排行下方的吉祥物板块：占左栏剩下的高度 */
const MASCOT_H = 208;

/** 右栏第一列的左边界 */
const RIGHT_X = PAD + RAIL_W + GAP;
/** 连线总线：左栏与右栏之间的竖槽 */
export const CORRIDOR_X = PAD + RAIL_W + 14;

export const NODE_SIZE = {
  title: { w: 1000, h: 64 },
  index: { w: RAIL_W, h: RAIL_H },
  leaderboard: { w: RAIL_W, h: RANK_H },
  mascot: { w: RAIL_W, h: MASCOT_H },
  strategy: { w: COL_W, h: CARD_H },
  summary: { w: 1000, h: 96 },
  footer: { w: 1000, h: 96 },
} as const;

export interface BoardLayout {
  title: Rect;
  index: Rect;
  leaderboard: Rect;
  mascot: Rect;
  summary: Rect;
  footer: Rect;
  /** 策略卡按数据顺序（行优先：一行两张，先左后右） */
  strategies: Record<string, Rect>;
  /** 策略卡顺序，用于连线配对 */
  order: string[];
}

export function buildLayout(strategyIds: readonly string[]): BoardLayout {
  const strategies: Record<string, Rect> = {};
  strategyIds.forEach((id, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    strategies[id] = {
      x: RIGHT_X + col * (COL_W + COL_GAP),
      y: TOP + row * (CARD_H + ROW_GAP),
      w: COL_W,
      h: CARD_H,
    };
  });

  return {
    title: { x: PAD, y: 24, w: 1000, h: NODE_SIZE.title.h },
    index: { x: PAD, y: TOP, w: RAIL_W, h: RAIL_H },
    leaderboard: {
      x: PAD,
      y: TOP + RAIL_H + ROW_GAP,
      w: RAIL_W,
      h: RANK_H,
    },
    // 吉祥物紧贴排行下方，底部对齐左栏底边
    mascot: {
      x: PAD,
      y: RAIL_BOTTOM - MASCOT_H,
      w: RAIL_W,
      h: MASCOT_H,
    },
    summary: { x: PAD, y: 1054, w: 1000, h: NODE_SIZE.summary.h },
    footer: { x: PAD, y: 1210, w: 1000, h: NODE_SIZE.footer.h },
    strategies,
    order: [...strategyIds],
  };
}

/** 卡片位置：布局默认值 + 用户拖拽后的画布坐标（持久化在 localStorage） */
export type NodePositions = Record<string, { x: number; y: number }>;

export function positionOf(
  layout: BoardLayout,
  dragged: NodePositions,
  id: "title" | "index" | "leaderboard" | "summary" | "footer" | string,
): Rect {
  const base: Rect | undefined =
    id === "title"
      ? layout.title
      : id === "index"
        ? layout.index
        : id === "leaderboard"
          ? layout.leaderboard
          : id === "mascot"
            ? layout.mascot
            : id === "summary"
              ? layout.summary
            : id === "footer"
              ? layout.footer
              : layout.strategies[id];
  const r = base ?? { x: 0, y: 0, w: 0, h: 0 };
  const p = dragged[id];
  return p ? { ...r, x: p.x, y: p.y } : r;
}
