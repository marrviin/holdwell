import { useEffect } from "react";
import { animate, motion, useMotionValue, useTransform } from "motion/react";

/** 数值滚动动画：与回放节奏同步（线性推进到新值） */
export default function NumberTicker({
  value,
  className,
  duration = 0.12,
}: {
  value: number;
  className?: string;
  duration?: number;
}) {
  const mv = useMotionValue(value);
  useEffect(() => {
    const controls = animate(mv, value, { duration, ease: "linear" });
    return () => controls.stop();
  }, [value, mv, duration]);
  const text = useTransform(
    mv,
    (v) =>
      "¥" +
      v.toLocaleString("zh-CN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
  );
  return <motion.span className={className}>{text}</motion.span>;
}
