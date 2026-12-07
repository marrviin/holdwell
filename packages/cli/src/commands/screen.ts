import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import YAML from 'yaml';
import {
  runScreen,
  sha256,
  toPulseItems,
  type Bar,
  type ScreenConfig,
  type ScreenRow,
  type UniverseItem,
} from '@holdwell/core';
import { bool, required, str } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import { outPath, refPath, strategiesRoot, workspaceBase } from '../io/paths.js';
import { assertNotSynthetic, loadSnapshot, seriesUntil, writeJson } from '../io/store.js';

/**
 * `holdwell screen`：选股筛选。
 *
 * 和 `universe scan` 的区别是**它承认自己是一份要留档的规则**：
 * - 规则落在 `<工作区>/screens/<name>.yaml`，每次运行把规则快照 + digest 写进产物
 * - 每只标的都带"卡在哪条规则"，不是只给一个通过名单
 * - `--write-universe` 可以直接把结果覆写成策略的 universe.yaml，且标注来源 digest
 */

export function screensDir(): string {
  return join(workspaceBase(), 'screens');
}

function screenFile(name: string): string {
  // 允许 --screen 传绝对路径或带 .yaml 的名字
  if (name.endsWith('.yaml') || name.endsWith('.yml') || name.startsWith('/')) {
    return refPath(name);
  }
  return join(screensDir(), `${name}.yaml`);
}

export function listScreens(): string[] {
  const dir = screensDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'))
    .map((f) => f.replace(/\.ya?ml$/, ''))
    .sort();
}

export function loadScreen(name: string): { config: ScreenConfig; file: string; digest: string } {
  const file = screenFile(name);
  if (!existsSync(file)) {
    const known = listScreens();
    throw new CliError(
      known.length
        ? `找不到选股规则 "${name}"。现有：${known.join(', ')}`
        : `找不到选股规则 "${name}"：${screensDir()} 下还没有任何 screen.yaml。让我先帮你建一份（流程见 skills/holdwell/references/screen.md）`,
      4,
    );
  }
  const raw = YAML.parse(readFileSync(file, 'utf8')) as ScreenConfig;
  if (!raw || typeof raw !== 'object') throw new CliError(`${file} 不是合法的 screen 配置`, 2);
  if (!Array.isArray(raw.filters) || raw.filters.length === 0) {
    throw new CliError(`${file} 里 filters 为空：至少写一条规则，否则筛选没有意义`, 2);
  }
  if (!raw.candidates) throw new CliError(`${file} 缺少 candidates 字段（候选池 csv 路径）`, 2);
  const config: ScreenConfig = {
    name: raw.name ?? basename(file).replace(/\.ya?ml$/, ''),
    candidates: raw.candidates,
    filters: raw.filters.map((f) => ({
      field: f.field,
      op: f.op,
      value: f.value,
      label: f.label,
    })),
    rank: raw.rank ?? 'mom20',
    limit: raw.limit ?? 20,
  };
  return { config, file, digest: sha256(config).slice(0, 12) };
}

/** 候选池 csv：`代码,name` 或 `代码,名称,板块`，允许 # 注释 */
export function loadCandidates(relOrAbs: string): UniverseItem[] {
  const file = refPath(relOrAbs);
  if (!existsSync(file)) {
    throw new CliError(
      `候选池文件不存在：${file}\n先建一份 csv（每行 \`代码,名称\`），或用 holdwell data ingest 灌完行情后跑 holdwell screen suggest`,
      3,
    );
  }
  const rows = readFileSync(file, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l): UniverseItem | null => {
      const parts = l.split(/[,，\t]+/).map((p) => p.trim());
      const code = (parts[0] ?? '').replace(/\D/g, '').padStart(6, '0');
      if (!/^\d{6}$/.test(code)) return null;
      const item: UniverseItem = { code, name: parts[1] || code };
      if (parts[2]) item.sector = parts[2];
      return item;
    })
    .filter((r): r is UniverseItem => r !== null);
  if (rows.length === 0) throw new CliError(`候选池 ${file} 里没有解析出任何 6 位代码`, 2);
  return rows;
}

/** 用快照把候选池映射成 runScreen 需要的输入 */
function buildInputs(items: UniverseItem[], barsByCode: Map<string, Bar[]>, asOf: string) {
  const series = seriesUntil(barsByCode, asOf);
  return items.map((item) => ({
    code: item.code,
    name: item.name,
    sector: item.sector,
    bars: series(item.code),
  }));
}

function rowBrief(r: ScreenRow) {
  return {
    code: r.code,
    name: r.name,
    passed: r.passed,
    rank: r.rank,
    score: r.score,
    reason: r.failedAt?.text ?? null,
    chg: r.features.chg1,
    mom20: r.features.mom20,
    vol20: r.features.vol20,
    avgAmount20: r.features.avgAmount20,
  };
}

export async function cmdScreen(sub: string | null, flags: Record<string, string | boolean>) {
  if (sub === 'list') {
    const names = listScreens();
    return {
      data: { dir: screensDir(), screens: names },
      summary: names.length ? `共 ${names.length} 份选股规则：${names.join(', ')}` : `还没有选股规则，目录 ${screensDir()}`,
    };
  }

  if (sub === 'run') {
    const name = required(flags, 'screen');
    const { config, file, digest } = loadScreen(name);
    const { snapshot, warning } = loadSnapshot(str(flags, 'as-of'));
    assertNotSynthetic(snapshot.meta, bool(flags, 'allow-synthetic'));

    const items = loadCandidates(config.candidates);
    const result = runScreen(config, buildInputs(items, snapshot.barsByCode, snapshot.asOf));

    const payload: Record<string, unknown> = {
      screen: { name: config.name, file, digest, config },
      asOf: snapshot.asOf,
      generatedAt: new Date().toISOString(),
      snapshot: { asOf: snapshot.asOf, digest: snapshot.digest },
      stats: {
        total: result.rows.length,
        passed: result.passedRows.length,
        rejected: result.rejectedRows.length,
      },
      picked: result.passedRows.map(rowBrief),
      rejected: result.rejectedRows.map(rowBrief),
    };
    writeJson(outPath('screens', snapshot.asOf, `${config.name}.json`), payload);

    // 可选：直接把结果写成策略的 universe.yaml
    const writeTo = str(flags, 'write-universe');
    if (writeTo) {
      const target = join(strategiesRoot(), writeTo, 'universe.yaml');
      mkdirSync(join(strategiesRoot(), writeTo), { recursive: true });
      // 沿用目标策略 universe.yaml 里已有的 lotSize / benchmark，没有才用默认值
      let base: { lotSize?: number; benchmark?: string } = {};
      if (existsSync(target)) {
        try {
          const prev = YAML.parse(readFileSync(target, 'utf8')) as { lotSize?: number; benchmark?: string };
          base = { lotSize: prev.lotSize, benchmark: prev.benchmark };
        } catch {
          /* 旧文件读不动就忽略，走默认值 */
        }
      }
      const yaml = YAML.stringify({
        name: config.name,
        lotSize: base.lotSize ?? 100,
        benchmark: base.benchmark ?? '000001',
        generatedBy: `${config.name}.yaml@${digest}`,
        generatedAt: snapshot.asOf,
        items: result.passedRows.map((r) => ({
          code: r.code,
          name: r.name,
          ...(r.sector ? { sector: r.sector } : {}),
        })),
      });
      writeFileSync(target, yaml);
      payload.written = { universe: target, digest };
    }

    const top = result.passedRows
      .slice(0, 8)
      .map((r) => `${r.code} ${r.name}(${r.score === null ? '-' : r.score.toFixed(1)})`)
      .join('、');
    return {
      asOf: snapshot.asOf,
      data: payload,
      warnings: [
        warning,
        result.rejectedRows.length
          ? `${result.rejectedRows.length} 只未通过；用 holdwell screen explain --screen ${config.name} --code <代码> 看卡在哪条`
          : undefined,
        writeTo ? `已覆写 strategies/${writeTo}/universe.yaml（generatedBy ${config.name}.yaml@${digest}）` : undefined,
      ].filter(Boolean) as string[],
      summary: `筛选 ${result.rows.length} → 通过 ${result.passedRows.length}：${top || '无'}`,
    };
  }

  if (sub === 'explain') {
    const name = required(flags, 'screen');
    const code = required(flags, 'code').replace(/\D/g, '').padStart(6, '0');
    const { config, digest } = loadScreen(name);
    const { snapshot } = loadSnapshot(str(flags, 'as-of'));
    const items = loadCandidates(config.candidates);
    const target = items.find((i) => i.code === code);
    if (!target) {
      throw new CliError(
        `${code} 不在 ${config.name} 的候选池里（${config.candidates}）。先把它加进 csv 再看规则`,
        3,
      );
    }
    const result = runScreen(config, buildInputs([target], snapshot.barsByCode, snapshot.asOf));
    const row = result.rows[0]!;
    const detail = config.filters.map((f, i) => ({
      index: i + 1,
      rule: `${f.label ?? f.field} ${f.op} ${JSON.stringify(f.value)}`,
      actual: row.features[f.field],
      ok: !row.failures.some((x) => x.index === i),
    }));
    return {
      asOf: snapshot.asOf,
      data: { code, name: target.name, passed: row.passed, rank: row.rank, rules: detail, features: row.features, digest },
      summary: row.passed
        ? `${code} ${target.name} 通过全部 ${config.filters.length} 条规则${row.rank ? `，动量排名第 ${row.rank}` : ''}`
        : `${code} ${target.name} 未通过：${row.failedAt?.text}`,
    };
  }

  if (sub === 'replay') {
    const name = required(flags, 'screen');
    const { config, digest } = loadScreen(name);
    const { snapshot, warning } = loadSnapshot(str(flags, 'as-of'));
    assertNotSynthetic(snapshot.meta, bool(flags, 'allow-synthetic'));

    const items = loadCandidates(config.candidates);
    const allDays = snapshot.tradingDays;
    if (allDays.length < 25) {
      throw new CliError(`快照只有 ${allDays.length} 个交易日，不足以算 20 日指标；先补 data ingest`, 3);
    }

    const from = str(flags, 'from') ?? allDays[Math.min(20, allDays.length - 1)]!;
    const to = str(flags, 'to') ?? snapshot.asOf;
    const days = allDays.filter((d) => d >= from && d <= to);
    if (days.length === 0) throw new CliError(`区间 ${from} ~ ${to} 内没有交易日`, 3);

    // 逐日重算：每天只用 as-of 及之前的数据，天然无前视
    const series = days.map((date) => {
      const result = runScreen(config, buildInputs(items, snapshot.barsByCode, date));
      return { date, items: toPulseItems(result), passed: result.passedRows.length, total: result.rows.length };
    });

    const payload = {
      runId: `pulse-${Date.now().toString(36)}`,
      generatedAt: new Date().toISOString(),
      screen: {
        name: config.name,
        digest,
        rank: config.rank ?? 'mom20',
        limit: config.limit ?? 20,
        filters: config.filters.map((f) => ({ field: f.field, op: f.op, value: f.value, label: f.label })),
      },
      snapshot: { asOf: snapshot.asOf, digest: snapshot.digest },
      from,
      to,
      days: series,
    };
    const file = outPath('pulse', 'pulse.json');
    writeJson(file, payload);

    const last = series[series.length - 1]!;
    return {
      asOf: snapshot.asOf,
      data: { file: '.output/pulse/pulse.json', from, to, days: series.length, latest: { date: last.date, passed: last.passed, total: last.total } },
      warnings: [warning].filter(Boolean) as string[],
      summary: `回放 ${days.length} 个交易日（${from} ~ ${to}）→ 末日通过 ${last.passed}/${last.total}，已写入 .output/pulse/pulse.json`,
    };
  }

  throw new CliError(`未知子命令 screen ${sub ?? ''}（可用 run / explain / replay / list）`, 4);
}
