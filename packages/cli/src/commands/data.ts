import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { addDays, isWeekend, type Bar, type UniverseItem } from '@holdwell/core';
import { ingestFile } from '../adapters/finance-lookup.js';
import { CliError } from '../io/envelope.js';
import { bool, num, required, str } from '../io/args.js';
import {
  listSnapshots,
  loadSnapshot,
  loadUniverse,
  loadStrategyYaml,
  readYaml,
  writeJson,
  writeSnapshot,
  type UniverseConfig,
  type SnapshotMeta,
} from '../io/store.js';
import { outPath } from '../io/paths.js';
import { listStrategyDirs } from '../lib/resolve.js';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 合成行情：仅用于跑通链路，meta.provider 明确写 synthetic-fixture */
export function buildFixtureBars(asOf: string, days: number, seed: number, universe: UniverseConfig): Bar[] {
  const bars: Bar[] = [];
  const codes = [...universe.items.map((i) => i.code), universe.benchmark];
  // 从 asOf 向前数足 days 个交易日，保证最后一根正好落在 asOf
  const dates: string[] = [];
  let cursor = isWeekend(asOf) ? addDays(asOf, -1) : asOf;
  while (dates.length < days) {
    if (!isWeekend(cursor)) dates.push(cursor);
    cursor = addDays(cursor, -1);
  }
  dates.reverse();

  codes.forEach((code, idx) => {
    const rnd = mulberry32(seed + idx * 7919);
    let price = 20 + (idx % 6) * 30 + rnd() * 20;
    const drift = (rnd() - 0.5) * 0.0025;
    const vol = 0.012 + rnd() * 0.01;
    for (const date of dates) {
      const ret = drift + (rnd() - 0.5) * 2 * vol;
      const prev = price;
      price = Math.max(1, price * (1 + ret));
      const intraday = Math.abs(ret) + rnd() * vol;
      const open = prev * (1 + (rnd() - 0.5) * vol * 0.5);
      const high = Math.max(open, price) * (1 + rnd() * intraday);
      const low = Math.min(open, price) * (1 - rnd() * intraday);
      bars.push({
        code,
        name: universe.items.find((i) => i.code === code)?.name ?? (code === universe.benchmark ? '沪深300' : code),
        date,
        open: round4(open),
        high: round4(high),
        low: round4(low),
        close: round4(price),
        volume: Math.round(1e6 * (1 + rnd() * 5)),
        amount: Math.round(1e8 * (1 + rnd() * 6)),
      });
    }
  });
  return bars;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

export async function cmdData(sub: string | null, flags: Record<string, string | boolean>) {
  switch (sub) {
    case 'fixture': {
      const asOf = required(flags, 'as-of');
      const days = num(flags, 'days', 70)!;
      const seed = num(flags, 'seed', 42)!;
      // 标的池已归各策略私有：默认取所有策略池的并集，保证每条策略都能在快照里取到数据
      const strategyKey = str(flags, 'strategy');
      const universe = strategyKey
        ? loadUniverse(strategyKey, loadStrategyYaml(strategyKey).universe)
        : (() => {
            const pools = listStrategyDirs().map((e) => loadUniverse(e.dir, loadStrategyYaml(e.dir).universe));
            const items = new Map<string, UniverseItem>();
            for (const pool of pools) for (const item of pool.items) if (!items.has(item.code)) items.set(item.code, item);
            return {
              name: `并集 ${pools.length} 个策略池`,
              lotSize: pools[0]?.lotSize ?? 100,
              benchmark: pools[0]?.benchmark ?? '000300',
              items: [...items.values()],
            } satisfies UniverseConfig;
          })();
      const bars = buildFixtureBars(asOf, days, seed, universe);
      const meta = writeSnapshot(asOf, {
        fetchedAt: new Date().toISOString(),
        provider: 'synthetic-fixture',
        benchmark: universe.benchmark,
        queries: [{ query: 'synthetic-fixture', provider: 'synthetic-fixture', fetchedAt: new Date().toISOString() }],
      }, bars);
      return {
        asOf,
        data: { snapshot: meta, note: '合成数据，仅用于验证链路；meta.provider=synthetic-fixture' },
        warnings: ['当前快照为合成数据，不可用于任何投资决策'],
        summary: `合成快照 ${asOf}：${meta.rows} 行 / ${meta.codes.length} 个标的`,
      };
    }

    case 'ingest': {
      const asOf = required(flags, 'as-of');
      const code = required(flags, 'code');
      const file = required(flags, 'file');
      const name = str(flags, 'name');
      if (!existsSync(file)) throw new CliError(`文件不存在: ${file}`);
      const parsed = ingestFile(file, code, name);

      // 追加到既有快照，或新建
      const existing = listSnapshots().includes(asOf)
        ? loadSnapshot(asOf).snapshot
        : null;
      const all: Bar[] = [];
      if (existing) {
        for (const [c, list] of existing.barsByCode) {
          if (c === code) continue;
          all.push(...list);
        }
      }
      all.push(...parsed.bars);

      const prevQueries = existing?.meta.queries ?? [];
      const meta = writeSnapshot(asOf, {
        fetchedAt: new Date().toISOString(),
        provider: existing?.meta.provider === 'synthetic-fixture' ? 'mixed' : 'finance-lookup',
        benchmark: existing?.meta.benchmark ?? str(flags, 'benchmark', '000300')!,
        queries: [
          ...prevQueries,
          { query: `ingest ${file}`, provider: 'finance-lookup', fetchedAt: new Date().toISOString(), url: str(flags, 'url') },
        ],
      }, all);

      return {
        asOf,
        data: {
          code,
          parsed: parsed.bars.length,
          duplicatesDropped: parsed.duplicates,
          rowsSkipped: parsed.skippedRows,
          columns: parsed.columns,
          snapshot: meta,
        },
        warnings: parsed.duplicates > 0 ? [`丢弃 ${parsed.duplicates} 行重复交易日（检索结果补齐了周末/节假日）`] : [],
        summary: `${code} 入库 ${parsed.bars.length} 根，丢弃重复 ${parsed.duplicates} 行`,
      };
    }

    case 'ingest-batch': {
      // 一次入库一组：目录里每个文件以 6 位代码开头，如 510300.md / 510300-沪深300ETF.md
      const asOf = required(flags, 'as-of');
      const dir = required(flags, 'dir');
      if (!existsSync(dir)) throw new CliError(`目录不存在: ${dir}`);
      const files = readdirSync(dir).filter((f) => /^\d{6}.*\.(md|txt)$/i.test(f));
      if (files.length === 0) throw new CliError(`目录里没有以 6 位代码命名的 .md/.txt 文件: ${dir}`);

      const existing = listSnapshots().includes(asOf) ? loadSnapshot(asOf).snapshot : null;
      const incoming = new Map<string, Bar[]>();
      let duplicates = 0;
      let skipped = 0;
      for (const f of files) {
        const code = f.slice(0, 6);
        const name = f.replace(/^\d{6}[-_ ]*/, '').replace(/\.(md|txt)$/i, '') || undefined;
        const parsed = ingestFile(join(dir, f), code, name);
        duplicates += parsed.duplicates;
        skipped += parsed.skippedRows;
        incoming.set(code, parsed.bars);
      }

      const all: Bar[] = [];
      if (existing) {
        for (const [c, list] of existing.barsByCode) if (!incoming.has(c)) all.push(...list);
      }
      for (const list of incoming.values()) all.push(...list);

      const meta = writeSnapshot(asOf, {
        fetchedAt: new Date().toISOString(),
        provider: existing?.meta.provider === 'synthetic-fixture' ? 'mixed' : 'finance-lookup',
        benchmark: existing?.meta.benchmark ?? str(flags, 'benchmark', '000300')!,
        queries: [
          ...(existing?.meta.queries ?? []),
          { query: `ingest-batch ${dir}`, provider: 'finance-lookup', fetchedAt: new Date().toISOString() },
        ],
      }, all);

      return {
        asOf,
        data: {
          codes: [...incoming.keys()],
          files: files.length,
          duplicatesDropped: duplicates,
          rowsSkipped: skipped,
          snapshot: meta,
        },
        warnings: duplicates > 0 ? [`丢弃 ${duplicates} 行重复交易日（检索结果补齐了周末/节假日）`] : [],
        summary: `${incoming.size} 个代码入库，快照共 ${meta.rows} 行 / ${meta.codes.length} 个标的`,
      };
    }

    case 'verify': {
      const asOf = required(flags, 'as-of');
      const { snapshot } = loadSnapshot(asOf);
      const issues: string[] = [];
      const gapPct = num(flags, 'gap', 0.12)!;
      const bench = snapshot.barsByCode.get(snapshot.meta.benchmark) ?? [];

      for (const [code, bars] of snapshot.barsByCode) {
        const seen = new Set<string>();
        for (const b of bars) {
          if (seen.has(b.date)) issues.push(`${code} 重复交易日 ${b.date}`);
          seen.add(b.date);
          if (b.high < b.low) issues.push(`${code} ${b.date} 最高价低于最低价`);
          if (!(b.close > 0 && b.open > 0)) issues.push(`${code} ${b.date} 存在非正价格`);
          if (b.low > b.close || b.close > b.high) issues.push(`${code} ${b.date} 收盘价越界`);
        }
        // 复权缺口：单日跳空超过阈值，通常意味着分红/拆分后没做复权，或停牌复牌
        for (let i = 1; i < bars.length; i++) {
          const prev = bars[i - 1]!;
          const cur = bars[i]!;
          const r = cur.close / prev.close - 1;
          if (Math.abs(r) > gapPct) {
            issues.push(`${code} ${cur.date} 单日跳空 ${(r * 100).toFixed(1)}%（超过 ${(gapPct * 100).toFixed(0)}%，疑似未复权/拆分/复牌）`);
          }
        }

        // 覆盖度：相对基准的交易日都应有数据
        const missing = bench.map((b) => b.date).filter((d) => !seen.has(d));
        if (missing.length > 0 && code !== snapshot.meta.benchmark) {
          const coverage = (bench.length - missing.length) / bench.length;
          issues.push(`${code} 缺失 ${missing.length} 个交易日（覆盖 ${(coverage * 100).toFixed(1)}%）`);
        }
      }

      // 基准口径：指数与 ETF 同日常常差 1pp 以上（成分/时点不同），超过 2pp 视为口径可疑
      if (bench.length >= 2) {
        const benchRet = bench[bench.length - 1]!.close / bench[bench.length - 2]!.close - 1;
        const rets: number[] = [];
        for (const [code, bars] of snapshot.barsByCode) {
          if (code === snapshot.meta.benchmark || bars.length < 2) continue;
          rets.push(bars[bars.length - 1]!.close / bars[bars.length - 2]!.close - 1);
        }
        if (rets.length >= 3) {
          rets.sort((a, b) => a - b);
          const median = rets[Math.floor(rets.length / 2)]!;
          const diff = Math.abs(benchRet - median);
          if (diff > 0.02) {
            issues.push(
              `基准 ${snapshot.meta.benchmark} 当日 ${(benchRet * 100).toFixed(2)}% 与池内中位数 ${(median * 100).toFixed(2)}% 相差 ${(diff * 100).toFixed(1)}pp，口径可能不一致（指数 vs ETF）`,
            );
          }
        }
      }

      const ok = issues.length === 0;
      if (!ok && bool(flags, 'force') === false) {
        // 只报告，不落盘
      }
      writeJson(outPath('snapshots', asOf, 'verify.json'), { asOf, checkedAt: new Date().toISOString(), issues });
      if (!ok) throw new CliError(`快照 ${asOf} 校验未通过：${issues.slice(0, 3).join('；')}（共 ${issues.length} 条）`);
      return {
        asOf,
        data: { codes: snapshot.barsByCode.size, tradingDays: snapshot.tradingDays.length, issues },
        summary: `快照 ${asOf} 校验通过`,
      };
    }

    case 'list': {
      const rows = listSnapshots().map((asOf) => {
        const meta = JSON.parse(readFileSync(join(outPath('snapshots', asOf), 'meta.json'), 'utf8')) as SnapshotMeta;
        return { asOf, provider: meta.provider, rows: meta.rows, codes: meta.codes.length, digest: meta.digest.slice(0, 19) };
      });
      return {
        data: rows,
        summary: rows.length
          ? `${rows.length} 个快照`
          : '还没有快照：holdwell data ingest 灌真实行情（没有行情表就让金融数据检索能力取、落 data/raw/<code>.md）',
      };
    }

    default:
      throw new CliError(`未知子命令 data ${sub ?? ''}`, 4);
  }
}
