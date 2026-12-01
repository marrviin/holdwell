import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useCanvasApi } from "./InfiniteCanvas";
import type { Rect } from "./viewport";

/**
 * 画布上的一个卡片节点：
 * - 绝对定位在给定的世界矩形里（位置由布局或拖拽结果决定）
 * - 直接从卡片上按住拖动即可搬位置：超过 6px 才算拖拽（点开 tooltip / 点按钮不受影响）
 * - 拖拽期直写 DOM transform，松手才提交给 React——避免每帧重排整个画布
 */
export default function CanvasNode({
  id,
  rect,
  onMove,
  children,
  className,
  draggable = true,
}: {
  id: string;
  rect: Rect;
  onMove?: (id: string, pos: { x: number; y: number }) => void;
  children: ReactNode;
  className?: string;
  draggable?: boolean;
}) {
  const api = useCanvasApi();
  const innerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    id: number;
    sx: number;
    sy: number;
    dx: number;
    dy: number;
    active: boolean;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  const end = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current = null;
    if (innerRef.current) innerRef.current.style.transform = "";
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (d.active) {
      const z = api.getView().zoom || 1;
      const snap = (n: number) => Math.round(n / 4) * 4;
      onMove?.(id, { x: snap(rect.x + d.dx / z), y: snap(rect.y + d.dy / z) });
    }
    setDragging(false);
  };

  if (!draggable || !onMove) {
    return (
      <div
        data-canvas-node={id}
        className={cn("pointer-events-auto absolute", className)}
        style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      data-canvas-node={id}
      className={cn(
        "pointer-events-auto absolute",
        dragging ? "cursor-grabbing" : "cursor-grab",
        className,
      )}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // 交互控件与内部滚动区不触发搬动：tooltip 触发器、按钮、事件流列表
        const el = e.target as Element;
        if (el.closest("[data-no-drag], button, input, textarea, .overflow-y-auto"))
          return;
        e.stopPropagation();
        dragRef.current = {
          id: e.pointerId,
          sx: e.clientX,
          sy: e.clientY,
          dx: 0,
          dy: 0,
          active: false,
        };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = dragRef.current;
        if (!d || d.id !== e.pointerId) return;
        d.dx = e.clientX - d.sx;
        d.dy = e.clientY - d.sy;
        if (!d.active && Math.hypot(d.dx, d.dy) > 6) {
          d.active = true;
          setDragging(true);
        }
        if (!d.active) return;
        const z = api.getView().zoom || 1;
        if (innerRef.current) {
          innerRef.current.style.transform = `translate(${d.dx / z}px, ${d.dy / z}px)`;
        }
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDragStart={(e) => e.preventDefault()}
    >
      <div
        ref={innerRef}
        className={cn(
          "h-full w-full",
          dragging && "drop-shadow-[0_18px_40px_rgba(0,0,0,0.55)]",
        )}
        style={{ transition: dragging ? "none" : "transform 160ms ease-out" }}
      >
        {children}
      </div>
    </div>
  );
}
