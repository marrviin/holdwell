import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { momentum, volatility, sha256, markToMarket } from '@holdwell/core';
import { bool, num, required, str } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import { assertNotSynthetic, loadLedgerState, loadSnapshot, writeJson, seriesUntil } from '../io/store.js';
import { outPath } from '../io/paths.js';
import { paramsOf, resolveStrategy } from '../lib/resolve.js';

/** 选标的结果单独留档，便于复盘时对照「当时为什么选它」 */
export async function cmdUniverse(sub: string | null, flags: Record<string, string | boolean>) {
  // scan：拿一份候选名单（csv/txt：代码,name），用快照数据算出流动性/波动/动量，给出建议池
  if (sub === 'scan') {
    const file = required(flags, 'file');
    const { snapshot, warning } = loadSnapshot(str(flags, 'as-of'));
    assertNotSynthetic(snapshot.meta, bool(flags, 'allow-synthetic'));
    const top = num(flags, 'top', 10)!;
    const minAmount = num(flags, 'min-amount', 5e7)!;
    const lookback = num(flags, 'lookback', 20)!;

    const lines = readFileSync(file, 'utf8').split('\n');
    const rows = lines
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => {
        const m = l.match(/^(\d{6})[\s,，\t]+(.+)$/);
        return m ? { code: m[1]!, name: m[2]!.replace(/,.*$/, '').trim() } : null;
      })
      .filter((r): r is { code: string; name: string } => r !== null);

    const noData: string[] = [];
    const candidates = rows
      .map((r) => {
        const bars = snapshot.barsByCode.get(r.code) ?? [];
        const closes = bars.map((b) => b.close);
        if (closes.length < lookback + 1) {
          noData.push(r.code);
          return null;
        }
        const wins = bars.slice(-lookback);
        const avgAmount = wins.every((b) => typeof b.amount === 'number')
          ? wins.reduce((s2, b) => s2 + (b.amount as number), 0) / wins.length
          : null;
        return {
          code: r.code,
          name: r.name,
          avgAmount,
          vol: volatility(closes, lookback),
          mom: momentum(closes, lookback),
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .filter((r) => (r.avgAmount ?? 0) >= minAmount)
      .sort((a, b) => (b.avgAmount ?? 0) - (a.avgAmount ?? 0));

    const picked = candidates.slice(0, top);
    const payload = { asOf: snapshot.asOf, generatedAt: new Date().toISOString(), source: basename(file), scanned: rows.length, noData, candidates: picked };
    writeJson(outPath('universe', snapshot.asOf, `scan-${basename(file).replace(/[^\w.-]/g, '_')}.json`), payload);

    return {
      asOf: snapshot.asOf,
      data: payload,
      warnings: [warning, noData.length ? `${noData.length} 个代码在快照里没有足够数据，已跳过` : undefined].filter(Boolean) as string[],
      summary: `扫描 ${rows.length} → 有数据并过流动性 ${candidates.length} → 建议 ${picked.length}：${picked.map((p) => p.code).join(', ') || '无'}`,
    };
  }

  if (sub !== 'build') throw new CliError(`未知子命令 universe ${sub ?? ''}`, 4);

  const key = required(flags, 'strategy');
  const variant = str(flags, 'params', 'frozen') === 'experiment' ? 'experiment' : 'frozen';
  const resolved = await resolveStrategy(key, variant);
  const params = paramsOf(resolved, variant);
  const { snapshot, warning } = loadSnapshot(str(flags, 'as-of'));
  assertNotSynthetic(snapshot.meta, bool(flags, 'allow-synthetic'));

  const ledger = loadLedgerState(resolved.risk.capital);
  const equity = markToMarket(ledger, snapshot.barsByCode, snapshot.asOf);

  const ctx = {
    asOf: snapshot.asOf,
    week: '',
    validFrom: '',
    validUntil: '',
    series: seriesUntil(snapshot.barsByCode, snapshot.asOf),
    universe: resolved.universe.items,
    risk: resolved.risk,
    params,
    cash: ledger.cash,
    positions: ledger.positions,
    equity,
    log: (m: string) => process.stderr.write(`  · ${m}\n`),
  };

  const selection = resolved.strategy.select(ctx);
  // 池子也要留档：只记 size 的话，改池之后无法证明“当时是在哪些标的里选的”
  const pool = resolved.universe.items.map((i) => ({ code: i.code, name: i.name, sector: i.sector ?? null }));
  const poolDigest = sha256(pool);
  const payload = {
    asOf: snapshot.asOf,
    generatedAt: new Date().toISOString(),
    strategy: { id: resolved.yaml.id, version: resolved.yaml.version, paramsHash: sha256(params) },
    snapshot: { asOf: snapshot.asOf, digest: snapshot.digest },
    universeSize: resolved.universe.items.length,
    poolDigest,
    pool,
    picked: selection,
    params,
  };
  writeJson(outPath('universe', snapshot.asOf, `${resolved.dir}.json`), payload);

  return {
    asOf: snapshot.asOf,
    data: { picked: selection, universeSize: resolved.universe.items.length, file: `.output/universe/${snapshot.asOf}/${resolved.dir}.json` },
    warnings: warning ? [warning] : [],
    summary: `入选 ${selection.length}/${resolved.universe.items.length}：${selection.map((s) => `${s.symbol}(${(s.score * 100).toFixed(1)}%)`).join(', ') || '无'}`,
  };
}
