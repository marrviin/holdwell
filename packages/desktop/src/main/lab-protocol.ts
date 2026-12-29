/**
 * 实验室文件协议：holdwell-lab://<projectId>/<relPath>。
 *
 * 侧栏 HTML 预览用：模板协议（holdwell-template）的 CSP 网络全禁，
 * 产物 HTML 引用的脚本/样式/本地相对资源都会被拦；本协议直接从项目目录
 * 供文件——相对资源按文档路径解析，HTML 及其引用的本地 css/js/图片均可加载。
 * 响应不带 CSP：项目文件是用户自己的本地内容，与用户用浏览器打开等价；
 * iframe 仍以 sandbox="allow-scripts"（不给 same-origin，opaque origin）
 * 隔离，拿不到宿主 DOM 与 preload bridge。
 * 路径防护：host 必须是已注册项目 id，pathname 解析后不得越出项目目录。
 */
import { readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { protocol } from "electron";

import { MIME_BY_EXT, resolveRoot } from "./lab";

const SCHEME = "holdwell-lab";

/** 必须在 app ready 之前调用（registerSchemesAsPrivileged 的时点要求） */
export function registerLabFileScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      // stream: 让媒体播放器（<video>/<audio>）可用，否则报
      // "Media load rejected by URL safety check"
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

/** app ready 后调用，挂协议 handler */
export function installLabFileProtocolHandler(): void {
  protocol.handle(SCHEME, (req) => {
    try {
      const url = new URL(req.url);
      const projectId = url.hostname;
      const rel = decodeURIComponent(url.pathname.replace(/^\//, ""));
      const root = resolveRoot(projectId);
      const abs = resolve(root, rel);
      if (abs !== root && !abs.startsWith(root + sep)) {
        return new Response("out of project root", { status: 403 });
      }
      const st = statSync(abs);
      if (!st.isFile()) return new Response("not a file", { status: 400 });
      const buf = readFileSync(abs);
      const ext = abs.slice(abs.lastIndexOf(".") + 1).toLowerCase();
      const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";

      // Range 分段响应：视频拖进度条时 Chromium 发 Range 请求，需回 206
      const range = req.headers.get("range");
      if (range !== null) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!m) {
          return new Response(null, {
            status: 416,
            headers: { "content-range": `bytes */${st.size}` },
          });
        }
        let start = m[1] === "" ? undefined : Number.parseInt(m[1], 10);
        let end = m[2] === "" ? undefined : Number.parseInt(m[2], 10);
        if (start === undefined && end !== undefined) {
          // 后缀语法 bytes=-N：取文件末 N 字节
          start = Math.max(0, st.size - end);
          end = st.size - 1;
        }
        if (start === undefined) start = 0;
        if (end === undefined || end >= st.size) end = st.size - 1;
        if (start > end || start >= st.size) {
          return new Response(null, {
            status: 416,
            headers: { "content-range": `bytes */${st.size}` },
          });
        }
        const body = buf.subarray(start, end + 1);
        return new Response(body, {
          status: 206,
          headers: {
            "content-type": mime,
            "content-range": `bytes ${start}-${end}/${st.size}`,
            "accept-ranges": "bytes",
          },
        });
      }

      return new Response(buf, {
        headers: { "content-type": mime, "accept-ranges": "bytes" },
      });
    } catch (err) {
      return new Response(String(err), { status: 404 });
    }
  });
}
