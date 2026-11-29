"use client";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";

/** 值变化时上下滚动翻转展示（Aceternity Layout Text Flip 的值驱动版） */
export const LayoutTextFlip = ({
  value,
  className,
  duration = 0.3,
}: {
  value: string;
  className?: string;
  duration?: number;
}) => {
  return (
    <span
      className={cn(
        "relative inline-flex items-center overflow-hidden align-middle",
        className,
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={value}
          initial={{ y: -18, opacity: 0, filter: "blur(4px)" }}
          animate={{ y: 0, opacity: 1, filter: "blur(0px)" }}
          exit={{ y: 18, opacity: 0, filter: "blur(4px)" }}
          transition={{ duration }}
          className="inline-block whitespace-nowrap"
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
};
