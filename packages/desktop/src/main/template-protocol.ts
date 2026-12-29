/**
 * 仪表盘模板文档协议：holdwell-template://c/<key>。
 *
 * 为什么不走 srcdoc：srcdoc 文档继承宿主页 CSP（index.html 是 script-src 'self'），
 * 模板里的内联脚本会被 CSP 拦掉，而 iframe 内的 meta CSP 只能收紧不能放宽。
 * 自定义协议的响应自带 CSP：放行内联脚本/样式（模板卡的前提），其余全禁——
 * connect-src 落到 default-src 'none'，模板脚本发不了网络请求；仍配 sandbox="allow-scripts"
 * （不给 same-origin），iframe 是 opaque origin，拿不到宿主 DOM 与 preload bridge。
 *
 * 文档由 renderer 渲染好后经 dash_template_doc 命令放入，按内容 sha256 去重，LRU 淘汰。
 */
import { createHash } from "node:crypto";
import { protocol } from "electron";

const SCHEME = "holdwell-template";
const MAX_DOCS = 200;

const docs = new Map<string, string>(); // key -> html；插入序即 LRU 序

/** 必须在 app ready 之前调用（registerSchemesAsPrivileged 的时点要求） */
export function registerTemplateScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ]);
}

/** app ready 后调用，挂协议 handler */
export function installTemplateProtocolHandler(): void {
  protocol.handle(SCHEME, (req) => {
    // URL 形如 holdwell-template://c/<key>：host 是命名空间 "c"，key 在 pathname
    const key = new URL(req.url).pathname.replace(/^\//, "");
    const html = key ? docs.get(key) : undefined;
    if (!html) return new Response("template not found", { status: 404 });
    // touch LRU：删了重插，把 key 挪到最新
    docs.delete(key);
    docs.set(key, html);
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:",
      },
    });
  });
}

/** 放入渲染好的模板文档，返回可作 iframe src 的 URL（内容去重） */
export function putTemplateDoc(html: string): string {
  const key = createHash("sha256").update(html).digest("hex").slice(0, 24);
  docs.delete(key);
  docs.set(key, html);
  if (docs.size > MAX_DOCS) {
    const oldest = docs.keys().next().value;
    if (oldest) docs.delete(oldest);
  }
  return `${SCHEME}://c/${key}`;
}
