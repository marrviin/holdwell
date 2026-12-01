/**
 * 工作区布局解析。三件事必须一次说清：
 * 1) 工作区在哪（从 cwd 向上找，命中即停，不做多层叠加）
 * 2) 三种形态：project（`<项目>/.holdwell`）、global（`~/.holdwell`）、legacy（旧 monorepo：`packages/strategies` + `.output`）
 * 3) 每个目录的绝对路径。调用方不要再自己 join 相对路径。
 *
 * 判定顺序（逐层向上，同一层内按 1→3）：
 *   1. `<dir>/.holdwell/holdwell.yaml`        → project（已 init；兼容旧 `fin.yaml`）
 *   2. `pnpm-workspace.yaml` + `packages/strategies` → legacy（兼容旧仓库）
 *   3. `.git` 或 `package.json`              → project（尚未 init，命令需要先 holdwell init）
 *   全部未命中 → `~/.holdwell`（global）
 * `HOLDWELL_ROOT`（兼容旧 `FIN_ROOT`）显式指定时最高优先级，不再向上查找。
 */
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

export type WorkspaceScope = 'project' | 'global' | 'legacy';

export interface WorkspaceLayout {
  scope: WorkspaceScope;
  /** 锚点：project/legacy 是项目根；global 是 `~/.holdwell` */
  root: string;
  /** 用户资产的父目录：project 是 `<root>/.holdwell`；global/legacy 等于 root */
  baseDir: string;
  configDir: string;
  strategiesDir: string;
  dataDir: string;
  outputDir: string;
  /** 判定依据，doctor/init 直接打印，避免用户猜 */
  reason: string;
}

export const HOLDWELL_DIR = '.holdwell';
export const WORKSPACE_MARKER = 'holdwell.yaml';
/** 旧工作区标记，读到即当 project，不主动改写 */
export const LEGACY_MARKER = 'fin.yaml';
export const LEGACY_STRATEGIES = join('packages', 'strategies');

let cached: WorkspaceLayout | null = null;

/** `/tmp` 与 `/private/tmp` 这类软链会让字符串比较失败，统一按真实路径比 */
function samePath(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

function make(root: string, scope: WorkspaceScope, reason: string): WorkspaceLayout {
  const baseDir = scope === 'project' ? join(root, HOLDWELL_DIR) : root;
  return {
    scope,
    root,
    baseDir,
    reason,
    configDir: join(baseDir, 'config'),
    strategiesDir: scope === 'legacy' ? join(root, LEGACY_STRATEGIES) : join(baseDir, 'strategies'),
    dataDir: join(baseDir, 'data'),
    outputDir: scope === 'legacy' ? join(root, '.output') : join(baseDir, 'output'),
  };
}

function detectAt(dir: string): WorkspaceLayout | null {
  for (const marker of [WORKSPACE_MARKER, LEGACY_MARKER]) {
    if (existsSync(join(dir, HOLDWELL_DIR, marker))) {
      // 家目录下的 .holdwell 是全局工作区：root 指向 .holdwell 本身，不指向 ~
      if (samePath(dir, homedir())) {
        return make(join(dir, HOLDWELL_DIR), 'global', `${HOLDWELL_DIR}/${marker}`);
      }
      return make(dir, 'project', `${HOLDWELL_DIR}/${marker}`);
    }
  }
  if (existsSync(join(dir, 'pnpm-workspace.yaml')) && existsSync(join(dir, LEGACY_STRATEGIES))) {
    return make(dir, 'legacy', 'pnpm-workspace.yaml + packages/strategies');
  }
  return null;
}

export function resolveLayout(): WorkspaceLayout {
  if (cached) return cached;

  const override = (process.env.HOLDWELL_ROOT ?? process.env.FIN_ROOT)?.trim();
  if (override) {
    const dir = resolve(override);
    cached = detectAt(dir) ?? make(dir, 'project', 'HOLDWELL_ROOT');
    return cached;
  }

  const home = homedir();
  let dir = resolve(process.cwd());

  for (;;) {
    // cwd 已经站在 .holdwell 里：归到父目录的 project 作用域，不再嵌套
    if (
      basename(dir) === HOLDWELL_DIR &&
      [WORKSPACE_MARKER, LEGACY_MARKER].some((m) => existsSync(join(dir, m)))
    ) {
      cached = make(dirname(dir), 'project', `当前目录在 ${HOLDWELL_DIR} 内`);
      return cached;
    }
    const hit = detectAt(dir);
    if (hit) {
      cached = hit;
      return cached;
    }
    if (!samePath(dir, home) && dir !== '/' && (existsSync(join(dir, '.git')) || existsSync(join(dir, 'package.json')))) {
      cached = make(dir, 'project', '.git/package.json');
      return cached;
    }
    const parent = dirname(dir);
    if (parent === dir || samePath(dir, home)) break;
    dir = parent;
  }

  cached = make(join(home, HOLDWELL_DIR), 'global', '未找到项目标记');
  return cached;
}

/** 仅测试用：切换 cwd / HOLDWELL_ROOT 后重置缓存 */
export function resetLayoutCache(): void {
  cached = null;
}

/** init 用：按给定根目录构造布局，不写缓存、不影响当前进程的判定 */
export function layoutFor(root: string, scope: WorkspaceScope = 'project'): WorkspaceLayout {
  return make(resolve(root), scope, scope === 'global' ? 'init --global' : 'init');
}

function tail(rel: string, head: string): string {
  return rel.slice(head.length).replace(/^\/+/, '');
}

/**
 * 把仓库内的相对引用解析成绝对路径。
 * `config/...`、`strategies/...`、`data/...` 走工作区目录，其余相对 root。
 */
export function refPath(rel: string): string {
  if (isAbsolute(rel)) return rel;
  const L = resolveLayout();
  if (rel === 'config' || rel.startsWith('config/')) return join(L.configDir, tail(rel, 'config'));
  if (rel === 'strategies' || rel.startsWith('strategies/')) return join(L.strategiesDir, tail(rel, 'strategies'));
  if (rel === 'data' || rel.startsWith('data/')) return join(L.dataDir, tail(rel, 'data'));
  return join(L.root, rel);
}

/** 策略目录的可读标签：legacy 显示 packages/strategies/x，新布局显示 strategies/x */
export function strategiesLabel(dir?: string): string {
  const L = resolveLayout();
  const head = L.scope === 'legacy' ? 'packages/strategies' : 'strategies';
  return dir ? `${head}/${dir}` : head;
}

/** 产物目录的可读标签（旧布局是 .output，新布局是 .holdwell/output） */
export function outputLabel(...seg: string[]): string {
  const L = resolveLayout();
  const head = L.scope === 'legacy' ? '.output' : L.scope === 'project' ? `${HOLDWELL_DIR}/output` : 'output';
  return [head, ...seg].join('/');
}
