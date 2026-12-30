/**
 * 实验室文件本地服务：127.0.0.1 回环 HTTP，供媒体元素（<video>/<audio>）加载
 * 项目内文件。
 *
 * 为什么不用 holdwell-lab:// 协议：Chromium 媒体栈对自定义协议有 URL 安全检查，
 * <video> 会报 "Media load rejected by URL safety check"（iframe 不受限）；
 * http 回环无此限制，且原生配合 Range 分段（本服务实现 206/416）。
 *
 * 鉴权与暴露面：仅监听 127.0.0.1，随机端口；URL 前缀为随机 token（每次启动
 * 重新生成、不落盘），本地进程猜不出 token 即无法访问；路径防护与命令层同款
 * （host 为项目 id，resolve 后不得越出项目目录）。
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

import { MIME_BY_EXT, resolveLogAssetDir, resolveRoot } from "./lab";

let origin: string | null = null;
const token = randomBytes(16).toString("hex");

/** 启动回环文件服务（app ready 后调用一次）；端口随机分配 */
export function startLabFileServer(): void {
  const server = createServer((req, res) => {
    try {
      handle(req, res);
    } catch (err) {
      res.writeHead(404);
      res.end(String(err));
    }
  });
  server.listen(0, "127.0.0.1", () => {
    const addr = server.address();
    if (addr !== null && typeof addr === "object") {
      origin = `http://127.0.0.1:${addr.port}/${token}`;
    }
  });
  // 服务随主进程退出，无优雅关闭需求
  server.unref();
}

/** 文件服务基址（含 token），形如 http://127.0.0.1:<port>/<token>；未就绪为 null */
export function labFileServerOrigin(): string | null {
  return origin;
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  // /<token>/<projectId>/<relPath...>           → 项目工作区文件
  // /<token>/logs/<projectId>/<logId>/<rel...>  → 实验日志文章目录（正文引用的图片等）
  const parts = url.pathname.replace(/^\//, "").split("/");
  if (parts[0] !== token || parts.length < 3) {
    res.writeHead(403);
    res.end();
    return;
  }
  let root: string;
  let rel: string;
  if (parts[1] === "logs" && parts.length >= 5) {
    root = resolveLogAssetDir(parts[2], parts[3]);
    rel = parts.slice(4).map(decodeURIComponent).join("/");
  } else {
    root = resolveRoot(parts[1]);
    rel = parts.slice(2).map(decodeURIComponent).join("/");
  }

  const abs = resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  const st = statSync(abs);
  if (!st.isFile()) {
    res.writeHead(400);
    res.end();
    return;
  }
  const buf = readFileSync(abs);
  const ext = abs.slice(abs.lastIndexOf(".") + 1).toLowerCase();
  const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";

  // Range 分段：媒体拖进度条时 Chromium 发 Range 请求，须回 206
  const range = req.headers.range;
  if (range !== undefined) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m) {
      res.writeHead(416, { "content-range": `bytes */${st.size}` });
      res.end();
      return;
    }
    let start = m[1] === "" ? undefined : Number.parseInt(m[1], 10);
    let end = m[2] === "" ? undefined : Number.parseInt(m[2], 10);
    if (start === undefined && end !== undefined) {
      start = Math.max(0, st.size - end);
      end = st.size - 1;
    }
    if (start === undefined) start = 0;
    if (end === undefined || end >= st.size) end = st.size - 1;
    if (start > end || start >= st.size) {
      res.writeHead(416, { "content-range": `bytes */${st.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      "content-type": mime,
      "content-range": `bytes ${start}-${end}/${st.size}`,
      "accept-ranges": "bytes",
      "content-length": String(end - start + 1),
    });
    res.end(buf.subarray(start, end + 1));
    return;
  }

  res.writeHead(200, {
    "content-type": mime,
    "accept-ranges": "bytes",
    "content-length": String(buf.length),
  });
  res.end(buf);
}
