// Class names: the project's `cn` (clsx + tailwind-merge), and a plain join for class lists that never conflict.
export { cn } from "@holdwell/ui/lib/utils";

export const joinClasses = (...parts: readonly (string | false | undefined)[]): string =>
  parts.filter((part) => part !== undefined && part !== false && part !== "").join(" ");
