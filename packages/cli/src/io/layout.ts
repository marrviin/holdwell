/**
 * 工作区布局：固定为 `~/.holdwell`，路径全部由此推导，调用方不要再自己 join 相对路径。
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface WorkspaceLayout {
  root: string;
  configDir: string;
  strategiesDir: string;
  dataDir: string;
  outputDir: string;
}

export const HOLDWELL_DIR = '.holdwell';
export const WORKSPACE_MARKER = 'holdwell.yaml';

function make(): WorkspaceLayout {
  const root = join(homedir(), HOLDWELL_DIR);
  return {
    root,
    configDir: join(root, 'config'),
    strategiesDir: join(root, 'strategies'),
    dataDir: join(root, 'data'),
    outputDir: join(root, 'output'),
  };
}

export function resolveLayout(): WorkspaceLayout {
  return make();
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

/**
 * 仅本仓库开发用：从 CLI 模块位置向上找仓库根（以 packages/web 为标志），按 npm 包安装时返回 undefined。
 */
export function repoPath(...seg: string[]): string | undefined {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (; dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(join(dir, 'packages', 'web', 'package.json'))) return join(dir, ...seg);
    if (dir.endsWith('/node_modules')) return undefined;
  }
  return undefined;
}

/** 策略目录的可读标签：strategies/x */
export function strategiesLabel(dir?: string): string {
  return dir ? `strategies/${dir}` : 'strategies';
}

/** 产物目录的可读标签：output/x */
export function outputLabel(...seg: string[]): string {
  return ['output', ...seg].join('/');
}
