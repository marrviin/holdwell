import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { num, str } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import { outPath, repoPath } from '../io/paths.js';

/**
 * `holdwell pulse`：选股盘面看板。
 *
 * **和 `dashboard` 是两个独立产物**：不同端口、不同静态入口（pulse.html）、不同数据文件
 * （.output/pulse/pulse.json）。共用同一份构建产物目录，但互不影响——跑 pulse 不会动策略卡。
 */
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
};

function here(): string {
  return dirname(fileURLToPath(import.meta.url));
}

function safe(fn: () => string | undefined): string | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

function resolveStatic(flagDir?: string): string {
  const candidates = [
    flagDir,
    process.env.HOLDWELL_DASHBOARD_DIR,
    join(here(), '..', 'dashboard'),
    join(here(), '..', '..', 'dashboard'),
    safe(() => repoPath('packages/web/dist')),
  ].filter((v): v is string => !!v);

  for (const dir of candidates) {
    if (existsSync(join(dir, 'pulse.html'))) return dir;
  }
  throw new CliError(
    '找不到 pulse 静态资源：先跑 pnpm --filter @holdwell/web build（产物需含 pulse.html），或用 --dir 指定',
    3,
  );
}

function resolvePulseData(flagData: string | undefined): string | null {
  const candidates = [
    flagData,
    process.env.HOLDWELL_PULSE,
    safe(() => outPath('pulse', 'pulse.json')),
  ];
  for (const file of candidates) {
    if (file && existsSync(file)) return file;
  }
  return null;
}

export async function cmdPulse(flags: Record<string, string | boolean>) {
  const port = num(flags, 'port', 8091)!;
  const host = str(flags, 'host', '127.0.0.1')!;
  const dir = resolveStatic(str(flags, 'dir'));

  const send = (res: import('node:http').ServerResponse, file: string) => {
    const body = readFileSync(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  };

  const server = createServer((req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}:${port}`);
      const pathname = decodeURIComponent(url.pathname);

      if (pathname === '/data/pulse.json') {
        const file = resolvePulseData(str(flags, 'data'));
        // 没数据就 404，前端据此显示"先跑 screen replay"的引导，而不是画一张空盘面
        if (!file) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }).end('{"days":[]}');
          return;
        }
        send(res, file);
        return;
      }

      // 根路径直接给 pulse.html，避免用户还要记得加文件名
      if (pathname === '/' || pathname === '/index.html') {
        send(res, join(dir, 'pulse.html'));
        return;
      }

      const target = normalize(join(dir, pathname));
      if (!target.startsWith(dir)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      if (existsSync(target) && statSync(target).isFile()) {
        send(res, target);
        return;
      }
      send(res, join(dir, 'pulse.html'));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`pulse error: ${(err as Error).message}`);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const url = `http://${host}:${port}`;
  const data = resolvePulseData(str(flags, 'data'));
  process.stdout.write(
    `\n选股盘面已启动：${url}\n${data ? `数据：${data}` : '数据：未找到 .output/pulse/pulse.json —— 先跑 holdwell screen replay'}\n这是独立看板，不影响 holdwell dashboard（8090）。\nCtrl+C 结束。\n\n`,
  );

  return {
    data: { url, dir, data },
    summary: `pulse 已启动：${url}`,
  };
}
