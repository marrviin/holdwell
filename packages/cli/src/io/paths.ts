import { join } from 'node:path';
import { refPath, resolveLayout, strategiesLabel, outputLabel, repoPath, type WorkspaceLayout } from './layout.js';

/** 工作区：固定 ~/.holdwell */
export function layout(): WorkspaceLayout {
  return resolveLayout();
}

/** 工作区根：~/.holdwell */
export function workspaceRoot(): string {
  return layout().root;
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

/** 工作区根下的路径 */
export function rootPath(...seg: string[]): string {
  return join(layout().root, ...seg);
}

export { refPath, strategiesLabel, outputLabel, repoPath };
export type { WorkspaceLayout } from './layout.js';
