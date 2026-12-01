import { useMemo } from "react";
import { buildBoardEdges } from "@/canvas/edges";
import { CORRIDOR_X } from "@/canvas/layout";
import type { Rect } from "@/canvas/viewport";

/**
 * 指数 → 策略卡 的连线流光（全部是世界坐标，挂在世界层里）：
 * 平移/缩放交给父层 transform，不再像旧页面那样监听 scroll/resize 逐帧重算。
 */

export default function FlowEdges({
  index,
  leaderboard,
  cards,
  slots,
  playing,
  onDotStart,
}: {
  index: Rect;
  leaderboard: Rect;
  cards: readonly Rect[];
  slots: number;
  playing: boolean;
  onDotStart?: (edgeIndex: number) => void;
}) {
  const edges = useMemo(
    () => buildBoardEdges(index, leaderboard, cards, CORRIDOR_X),
    [index, leaderboard, cards],
  );

  if (!edges.length) return null;

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute left-0 top-0 z-0"
      style={{ width: 1, height: 1 }}
    >
      <svg
        width={1}
        height={1}
        className="absolute left-0 top-0"
        style={{ overflow: "visible" }}
      >
        {edges.map((e) => (
          <path
            key={e.id}
            d={e.d}
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth={1}
          />
        ))}
      </svg>
      {edges.map((e, ei) =>
        Array.from({ length: slots }, (_, k) => (
          <span
            key={`${e.id}-${k}`}
            className="flow-dot"
            onAnimationStart={() => playing && onDotStart?.(ei)}
            style={
              {
                "--flow-path": `path('${e.d}')`,
                animationDuration: `${Math.max(1.6, e.len / 120)}s`,
                animationDelay: `${k * 0.85}s`,
                animationPlayState: playing ? "running" : "paused",
              } as React.CSSProperties
            }
          />
        )),
      )}
    </div>
  );
}
