/**
 * 策略模块加载器。两种运行环境都要能跑：
 *
 * 1. 源码直跑（`./bin/holdwell` / `tsx`）：直接 `import()`，tsx 负责编译 TS。
 * 2. 发布版单文件（`node dist/main.js`）：node 不认识 `.ts`，也没有 `@holdwell/core`；
 *    这里用 esbuild 把 strategy.ts（含它 import 的本地文件）打成一段 ESM，
 *    并把 `@holdwell/core` 别名到随包发布的 `core.js`。
 *
 * 别名而不是“让用户自己装 core”是有意的：回放引擎和策略必须共用同一份 core 实现，
 * 否则用户装的 ^0.1.0 与 CLI 内置版本不一致，成交/指标口径会悄悄分叉。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Strategy } from '@holdwell/core';
import { CliError } from '../io/envelope.js';
import { outPath } from '../io/paths.js';

function here(): string {
  return dirname(fileURLToPath(import.meta.url));
}

/** core 模块位置：源码直跑用 packages/core/src/index.ts；打包后用与 main.js 同级的 core.js */
export function coreModulePath(): string {
  const candidates = [
    process.env.HOLDWELL_CORE,
    join(here(), 'core.js'), // dist/core.js
    join(here(), '..', 'core.js'), // dist/lib/core.js（将来拆文件布局）
    join(here(), '..', '..', '..', 'core', 'src', 'index.ts'), // src/lib → packages/core/src/index.ts
  ].filter((v): v is string => !!v);
  for (const c of candidates) if (existsSync(c)) return c;
  throw new CliError(
    '找不到 @holdwell/core 的实现：源码直跑请在仓库内执行，发布版请用完整包（缺 dist/core.js）',
    3,
  );
}

interface EsbuildLike {
  build(opts: unknown): Promise<{ outputFiles?: { text: string }[] }>;
}

async function loadEsbuild(): Promise<EsbuildLike> {
  try {
    return (await import('esbuild')) as unknown as EsbuildLike;
  } catch {
    throw new CliError(
      '当前 node 无法直接执行 .ts，且没装 esbuild：npm i -g @holdwell/cli 重装，或在仓库里用 ./bin/holdwell',
      3,
    );
  }
}

/** node 不认识 .ts 或解析不到 core 时，才需要走打包兜底 */
function needsBundle(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException)?.code ?? '';
  const msg = err instanceof Error ? err.message : String(err);
  return /ERR_UNKNOWN_FILE_EXTENSION|ERR_MODULE_NOT_FOUND|Cannot find package|Unknown file extension/i.test(`${code} ${msg}`);
}

const memory = new Map<string, { default?: Strategy }>();

export async function loadStrategyModule(file: string): Promise<{ default?: Strategy }> {
  const cached = memory.get(file);
  if (cached) return cached;

  if (process.env.HOLDWELL_FORCE_BUNDLE !== '1') {
    try {
      const mod = (await import(pathToFileURL(file).href)) as { default?: Strategy };
      memory.set(file, mod);
      return mod;
    } catch (err) {
      if (!needsBundle(err)) throw err;
      // 落到 esbuild 兜底
    }
  }

  const esbuild = await loadEsbuild();
  const core = coreModulePath();
  const stamp = `${createHash('sha256').update(readFileSync(file, 'utf8')).digest('hex').slice(0, 12)}-${
    statSync(core).mtimeMs
  }`;
  const outFile = outPath('cache', `strategy-${stamp}.mjs`);

  if (!existsSync(outFile)) {
    const result = await esbuild.build({
      entryPoints: [file],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      target: 'node22',
      logLevel: 'silent',
      sourcemap: false,
      external: ['node:*'],
      plugins: [
        {
          name: 'holdwell-core-alias',
          setup(build: {
            onResolve: (o: { filter: RegExp }, cb: () => { path: string }) => void;
          }) {
            build.onResolve({ filter: /^@holdwell\/core$/ }, () => ({ path: core }));
          },
        },
      ],
    } as unknown as Parameters<EsbuildLike['build']>[0]);

    const text = result.outputFiles?.[0]?.text;
    if (!text) throw new CliError(`${file} 编译后没有产物`, 3);
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, text);
  }

  const mod = (await import(pathToFileURL(outFile).href)) as { default?: Strategy };
  memory.set(file, mod);
  return mod;
}
