import { join } from 'node:path';
import { refPath, resolveLayout, strategiesLabel, outputLabel, type WorkspaceLayout } from './layout.js';

/** 当前工作区（结果缓存在 layout 里，一个进程只判定一次） */
export function layout(): WorkspaceLayout {
  return resolveLayout();
}

/** 工作区锚点：project/legacy 是项目根，global 是 ~/.holdwell */
export function repoRoot(): string {
  return layout().root;
}

export function workspaceBase(): string {
  return layout().baseDir;
}

export function configPath(...seg: string[]): string {
  return join(layout().configDir, ...seg);
}

export function strategiesRoot(): string {
  return layout().strategiesDir;
}

export function dataRoot(): string {
  return layout().dataDir;
}

/** 产物路径：snapshots / orders / fills / ledger / replay … */
export function outPath(...seg: string[]): string {
  return join(layout().outputDir, ...seg);
}

/** 工作区锚点下的相对路径（只用于 web 静态资源这类仓库内部件） */
export function rootPath(...seg: string[]): string {
  return join(layout().root, ...seg);
}

export { refPath, strategiesLabel, outputLabel };
export type { WorkspaceLayout, WorkspaceScope } from './layout.js';
