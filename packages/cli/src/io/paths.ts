import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

let cachedRoot: string | null = null;

/** 从 cwd 向上找 pnpm-workspace.yaml；支持 FIN_ROOT 覆盖 */
export function repoRoot(): string {
  if (cachedRoot) return cachedRoot;
  if (process.env.FIN_ROOT) {
    cachedRoot = resolve(process.env.FIN_ROOT);
    return cachedRoot;
  }
  let dir = process.cwd();
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) {
      cachedRoot = dir;
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error('找不到 pnpm-workspace.yaml，无法定位仓库根（可设 FIN_ROOT）');
    dir = parent;
  }
}

export function outPath(...seg: string[]): string {
  return join(repoRoot(), '.output', ...seg);
}

export function rootPath(...seg: string[]): string {
  return join(repoRoot(), ...seg);
}
