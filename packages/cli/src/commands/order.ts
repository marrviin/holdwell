import { existsSync, readFileSync } from 'node:fs';
import { isoWeek, sha256, validateOrderConstraints, validateOrderStructure, type Order } from '@holdwell/core';
import { bool, required, str } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import {
  assertNotSynthetic,
  loadLedgerState,
  loadRisk,
  loadSnapshot,
  listOrders,
  readYaml,
  writeJson,
} from '../io/store.js';
import { outputLabel, outPath } from '../io/paths.js';
import { paramsOf, resolveStrategy } from '../lib/resolve.js';
import { composeOrder } from '../lib/compose.js';

export async function cmdOrder(sub: string | null, flags: Record<string, string | boolean>) {
  switch (sub) {
    case 'build':
      return buildOrder(flags);
    case 'validate':
      return validateOrderFile(flags);
    case 'list':
      return listWeekOrders(flags);
    default:
      throw new CliError(`未知子命令 order ${sub ?? ''}`, 4);
  }
}

async function buildOrder(flags: Record<string, string | boolean>) {
  const key = required(flags, 'strategy');
  const variant = str(flags, 'params', 'frozen') === 'experiment' ? 'experiment' : 'frozen';
  const resolved = await resolveStrategy(key, variant);
  const params = paramsOf(resolved, variant);

  const { snapshot, warning } = loadSnapshot(str(flags, 'as-of'));
  assertNotSynthetic(snapshot.meta, bool(flags, 'allow-synthetic'));
  const week = str(flags, 'week') ?? isoWeek(snapshot.asOf);
  if (!/^\d{4}-W\d{2}$/.test(week)) throw new CliError(`--week 格式应为 2026-W48，收到 ${week}`);

  // 池内代码在快照里没有数据时，结果必然是"0 条指令"，这里必须说清楚为什么
  const poolCodes = (resolved.universe?.items ?? []).map((i) => i.code);
  const missingCodes = poolCodes.filter((c) => !snapshot.barsByCode.has(c));
  const poolWarning =
    missingCodes.length === 0
      ? null
      : `池内 ${missingCodes.length}/${poolCodes.length} 个代码在快照 ${snapshot.asOf} 里没有数据（${missingCodes.join(', ')}）${missingCodes.length === poolCodes.length ? '，本轮必然 0 条指令：先 holdwell data ingest 灌这些代码，或把池子换成快照里已有的' : '，这些标的本轮不会被选中'}`;

  const ledger = loadLedgerState(resolved.risk.capital);
  const cycle = readYaml<{ validUntilTradingDays: number }>('config/cycle.yaml');
  const calendar = readYaml<{ holidays?: string[] }>('config/calendar.yaml');

  const result = composeOrder({
    resolved,
    params,
    asOf: snapshot.asOf,
    week,
    snapshot: { asOf: snapshot.asOf, digest: snapshot.digest },
    barsByCode: snapshot.barsByCode,
    tradingDays: snapshot.tradingDays,
    ledger,
    validUntilTradingDays: cycle.validUntilTradingDays ?? 4,
    holidays: calendar.holidays ?? [],
    log: (m) => process.stderr.write(`  · ${m}\n`),
  });

  if (result.errors.length > 0) {
    writeJson(outPath('orders', week, `${resolved.dir}.rejected.json`), {
      rejectedAt: new Date().toISOString(),
      errors: result.errors,
      order: result.order,
    });
    throw new CliError(`策略单不合规（已写入 .rejected.json 供排查）: ${result.errors.slice(0, 3).join('; ')}`);
  }

  const file = `${resolved.dir}.json`;
  const dry = bool(flags, 'dry');
  if (!dry) {
    writeJson(outPath('orders', week, file), result.order);
    const manifestPath = outPath('orders', week, 'manifest.json');
    const manifest = existsSync(manifestPath)
      ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as {
          week: string;
          generatedAt: string;
          orders: unknown[];
          digest: string;
        })
      : { week, generatedAt: new Date().toISOString(), orders: [] as unknown[], digest: '' };
    manifest.orders = [
      ...manifest.orders.filter((o) => (o as { file?: string }).file !== file),
      {
        file,
        strategy: resolved.yaml.id,
        strategyVersion: resolved.yaml.version,
        orderId: result.order.orderId,
        hash: result.order.hash,
        asOf: result.order.asOf,
        snapshotDigest: result.order.snapshot.digest,
        instructions: result.order.instructions.length,
        note: result.order.note,
      },
    ];
    manifest.digest = sha256(manifest.orders);
    manifest.generatedAt = new Date().toISOString();
    writeJson(manifestPath, manifest);
  }

  const n = result.order.instructions.length;
  return {
    asOf: result.order.asOf,
    strategy: resolved.yaml.id,
    data: {
      dry,
      file: dry ? null : outputLabel('orders', week, file),
      orderId: result.order.orderId,
      week,
      instructions: n,
      deployedPct: result.order.capital.deployedPct,
      checks: result.checks,
      selection: result.selection,
      hash: result.order.hash,
    },
    warnings: [
      ...(warning ? [warning] : []),
      ...(poolWarning ? [poolWarning] : []),
      ...result.warnings,
      ...(snapshot.meta.provider === 'synthetic-fixture' ? ['快照为合成数据，仅验证链路'] : []),
    ],
    summary: `${n} 条指令 · 投入 ${(result.order.capital.deployedPct * 100).toFixed(1)}% · ${result.order.hash.slice(0, 15)}`,
  };
}

async function validateOrderFile(flags: Record<string, string | boolean>) {
  const file = required(flags, 'file');
  if (!existsSync(file)) throw new CliError(`文件不存在: ${file}`);
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Order & { hash: string };

  const errors: string[] = [];
  const structural = validateOrderStructure(raw);
  errors.push(...structural.errors);
  if (structural.ok) {
    const key = str(flags, 'strategy');
    const risk = key ? (await resolveStrategy(key)).risk : loadRisk();
    errors.push(...validateOrderConstraints(raw, risk));
  }
  // 哈希自校验：内容被改过就必须报错
  const { hash, ...body } = raw;
  const recomputed = sha256(body);
  if (recomputed !== hash) {
    errors.push(`哈希不匹配：文件记录的 ${hash.slice(0, 19)} ≠ 重算 ${recomputed.slice(0, 19)}（产物被改动过）`);
  }

  if (errors.length) throw new CliError(`策略单校验未通过：${errors.join('；')}`);

  return {
    asOf: raw.asOf,
    data: {
      orderId: raw.orderId,
      week: raw.week,
      instructions: raw.instructions.length,
      checks: raw.checks,
      hashVerified: true,
    },
    summary: `${raw.orderId} 校验通过（${raw.instructions.length} 条指令，哈希一致）`,
  };
}

function listWeekOrders(flags: Record<string, string | boolean>) {
  const week = required(flags, 'week');
  const files = listOrders(week);
  const orders = files.map((file) => {
    const raw = JSON.parse(readFileSync(outPath('orders', week, file), 'utf8')) as Order;
    return {
      file,
      orderId: raw.orderId,
      strategy: raw.strategy.id,
      instructions: raw.instructions.length,
      deployedPct: raw.capital.deployedPct,
      hash: raw.hash.slice(0, 15),
      note: raw.note,
    };
  });
  return { data: { week, orders }, summary: `${orders.length} 张策略单` };
}
