/**
 * 无限画布视口（纯函数，无 React/DOM 依赖）
 * 世界坐标 → 屏幕 = translate(x,y) scale(zoom)；世界原点 = 导出画框左上角。
 * 与 ~/github/sketchpad 的 SketchpadView 同一套约定：光标锚定缩放 + 缩放夹取。
 */

export interface View {
  x: number;
  y: number;
  zoom: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const ZOOM_MIN = 0.15;
export const ZOOM_MAX = 3;

export const clampZoom = (z: number): number =>
  Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

/** 光标锚定缩放：让 (px,py) 下的世界点在缩放后仍停在原屏幕位置 */
export const anchoredZoom = (
  v: View,
  px: number,
  py: number,
  target: number,
): View => ({
  x: px - ((px - v.x) / v.zoom) * target,
  y: py - ((py - v.y) / v.zoom) * target,
  zoom: target,
});

export interface FitOptions {
  /** width = 适配画框宽度（内容可读优先，竖向可继续平移）；contain = 整框塞进视口 */
  mode?: "width" | "contain";
  padding?: number;
  /** 顶部让位（固定头栏高度），避免画框顶部标题被头栏压住 */
  padTop?: number;
  maxZoom?: number;
}

/** 取景：把世界矩形摆进面板 */
export function fitRect(
  rect: Rect,
  paneW: number,
  paneH: number,
  o: FitOptions = {},
): View {
  const pad = o.padding ?? 48;
  const padTop = o.padTop ?? pad;
  const availW = Math.max(1, paneW - pad * 2);
  const availH = Math.max(1, paneH - padTop - pad);
  const raw =
    o.mode === "width"
      ? availW / Math.max(1, rect.w)
      : Math.min(availW / Math.max(1, rect.w), availH / Math.max(1, rect.h));
  const zoom = clampZoom(Math.min(raw, o.maxZoom ?? ZOOM_MAX));
  const w = rect.w * zoom;
  const h = rect.h * zoom;
  // 高度超出面板时顶部对齐（否则竖向居中的上半段会跑到屏幕外）
  const y =
    h > availH
      ? padTop - rect.y * zoom
      : padTop + (availH - h) / 2 - rect.y * zoom;
  return { x: (paneW - w) / 2 - rect.x * zoom, y, zoom };
}

/** 屏幕点（面板内坐标）→ 世界坐标 */
export const screenToWorld = (
  v: View,
  sx: number,
  sy: number,
): { x: number; y: number } => ({
  x: (sx - v.x) / v.zoom,
  y: (sy - v.y) / v.zoom,
});

/** 视口当前覆盖的世界矩形（小地图 / 裁剪判断用） */
export const visibleWorldRect = (
  v: View,
  paneW: number,
  paneH: number,
): Rect => ({
  x: -v.x / v.zoom,
  y: -v.y / v.zoom,
  w: paneW / v.zoom,
  h: paneH / v.zoom,
});

/** 多矩形并集 */
export const unionRects = (rects: readonly Rect[]): Rect => {
  if (!rects.length) return { x: 0, y: 0, w: 1, h: 1 };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
};
