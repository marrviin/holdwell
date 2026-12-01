import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import YAML from 'yaml';
import { digestOf, sha256 } from '@holdwell/core';
import type { Bar, LedgerState, RiskConfig, UniverseItem } from '@holdwell/core';
import { outPath, refPath, strategiesRoot } from './paths.js';
import { CliError } from './envelope.js';

export function readYaml<T>(relPath: string): T {
  const file = isAbsolute(relPath) ? relPath : refPath(relPath);
  if (!existsSync(file)) throw new CliError(`配置文件不存在: ${relPath}`);
  return YAML.parse(readFileSync(file, 'utf8')) as T;
}

export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, file);
}

export interface UniverseConfig {
  name: string;
  lotSize: number;
  benchmark: string;
  items: UniverseItem[];
}

/** 策略默认使用自身目录下的 universe.yaml；只有显式配置 universe 字段才外部引用 */
export function resolveUniverseRef(dir: string, ref?: string): string {
  const own = join(strategiesRoot(), dir, ref ?? 'universe.yaml');
  if (ref) {
    const external = refPath(ref);
    if (existsSync(external)) return external;
  }
  return own;
}

export function loadUniverse(dir: string, universeRef?: string): UniverseConfig {
  const path = resolveUniverseRef(dir, universeRef);
  const raw = readYaml<UniverseConfig>(path);
  const items = raw.items.map(
    (item) =>
      ({
        ...item,
        // YAML 会把 510300 读成数字，必须归一成 6 位字符串
        code: String(item.code).padStart(6, '0'),
        name: String(item.name),
      }) as UniverseItem,
  );
  for (const item of items) {
    if (!item.tradable) item.tradable = true;
    if (!item.lotSize) item.lotSize = raw.lotSize;
  }
  return { ...raw, items, benchmark: String(raw.benchmark).padStart(6, '0') };
}

export function loadRisk(strategyRisk?: Partial<RiskConfig>): RiskConfig {
  const base = readYaml<RiskConfig>('config/risk.yaml');
  return { ...base, ...(strategyRisk ?? {}) };
}

export interface StrategyFile {
  id: string;
  name: string;
  version: string;
  params: { frozen: Record<string, number | string | boolean>; experiment?: Record<string, number | string | boolean> };
  risk?: Partial<RiskConfig>;
  /** 可选：不写就用 <skillDir>/universe.yaml */
  universe?: string;
  cadence: string;
}

export function loadStrategyYaml(dir: string): StrategyFile {
  return readYaml<StrategyFile>(join(strategiesRoot(), dir, 'strategy.yaml'));
}

export interface SnapshotMeta {
  asOf: string;
  fetchedAt: string;
  provider: string;
  benchmark: string;
  rows: number;
  codes: string[];
  digest: string;
  queries: { query: string; provider?: string; url?: string; fetchedAt: string }[];
}

export interface Snapshot {
  asOf: string;
  meta: SnapshotMeta;
  barsByCode: Map<string, Bar[]>;
  tradingDays: string[];
  digest: string;
}

export function listSnapshots(): string[] {
  const dir = outPath('snapshots');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((d) => existsSync(join(dir, d, 'meta.json'))).sort();
}

export function loadSnapshot(asOfArg?: string): { snapshot: Snapshot; warning?: string } {
  const available = listSnapshots();
  if (available.length === 0) {
    throw new CliError('无快照：先 holdwell data ingest 灌真实行情（唯一默认路径）；仅验链路可用 data fixture（需用户明确同意，后续命令加 --allow-synthetic）');
  }
  let asOf = asOfArg;
  let dirAsOf: string;
  let warnings: string[] = [];
  if (!asOf) {
    dirAsOf = available[available.length - 1]!;
    asOf = dirAsOf;
    warnings.push(`未指定 --as-of，回落到最新快照 ${dirAsOf}`);
  } else if (available.includes(asOf)) {
    dirAsOf = asOf;
  } else {
    // 允许「用更晚的快照、按时间点截断」——这是回放的正确语义，同时防止拿到未来数据
    const next = available.find((a) => a > asOf!);
    if (!next) throw new CliError(`无快照 ${asOf}：现有 ${available.join(', ')}`);
    dirAsOf = next;
    warnings.push(`快照 ${next} 截断到 ${asOf}（只使用该日及之前的数据）`);
  }

  const dir = outPath('snapshots', dirAsOf);
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as SnapshotMeta;
  const barsByCode = new Map<string, Bar[]>();
  const lines = readFileSync(join(dir, 'bars.jsonl'), 'utf8').split('\n').filter(Boolean);
  for (const line of lines) {
    const bar = JSON.parse(line) as Bar;
    if (bar.date > asOf!) continue;
    const list = barsByCode.get(bar.code) ?? [];
    list.push(bar);
    barsByCode.set(bar.code, list);
  }
  for (const list of barsByCode.values()) list.sort((a, b) => (a.date < b.date ? -1 : 1));

  const bench = barsByCode.get(meta.benchmark);
  const tradingDays = bench
    ? bench.map((b) => b.date)
    : [...new Set(lines.map((l) => (JSON.parse(l) as Bar).date))].filter((d) => d <= asOf!).sort();

  const truncated = dirAsOf !== asOf;
  const digest = truncated
    ? sha256([...barsByCode.values()].flat().sort((a, b) => (a.code === b.code ? (a.date < b.date ? -1 : 1) : a.code < b.code ? -1 : 1)))
    : meta.digest;

  return {
    snapshot: { asOf: asOf!, meta: { ...meta, asOf: asOf! }, barsByCode, tradingDays, digest },
    warning: warnings.length ? warnings.join('；') : undefined,
  };
}

/** 合成快照的产出没有投资含义：选股/出单/结算/回放默认拒绝，必须显式 --allow-synthetic */
export function assertNotSynthetic(meta: SnapshotMeta, allow: boolean): void {
  if (meta.provider !== 'synthetic-fixture' || allow) return;
  throw new CliError(
    `快照 ${meta.asOf} 是合成数据（provider=synthetic-fixture），产出无投资含义，默认拒绝。真实使用请先 holdwell data ingest 灌真实行情；确要验证链路请显式加 --allow-synthetic`,
    3,
  );
}

/** 截至 asOf 的行情视图，杜绝前视偏差 */
export function seriesUntil(barsByCode: Map<string, Bar[]>, asOf: string) {
  return (code: string): Bar[] => (barsByCode.get(code) ?? []).filter((b) => b.date <= asOf);
}

export function writeSnapshot(asOf: string, meta: Omit<SnapshotMeta, 'rows' | 'codes' | 'digest' | 'asOf'>, bars: Bar[]): SnapshotMeta {
  const dir = outPath('snapshots', asOf);
  mkdirSync(dir, { recursive: true });
  const sorted = [...bars].sort((a, b) => (a.code === b.code ? (a.date < b.date ? -1 : 1) : a.code < b.code ? -1 : 1));
  const digest = sha256(sorted);
  const full: SnapshotMeta = {
    asOf,
    fetchedAt: meta.fetchedAt,
    provider: meta.provider,
    benchmark: meta.benchmark,
    rows: sorted.length,
    codes: [...new Set(sorted.map((b) => b.code))].sort(),
    digest,
    queries: meta.queries,
  };
  writeFileSync(join(dir, 'bars.jsonl'), sorted.map((b) => JSON.stringify(b)).join('\n') + '\n');
  writeJson(join(dir, 'meta.json'), full);
  return full;
}

export function emptyLedgerState(capital: number): LedgerState {
  return { cash: capital, positions: [], equity: capital, lastWeek: null };
}

export function loadLedgerState(capital: number): LedgerState {
  const file = outPath('ledger', 'state.json');
  if (!existsSync(file)) return emptyLedgerState(capital);
  return JSON.parse(readFileSync(file, 'utf8')) as LedgerState;
}

export function saveLedgerState(state: LedgerState): void {
  writeJson(outPath('ledger', 'state.json'), state);
}

export function writeWeekLedger(week: string, payload: unknown): void {
  writeJson(outPath('ledger', 'weeks', `${week}.json`), payload);
}

export function readOrderFile(week: string, dirName: string): unknown {
  return JSON.parse(readFileSync(outPath('orders', week, `${dirName}.json`), 'utf8'));
}

export function orderDirExists(week: string): boolean {
  return existsSync(outPath('orders', week));
}

export function listOrders(week: string): string[] {
  const dir = outPath('orders', week);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'manifest.json').sort();
}

export function digestOrder(order: unknown): string {
  return digestOf(order);
}
