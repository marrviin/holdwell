/**
 * HTML 模板编译与沙箱文档构建。模板语法：
 * - `{{#rows}}…{{/rows}}` 遍历查询结果每一行，块内 `{{列名}}` 取当前行的列值；
 * - 块外 `{{列名}}` / `{{rowCount}}` / `{{_first}}`（首行首列）取首行上下文；
 * - `{{列名}}` 默认 HTML 转义，`{{{列名}}}` 原样输出（srcdoc 在 sandbox iframe
 *   无 allow-scripts 下渲染，脚本不执行、拿不到 preload bridge，原样输出也安全）。
 * 设计见 docs/dashboard.md §2。
 */
import type { SqlResult } from "./types";

const ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ESC[ch]);
}

const TOKEN_RE = /\{\{\{([^{}]+?)\}\}\}|\{\{\s*([^{}]+?)\s*\}\}/g;
const LOOP_RE = /\{\{#rows\}\}([\s\S]*?)\{\{\/rows\}\}/g;

function fill(chunk: string, ctx: Record<string, unknown>): string {
  return chunk.replace(TOKEN_RE, (_m, raw, key) => {
    const k = (raw ?? key ?? "").trim();
    const v = ctx[k];
    return raw !== undefined ? String(v ?? "") : escapeHtml(v);
  });
}

export function renderTemplate(template: string, data: SqlResult): string {
  const rootCtx: Record<string, unknown> = {
    ...data.rows[0],
    rowCount: data.rowCount,
    _first: data.rows[0]?.[data.columns[0]],
  };
  // 循环块先按行展开，块外片段再注入首行上下文；两步分开，
  // 数据值里出现的 `{{` 不会被二次展开。
  const parts: string[] = [];
  let last = 0;
  for (const m of template.matchAll(LOOP_RE)) {
    const start = m.index ?? 0;
    parts.push(
      fill(template.slice(last, start), rootCtx),
      data.rows
        .map((row) => fill(m[1], { ...row, rowCount: data.rowCount }))
        .join(""),
    );
    last = start + m[0].length;
  }
  parts.push(fill(template.slice(last), rootCtx));
  return parts.join("");
}

/** srcdoc 不继承宿主样式：把主题变量快照进文档，模板可用 var(--foreground) 等 */
const THEME_VARS = [
  "background",
  "foreground",
  "muted",
  "muted-foreground",
  "border",
  "primary",
  "primary-foreground",
  "accent",
  "card",
  "card-foreground",
] as const;

function baseCss(): string {
  const vars = THEME_VARS.map((v) => {
    const value = getComputedStyle(document.documentElement)
      .getPropertyValue(`--${v}`)
      .trim();
    return value ? `--${v}:${value}` : "";
  })
    .filter(Boolean)
    .join(";");
  return `:root{${vars}}body{margin:0;background:transparent;color:var(--foreground);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:13px;line-height:1.5}`;
}

export function buildCardSrcDoc(template: string, data: SqlResult): string {
  return `<style>${baseCss()}</style>${renderTemplate(template, data)}`;
}
