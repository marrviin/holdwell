import type { MouseEvent as ReactMouseEvent } from "react";
import { StarIcon } from "lucide-react";

/** 调 lab_star_file 切换星标，返回切换后的新状态 */
export function dispatchStarToggle(path: string): Promise<boolean> {
  if (!window.holdwell) return Promise.resolve(false);
  return window.holdwell
    .dispatch("lab_star_file", { path })
    .then((r) => (r as { starred: boolean }).starred);
}

/**
 * 行尾星标按钮（树行与产物卡片共用）：加星时常显金色实心，未加星时
 * 空心、hover 行（group）或键盘聚焦时显现；点击调 lab_star_file 切换，
 * stopPropagation 避免触发行/卡片的打开行为。
 */
export function StarButton({
  path,
  starred,
  onStarToggle,
}: {
  path: string;
  starred: boolean;
  onStarToggle: (starred: boolean) => void;
}) {
  const onClick = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    void dispatchStarToggle(path)
      .then(onStarToggle)
      .catch(() => {});
  };
  return (
    <button
      type="button"
      aria-label={starred ? "取消星标" : "加星标"}
      className={`flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-foreground/10 ${
        starred
          ? "text-amber-400"
          : "text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      }`}
      onClick={onClick}
    >
      <StarIcon className={`size-3.5 ${starred ? "fill-amber-400" : ""}`} />
    </button>
  );
}
