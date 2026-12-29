import MarkdownIt from "markdown-it";

/**
 * Markdown → HTML（侧栏预览用），基于 markdown-it：
 * html:false 禁用内嵌 HTML（防注入）、linkify 自动识别裸链接；
 * 表格、删除线、任务列表等语法全量支持。
 * 链接统一新窗口打开，避免点击后把应用窗口导航走。
 * 图片相对路径改写到本地媒体服务（assetBase = http://127.0.0.1:<port>/<token>/<projectId>）。
 */
const md = new MarkdownIt({ html: false, linkify: true, breaks: false });

const defaultLinkOpen =
  md.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) =>
    self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet("target", "_blank");
  tokens[idx].attrSet("rel", "noreferrer");
  return defaultLinkOpen(tokens, idx, options, env, self);
};

const defaultImage = md.renderer.rules.image;

md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const src = String(token.attrGet("src") ?? "");
  const assetBase = (env as { assetBase?: string } | undefined)?.assetBase;
  // 带 scheme（http:/data:/自定义协议）或协议相对路径的保持原样；其余按工作区相对路径取媒体服务
  const isAbsolute = /^[a-z][a-z\d+\-.]*:/i.test(src) || src.startsWith("//");
  if (assetBase && !isAbsolute) {
    const rel = src.replace(/^\.?\//, "");
    const encoded = rel
      .split("/")
      .map(encodeURIComponent)
      .join("/");
    token.attrSet("src", `${assetBase}/${encoded}`);
  }
  token.attrSet("loading", "lazy");
  return defaultImage
    ? defaultImage(tokens, idx, options, env, self)
    : self.renderToken(tokens, idx, options);
};

/**
 * 表格增强：按表头列数设置最小宽度（列数 × 110px），并包一层
 * 与页面同宽的 lb-md-twrap 横向滚动容器——表格只在自己内部左右滚，
 * 不撑出预览页面。
 */
function enhanceTables(html: string): string {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (_m, inner) => {
    const thead = inner.match(/<thead>([\s\S]*?)<\/thead>/)?.[1] ?? "";
    const cols = Math.max((thead.match(/<th[\s>]/g) ?? []).length, 1);
    return `<div class="lb-md-twrap"><table style="min-width:${cols * 110}px">${inner}</table></div>`;
  });
}

export function renderMarkdown(
  src: string,
  opts?: { assetBase?: string },
): string {
  return enhanceTables(
    md.render(src, opts ? { assetBase: opts.assetBase } : {}),
  );
}
