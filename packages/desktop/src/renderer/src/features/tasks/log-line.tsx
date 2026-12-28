import type { ReactNode } from "react";

/**
 * 执行日志语义着色：按行首执行器/脚本标记区分阶段与级别，而非语法高亮。
 * runner=中性、progress=主色、done=success、error/fail=destructive；无标记行继承默认色。
 */
const MARKER_CLASS: Record<string, string> = {
  runner: "text-muted-foreground",
  progress: "text-primary",
  done: "text-success",
  error: "text-destructive",
  fail: "text-destructive",
};

const MARKER_RE = /^\[(runner|progress|done|error|fail)\]/;
const INLINE_RE = /((?:done|total)=\d+|\d{4}-\d{2}-\d{2})/g;
const TS_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) /;

/** 拆分 runner 写入的 ISO 时间戳前缀：ts 用于活动重建与弱化展示，body 进语义着色 */
export function splitLogTimestamp(line: string): {
  ts: string | null;
  body: string;
} {
  const m = TS_RE.exec(line);
  return m
    ? { ts: m[1], body: line.slice(m[1].length + 1) }
    : { ts: null, body: line };
}

/** 行级颜色（挂在 CodeBlockLine 上） */
export function logLineClassName(line: string): string {
  const m = MARKER_RE.exec(line);
  return m ? (MARKER_CLASS[m[1]] ?? "") : "";
}

/** 行内轻量强调：done=/total= 计数加粗提亮，ISO 日期次级强调 */
export function logLineBody(text: string): ReactNode {
  return text.split(INLINE_RE).map((part, i) => {
    if (/^(?:done|total)=\d+$/.test(part)) {
      return (
        <span key={i} className="font-medium text-foreground">
          {part}
        </span>
      );
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(part)) {
      return (
        <span key={i} className="text-foreground/80">
          {part}
        </span>
      );
    }
    return part;
  });
}