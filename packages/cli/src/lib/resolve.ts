import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { RiskConfig, Strategy } from '@holdwell/core';
import { CliError } from '../io/envelope.js';
import { strategiesLabel, strategiesRoot } from '../io/paths.js';
import { loadStrategyModule } from './strategy-loader.js';
import { loadRisk, loadStrategyYaml, loadUniverse, type StrategyFile, type UniverseConfig } from '../io/store.js';

export interface StrategyEntry {
  dir: string;
  id: string;
  name: string;
  version: string;
  files: { skill: boolean; config: boolean; code: boolean; changelog: boolean; universe: boolean };
}

export interface ResolvedStrategy {
  dir: string;
  strategy: Strategy;
  yaml: StrategyFile;
  universe: UniverseConfig;
  risk: RiskConfig;
}

/** 扫描技能根目录：一个目录有 strategy.yaml 就是一个策略，无需注册表 */
export function listStrategyDirs(): StrategyEntry[] {
  const root = strategiesRoot();
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((d) => !d.startsWith('.') && existsSync(join(root, d, 'strategy.yaml')))
    .sort()
    .map((dir) => {
      const yaml = loadStrategyYaml(dir);
      return {
        dir,
        id: yaml.id,
        name: yaml.name,
        version: yaml.version,
        files: {
          skill: existsSync(join(root, dir, 'SKILL.md')),
          config: true,
          code: existsSync(join(root, dir, 'strategy.ts')),
          changelog: existsSync(join(root, dir, 'changelog.yaml')),
          universe: existsSync(join(root, dir, 'universe.yaml')),
        },
      };
    });
}

const cache = new Map<string, ResolvedStrategy>();

/** 运行时动态加载技能目录里的 strategy.ts（tsx 直接执行 TS） */
export async function resolveStrategy(
  key: string,
  variant: 'frozen' | 'experiment' = 'frozen',
): Promise<ResolvedStrategy> {
  const entries = listStrategyDirs();
  const hit = entries.find((e) => e.dir === key || e.id === key);
  if (!hit) {
    throw new CliError(
      entries.length
        ? `未知策略 "${key}"，可选: ${entries.map((e) => e.dir).join(', ')}`
        : `未知策略 "${key}"：当前还没有策略，先 holdwell strategy scaffold（或按 holdwell 技能创建）`,
      4,
    );
  }
  const cached = cache.get(`${hit.dir}:${variant}`);
  if (cached) return cached;

  for (const [name, ok] of Object.entries(hit.files)) {
    if (!ok) throw new CliError(`技能目录 ${strategiesLabel(hit.dir)} 缺少 ${name}，不符合 skill 结构`);
  }

  const file = join(strategiesRoot(), hit.dir, 'strategy.ts');
  const mod = await loadStrategyModule(file);
  if (!mod.default || typeof mod.default.select !== 'function') {
    throw new CliError(`${strategiesLabel(hit.dir)}/strategy.ts 必须 default export 一个 defineStrategy(...)`);
  }

  const yaml = loadStrategyYaml(hit.dir);
  const risk: RiskConfig = { ...loadRisk(), ...(yaml.risk ?? {}) };
  const params = yaml.params[variant] ?? yaml.params.frozen;
  if (!params) throw new CliError(`策略 ${key} 缺少 params.${variant}`);

  const resolved: ResolvedStrategy = {
    dir: hit.dir,
    strategy: mod.default,
    yaml,
    universe: loadUniverse(hit.dir, yaml.universe),
    risk,
  };
  cache.set(`${hit.dir}:${variant}`, resolved);
  return resolved;
}

export function paramsOf(r: ResolvedStrategy, variant: 'frozen' | 'experiment') {
  return r.yaml.params[variant] ?? r.yaml.params.frozen;
}
