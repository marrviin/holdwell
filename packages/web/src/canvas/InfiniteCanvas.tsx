import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  memo,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Maximize2, Minus, Plus, Scan, Square } from "lucide-react";
import { cn } from "@/lib/utils";
import { EXPORT_FRAME } from "./layout";
import {
  anchoredZoom,
  clampZoom,
  fitRect,
  unionRects,
  visibleWorldRect,
  type Rect,
  type View,
} from "./viewport";

/**
 * 无限画布视口容器（参考 ~/github/sketchpad 的 SketchpadCanvas 视口实现）：
 * - 滚轮平移 / ⌘(Ctrl)+滚轮以光标为锚缩放（触控板双指捏合同一路径）
 * - 空格 + 左键、中键、空白处左键拖拽平移
 * - 手势期间直写 DOM transform（不走 React setState），空闲后再同步一次状态：
 *   卡片里有 motion 动画和逐日重绘，每帧 reconciliation 会明显掉帧
 */

interface CanvasApi {
  getView(): View;
}

const CanvasCtx = createContext<CanvasApi | null>(null);

export function useCanvasApi(): CanvasApi {
  const ctx = useContext(CanvasCtx);
  if (!ctx) throw new Error("useCanvasApi 只能在 InfiniteCanvas 内使用");
  return ctx;
}

export interface MiniNode {
  id: string;
  rect: Rect;
  label: string;
  /** 小地图上的色块颜色 */
  color?: string;
}

interface Props {
  nodes: readonly MiniNode[];
  children: ReactNode;
  showFrame?: boolean;
  initialMode?: "width" | "contain";
  className?: string;
}

export default function InfiniteCanvas({
  nodes,
  children,
  showFrame = true,
  initialMode = "width",
  className,
}: Props) {
  const paneRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<View>({ x: 0, y: 0, zoom: 1 });
  const [view, setView] = useState<View>(viewRef.current);
  const [pane, setPane] = useState({ w: 0, h: 0 });
  const [ready, setReady] = useState(false);
  const [panning, setPanning] = useState(false);
  const initedRef = useRef(false);
  const spaceRef = useRef(false);

  /** 手势期直写 DOM：视口 + 点阵网格（网格在屏幕空间，点距随缩放变化但点本身恒定大小） */
  const paint = useCallback((v: View) => {
    viewRef.current = v;
    if (worldRef.current) {
      worldRef.current.style.transform = `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.zoom})`;
    }
    const g = gridRef.current;
    if (g) {
      let step = 24 * v.zoom;
      while (step < 18) step *= 2;
      while (step > 64) step /= 2;
      g.style.backgroundSize = `${step}px ${step}px`;
      g.style.backgroundPosition = `${v.x}px ${v.y}px`;
      g.style.opacity = v.zoom < 0.2 ? "0" : "1";
    }
  }, []);

  /** 手势结束把视口同步回 React（缩放读数、小地图、API 读到的是同一个值） */
  const commit = useCallback(() => {
    const v = viewRef.current;
    setView((prev) =>
      prev.x === v.x && prev.y === v.y && prev.zoom === v.zoom ? prev : { ...v },
    );
  }, []);

  const jumpTo = useCallback(
    (v: View) => {
      paint(v);
      commit();
    },
    [paint, commit],
  );

  // 面板尺寸 + 首屏取景（适配画框宽度，最高 100%，保证卡片文字可读）
  useEffect(() => {
    const el = paneRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      setPane({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (initedRef.current || !pane.w || !pane.h) return;
    initedRef.current = true;
    paint(
      fitRect(EXPORT_FRAME, pane.w, pane.h, {
        mode: initialMode,
        padding: 56,
        padTop: 76,
        maxZoom: 1,
      }),
    );
    commit();
    setReady(true);
  }, [pane, initialMode, paint, commit]);

  // 滚轮：平移 / ⌘+滚轮缩放。必须原生监听（React 合成 wheel 是 passive 的）
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    let pending:
      | { cx: number; cy: number; dx: number; dy: number; zoom: boolean }
      | null = null;
    let raf = 0;
    let idle = 0;
    const apply = () => {
      raf = 0;
      if (!pending) return;
      const r = el.getBoundingClientRect();
      const px = pending.cx - r.left;
      const py = pending.cy - r.top;
      const v = viewRef.current;
      if (pending.zoom) {
        const target = clampZoom(v.zoom * Math.exp(-pending.dy * 0.0035));
        if (target !== v.zoom) paint(anchoredZoom(v, px, py, target));
      } else {
        paint({ x: v.x - pending.dx, y: v.y - pending.dy, zoom: v.zoom });
      }
      pending = null;
      window.clearTimeout(idle);
      idle = window.setTimeout(commit, 180);
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault(); // 阻止浏览器整页缩放
      const k = e.deltaMode === 1 ? 20 : 1;
      let dx = e.deltaX * k;
      let dy = e.deltaY * k;
      if (e.shiftKey && !dx) {
        dx = dy;
        dy = 0;
      }
      e.preventDefault();
      const zoom = e.ctrlKey || e.metaKey;
      pending = pending
        ? {
            ...pending,
            dx: pending.dx + dx,
            dy: pending.dy + dy,
            cx: e.clientX,
            cy: e.clientY,
            zoom: pending.zoom || zoom,
          }
        : { cx: e.clientX, cy: e.clientY, dx, dy, zoom };
      if (!raf) raf = requestAnimationFrame(apply);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(idle);
    };
  }, [paint, commit]);

  // 空格键进入平移模式（输入框里不抢键）
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el?.closest?.("input, textarea, [contenteditable=true]");
    };
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || isTyping(e.target)) return;
      e.preventDefault();
      spaceRef.current = true;
      setPanning(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      spaceRef.current = false;
      setPanning(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // 拖拽平移
  const panRef = useRef<{
    id: number;
    sx: number;
    sy: number;
    vx: number;
    vy: number;
  } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    const onNode = (e.target as Element).closest("[data-canvas-node]");
    if (onNode && e.button === 0 && !spaceRef.current) return; // 交给节点自己拖
    e.preventDefault();
    panRef.current = {
      id: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      vx: viewRef.current.x,
      vy: viewRef.current.y,
    };
    paneRef.current?.setPointerCapture(e.pointerId);
    setPanning(true);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const p = panRef.current;
    if (!p || p.id !== e.pointerId) return;
    paint({
      x: p.vx + (e.clientX - p.sx),
      y: p.vy + (e.clientY - p.sy),
      zoom: viewRef.current.zoom,
    });
  };

  const endPan = (e: React.PointerEvent) => {
    const p = panRef.current;
    if (!p || p.id !== e.pointerId) return;
    panRef.current = null;
    paneRef.current?.releasePointerCapture(e.pointerId);
    if (!spaceRef.current) setPanning(false);
    commit();
  };

  // 视口操作（按钮 / 小地图共用）
  const zoomBy = useCallback(
    (factor: number) => {
      const v = viewRef.current;
      const el = paneRef.current;
      const cx = el ? el.clientWidth / 2 : 0;
      const cy = el ? el.clientHeight / 2 : 0;
      const target = clampZoom(v.zoom * factor);
      if (target !== v.zoom) jumpTo(anchoredZoom(v, cx, cy, target));
    },
    [jumpTo],
  );

  const zoomTo100 = useCallback(() => {
    const el = paneRef.current;
    const v = viewRef.current;
    if (!el) return;
    jumpTo(anchoredZoom(v, el.clientWidth / 2, el.clientHeight / 2, 1));
  }, [jumpTo]);

  const fit = useCallback(
    (mode: "width" | "contain") => {
      const el = paneRef.current;
      if (!el) return;
      jumpTo(
        fitRect(EXPORT_FRAME, el.clientWidth, el.clientHeight, {
          mode,
          padding: 56,
          padTop: 76,
          maxZoom: 1,
        }),
      );
    },
    [jumpTo],
  );

  // 键盘：+ / - 缩放，0 回到 100%，F 适配画框（输入框里不抢键）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("input, textarea, [contenteditable=true]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const pane = paneRef.current;
      if (!pane) return;
      const v = viewRef.current;
      const cx = pane.clientWidth / 2;
      const cy = pane.clientHeight / 2;
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        jumpTo(anchoredZoom(v, cx, cy, clampZoom(v.zoom * 1.25)));
      } else if (e.key === "-") {
        e.preventDefault();
        jumpTo(anchoredZoom(v, cx, cy, clampZoom(v.zoom / 1.25)));
      } else if (e.key === "0") {
        e.preventDefault();
        zoomTo100();
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        fit("contain");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [jumpTo, zoomTo100, fit]);


  const api = useMemo<CanvasApi>(
    () => ({ getView: () => viewRef.current }),
    [],
  );

  // 小地图：世界包围盒 + 视口矩形
  const bounds = useMemo(
    () => unionRects([EXPORT_FRAME, ...nodes.map((n) => n.rect)]),
    [nodes],
  );
  const mmW = 120;
  const mmH = Math.max(56, Math.round((mmW * bounds.h) / Math.max(1, bounds.w)));
  const vp = visibleWorldRect(view, pane.w || 1, pane.h || 1);

  const onMinimapClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const wx = bounds.x + ((e.clientX - r.left) / r.width) * bounds.w;
    const wy = bounds.y + ((e.clientY - r.top) / r.height) * bounds.h;
    const z = viewRef.current.zoom;
    jumpTo({
      x: (pane.w || 0) / 2 - wx * z,
      y: (pane.h || 0) / 2 - wy * z,
      zoom: z,
    });
  };

  return (
    <CanvasCtx.Provider value={api}>
      <div
        ref={paneRef}
        className={cn(
          "absolute inset-0 select-none overflow-hidden",
          panning ? "cursor-grabbing" : "cursor-grab",
          className,
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest("[data-canvas-node]")) return;
          fit("contain");
        }}
      >
        {/* 点阵网格（屏幕空间，随视口平移缩放） */}
        <div
          ref={gridRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            backgroundImage:
              "radial-gradient(circle, rgba(255,255,255,0.075) 1px, transparent 1px)",
          }}
        />

        {/* 世界层：唯一被 transform 的容器 */}
        <div
          ref={worldRef}
          className="pointer-events-none absolute left-0 top-0 origin-top-left"
          style={{
            transformOrigin: "0 0",
            willChange: "transform",
            opacity: ready ? 1 : 0,
            transition: "opacity 240ms ease-out",
          }}
        >
          {showFrame && <FrameOutline />}
          {children}
        </div>
      </div>

      {/* 左下：缩放控件 */}
      <div
        className="pointer-events-auto absolute bottom-5 left-5 z-30 flex items-center gap-1 rounded-full border border-border bg-background/80 px-1.5 py-1 text-xs backdrop-blur"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <IconBtn label="缩小" onClick={() => zoomBy(1 / 1.25)}>
          <Minus className="h-3.5 w-3.5" />
        </IconBtn>
        <button
          onClick={zoomTo100}
          title="回到 100%"
          className="w-12 shrink-0 rounded px-1 py-0.5 text-center font-mono tabular-nums opacity-70 hover:opacity-100"
        >
          {Math.round(view.zoom * 100)}%
        </button>
        <IconBtn label="放大" onClick={() => zoomBy(1.25)}>
          <Plus className="h-3.5 w-3.5" />
        </IconBtn>
        <span className="mx-0.5 h-4 w-px bg-border" />
        <IconBtn label="适配画框（3:4）" onClick={() => fit("contain")}>
          <Maximize2 className="h-3.5 w-3.5" />
        </IconBtn>
        <IconBtn label="适配宽度" onClick={() => fit("width")}>
          <Scan className="h-3.5 w-3.5" />
        </IconBtn>
        <span className="mx-0.5 h-4 w-px bg-border" />
        <span className="flex items-center gap-1 pr-1.5 pl-0.5 text-[11px] opacity-45">
          <Square className="h-2.5 w-2.5" />
          3:4
        </span>
      </div>

      {/* 右下：小地图 */}
      <div
        className="absolute bottom-5 right-5 z-30 hidden overflow-hidden rounded-xl border border-border bg-background/70 opacity-60 backdrop-blur transition-opacity hover:opacity-100 md:block"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <svg
          viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}
          width={mmW}
          height={mmH}
          onClick={onMinimapClick}
          className="block cursor-crosshair"
        >
          <rect
            x={EXPORT_FRAME.x}
            y={EXPORT_FRAME.y}
            width={EXPORT_FRAME.w}
            height={EXPORT_FRAME.h}
            fill="rgba(56,189,248,0.06)"
            stroke="rgba(56,189,248,0.35)"
            strokeDasharray="6 4"
            strokeWidth={2}
          />
          {nodes.map((n) => (
            <rect
              key={n.id}
              x={n.rect.x}
              y={n.rect.y}
              width={n.rect.w}
              height={n.rect.h}
              rx={6}
              fill={n.color ?? "rgba(255,255,255,0.16)"}
            />
          ))}
          <rect
            x={vp.x}
            y={vp.y}
            width={vp.w}
            height={vp.h}
            fill="none"
            stroke="rgba(255,255,255,0.55)"
            strokeWidth={2}
            strokeDasharray="3 3"
          />
        </svg>
      </div>
    </CanvasCtx.Provider>
  );
}

function IconBtn({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded opacity-55 transition-colors hover:bg-white/[0.06] hover:opacity-100"
    >
      {children}
    </button>
  );
}

/** 3:4 导出画框：后续视频导出即按这个矩形取景 */
const FrameOutline = memo(function FrameOutline() {
  return (
    <div
      className="pointer-events-none absolute"
      style={{
        left: EXPORT_FRAME.x,
        top: EXPORT_FRAME.y,
        width: EXPORT_FRAME.w,
        height: EXPORT_FRAME.h,
      }}
    >
      <div className="absolute inset-0 rounded-[2px] border border-dashed border-sky-400/35" />
      {/* 四角标记：明确这是取景框而不是卡片 */}
      {[
        "left-0 top-0 border-l-2 border-t-2",
        "right-0 top-0 border-r-2 border-t-2",
        "left-0 bottom-0 border-l-2 border-b-2",
        "right-0 bottom-0 border-r-2 border-b-2",
      ].map((c) => (
        <span
          key={c}
          className={cn("absolute h-4 w-4 border-sky-400/60", c)}
        />
      ))}
      <div className="absolute bottom-2 left-2 flex items-center gap-2 font-mono text-[11px] tracking-wide text-sky-400/60">
        <span className="rounded-sm border border-sky-400/30 bg-sky-400/5 px-1.5 py-0.5">
          3:4 导出画框
        </span>
        <span className="opacity-70">1080 × 1440</span>
      </div>
    </div>
  );
});
