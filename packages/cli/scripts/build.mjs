/**
 * 打包 @holdwell/cli 成可发布的 npm 包：
 *   1. esbuild 把 src/main.ts 打成单文件 dist/main.js（.js 后缀的导入自动映射回 .ts），
 *      另出一份 dist/core.js 供策略运行时别名，@holdwell/core 不随包单独发布
 *   2. 把 packages/web/dist 复制进 packages/cli/dashboard（前端静态资源随包走）
 *   3. dashboard/data 保持空目录：不带开发机上的回放残留，也不塞演示策略，
 *      新用户首次打开看到的是"先建策略"的引导
 *
 * 用法：pnpm --filter @holdwell/cli build（会先构建 web）
 */
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, '..');
const root = join(pkgDir, '..', '..');

/** esbuild 在 pnpm 下没有提升到根 node_modules，这里按候选路径找 */
async function loadEsbuild() {
  try {
    return await import('esbuild');
  } catch {
    /* fallthrough */
  }
  const pnpmDir = join(root, 'node_modules', '.pnpm');
  if (existsSync(pnpmDir)) {
    const hits = readdirSync(pnpmDir)
      .filter((d) => d.startsWith('esbuild@'))
      .sort()
      .reverse();
    for (const d of hits) {
      const lib = join(pnpmDir, d, 'node_modules', 'esbuild', 'lib', 'main.js');
      if (existsSync(lib)) return await import(pathToFileURL(lib).href);
    }
  }
  throw new Error('找不到 esbuild：pnpm add -D esbuild --filter @holdwell/cli');
}

/** 源码里的导入写了 .js 后缀（Node ESM 习惯），打包时要映射回 .ts */
const jsToTs = {
  name: 'js-to-ts',
  setup(build) {
    build.onResolve({ filter: /\.(?:js)$/ }, (args) => {
      if (!args.path.startsWith('.')) return null;
      const bases = [args.resolveDir];
      for (const base of bases) {
        const ts = join(base, args.path.replace(/\.js$/, '.ts'));
        if (existsSync(ts)) return { path: ts };
        const tsx = join(base, args.path.replace(/\.js$/, '.tsx'));
        if (existsSync(tsx)) return { path: tsx };
      }
      return null;
    });
  },
};

const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));

const esbuild = await loadEsbuild();

rmSync(join(pkgDir, 'dist'), { recursive: true, force: true });

await esbuild.build({
  entryPoints: [join(pkgDir, 'src', 'main.ts')],
  outfile: join(pkgDir, 'dist', 'main.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  // 全部打进单文件；esbuild 例外：策略加载器在运行时按需调用它编译用户的 strategy.ts
  external: ['esbuild'],
  // yaml 是 CJS 包，里面会 require('process')；ESM 产物需要先把 require 注入回来
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  define: { __CLI_VERSION__: JSON.stringify(pkg.version) },
  plugins: [jsToTs],
  logLevel: 'info',
});

// esbuild 会把首行 shebang 原样保留，这里换成 node
const outFile = join(pkgDir, 'dist', 'main.js');
const code = readFileSync(outFile, 'utf8');
writeFileSync(outFile, code.replace(/^#!.*\n/, '#!/usr/bin/env node\n'), 'utf8');
chmodSync(outFile, 0o755);

// 策略运行时：用户 strategy.ts 里的 `import ... from '@holdwell/core'` 会被别名到这里，
// 保证策略与回放引擎共用同一份实现（不依赖用户自己装哪个版本）
await esbuild.build({
  entryPoints: [join(root, 'packages', 'core', 'src', 'index.ts')],
  outfile: join(pkgDir, 'dist', 'core.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  external: ['node:*'],
  logLevel: 'info',
});

// 前端静态资源
const webDist = join(root, 'packages', 'web', 'dist');
const dashboard = join(pkgDir, 'dashboard');
rmSync(dashboard, { recursive: true, force: true });
if (!existsSync(join(webDist, 'index.html'))) {
  throw new Error('先构建前端：pnpm --filter @holdwell/web build');
}
cpSync(webDist, dashboard, { recursive: true });

// packages/web/public/data 是开发机上跑回放留下的历史数据，不进发布包；
// 包里也不带示例卡片：新用户首次打开 dashboard 应该看到"先建策略"的引导，而不是别人的演示策略
const dataDir = join(dashboard, 'data');
rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir, { recursive: true });

const need = createRequire(import.meta.url);
void need;
console.log('✓ dist/main.js + dist/core.js + dashboard/ 已生成');
console.log(`  dashboard: ${dashboard}`);
console.log('  示例数据: 无（首次打开显示建策略引导，不带演示策略）');
