import { sha256, markToMarket } from '@fin/core';
import { required, str } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import { loadLedgerState, loadSnapshot, writeJson, seriesUntil } from '../io/store.js';
import { outPath } from '../io/paths.js';
import { paramsOf, resolveStrategy } from '../lib/resolve.js';

/** 选标的结果单独留档，便于复盘时对照「当时为什么选它」 */
export async function cmdUniverse(sub: string | null, flags: Record<string, string | boolean>) {
  if (sub !== 'build') throw new CliError(`未知子命令 universe ${sub ?? ''}`, 4);

  const key = required(flags, 'strategy');
  const variant = str(flags, 'params', 'frozen') === 'experiment' ? 'experiment' : 'frozen';
  const resolved = await resolveStrategy(key, variant);
  const params = paramsOf(resolved, variant);
  const { snapshot, warning } = loadSnapshot(str(flags, 'as-of'));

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
