import type { KeyboardEvent } from "react";

const LIST_ITEM_SELECTOR =
  'button:not(:disabled), a[href], [role="option"], [tabindex]:not([tabindex="-1"])';

/**
 * 列表方向键导航（macOS 惯例）：↑/↓ 在可见条目间移动焦点，Home/End 到首尾；
 * Enter/Space 由条目自身（button）语义处理。挂在列表容器上即可。
 * 焦点在输入框等非条目元素时不接管（方向键留给输入框/光标）。
 */
export function handleListKeyDown(e: KeyboardEvent<HTMLElement>): void {
  if (
    e.key !== "ArrowDown" &&
    e.key !== "ArrowUp" &&
    e.key !== "Home" &&
    e.key !== "End"
  ) {
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const container = e.currentTarget;
  const items = Array.from(
    container.querySelectorAll<HTMLElement>(LIST_ITEM_SELECTOR),
  ).filter(
    (el) => el.offsetParent !== null && !el.hasAttribute("data-list-ignore"),
  );
  if (items.length === 0) return;
  const activeEl = document.activeElement as HTMLElement | null;
  const activeIndex = activeEl ? items.indexOf(activeEl) : -1;
  // 焦点不在列表条目上（如搜索框内）时不拦截按键
  if (activeIndex === -1) return;
  let next = activeIndex;
  if (e.key === "ArrowDown") next = Math.min(items.length - 1, activeIndex + 1);
  else if (e.key === "ArrowUp") next = Math.max(0, activeIndex - 1);
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = items.length - 1;
  e.preventDefault();
  items[next]?.focus();
}
