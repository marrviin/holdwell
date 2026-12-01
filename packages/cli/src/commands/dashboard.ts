import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { num, str } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import { outPath, rootPath } from '../io/paths.js';

/**
 * `holdwell dashboard`：把前端画布当静态资源发出去。
 *
 * 和 `vite preview` 的区别只有一个：`/data/cards.json` 是**运行时**决定的，不是构建时烤进 dist 的。
 * 解析顺序：--cards > $HOLDWELL_CARDS > .output/dashboard/cards.json > packages/web/public/data/cards.json > 包内 examples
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

/** 仓库根探测会抛错（包被全局安装、不在仓库里时），这里统一降级成 undefined */
function safe(fn: () => string): string | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

function here(): string {
  return dirname(fileURLToPath(import.meta.url));
}

/** 静态资源目录：构建产物 packages/cli/dashboard，开发期回落到 packages/web/dist */
function resolveStatic(flagDir?: string): string {
  const candidates = [
    flagDir,
    process.env.HOLDWELL_DASHBOARD_DIR,
    // 构建后：dist/main.js → ../dashboard
    join(here(), '..', 'dashboard'),
    // 源码直跑：src/commands/dashboard.ts → ../../dashboard
    join(here(), '..', '..', 'dashboard'),
    safe(() => rootPath('packages/web/dist')),
  ].filter((v): v is string => !!v);

  for (const dir of candidates) {
    if (existsSync(join(dir, 'index.html'))) return dir;
  }
  throw new CliError(
    '找不到 dashboard 静态资源：先跑 pnpm --filter @holdwell/web build，或用 --dir 指定目录',
    3,
  );
}

function resolveCards(flagCards: string | undefined, dir: string): { file: string; source: string } | null {
  const candidates: [string | undefined, string][] = [
    [flagCards, '--cards'],
    [process.env.HOLDWELL_CARDS, 'env HOLDWELL_CARDS'],
    [safe(() => outPath('dashboard', 'cards.json')), safe(() => outPath('dashboard')) ?? 'output/dashboard'],
    [safe(() => rootPath('packages/web/public/data/cards.json')), 'packages/web/public/data'],
    [join(dir, 'data', 'cards.json'), '包内示例数据'],
  ];
  for (const [file, source] of candidates) {
    if (file && existsSync(file)) return { file, source };
  }
  return null;
}

export async function cmdDashboard(flags: Record<string, string | boolean>) {
  const port = num(flags, 'port', 8090)!;
  const host = str(flags, 'host', '127.0.0.1')!;
  const dir = resolveStatic(str(flags, 'dir'));
  const cards = resolveCards(str(flags, 'cards'), dir);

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

      if (pathname === '/data/cards.json') {
        // 没有回放数据时不伪装成有数据：回 404，前端据此显示"先建策略"的引导
        if (!cards) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }).end('{"cards":[]}');
          return;
        }
        send(res, cards.file);
        return;
      }

      // 防路径穿越：normalize 后必须仍在静态目录内
      const target = normalize(join(dir, pathname));
      if (!target.startsWith(dir)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      if (existsSync(target) && statSync(target).isFile()) {
        send(res, target);
        return;
      }
      // 其余路径一律回 index.html（前端没有路由，但保留 SPA 习惯）
      send(res, join(dir, 'index.html'));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`dashboard error: ${(err as Error).message}`);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const url = `http://${host}:${port}`;
  const where = cards ? `数据来源：${cards.source}（${cards.file}）` : '暂无回放数据：页面会引导先创建策略（holdwell 技能）再回放';
  process.stdout.write(`\n策略观测台已启动：${url}\n${where}\n导出 3:4 视频需要支持 WebCodecs 的 Chrome。\nCtrl+C 结束。\n\n`);

  return {
    data: { url, dir, cards: cards?.file ?? null, cardsSource: cards?.source ?? null },
    summary: `dashboard 已启动：${url}`,
  };
}
