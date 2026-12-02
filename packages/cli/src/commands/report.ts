import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { mondayOfWeek } from '@holdwell/core';
import { str } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import { layout, outPath, outputLabel, rootPath } from '../io/paths.js';
import { listOrders, writeJson } from '../io/store.js';
import { listStrategyDirs, resolveStrategy } from '../lib/resolve.js';

interface FillRec {
  symbol: string;
  name: string;
  side: 'BUY' | 'SELL';
  qty: number;
  price: number;
  amount: number;
  fee: number;
  date: string;
  orderId: string;
}

interface OrderRec {
  orderId: string;
  week: string;
  asOf: string;
  validUntil: string;
  note?: string;
  instructions: {
    symbol: string;
    name: string;
    side: 'BUY' | 'SELL';
    amount?: number;
    qty?: number;
    lot?: number;
    trigger?: { op: string; value: number };
  }[];
}

/** 事件中条件单的结构化列：方向 / 目标 / 触发条件 / 数量 */
interface EventLeg {
  side: 'BUY' | 'SELL';
  symbol: string;
  name: string;
  triggerOp?: string;
  triggerValue?: number;
  price?: number;
  amount?: number;
  qty?: number;
}

const yuan = (v: number) => `¥${v.toFixed(2)}`;

function sideText(side: 'BUY' | 'SELL') {
  return side === 'BUY' ? '买入' : '卖出';
}

/** 订单状态：instructions 全部有对应 fill → filled；部分 → partial；无 → expired（取消）；空单 → empty */
function orderStatus(order: OrderRec, fills: FillRec[]): 'filled' | 'partial' | 'expired' | 'empty' {
  if (!order.instructions.length) return 'empty';
  const filledSymbols = new Set(fills.filter((f) => f.orderId === order.orderId).map((f) => f.symbol));
  const filled = order.instructions.filter((i) => filledSymbols.has(i.symbol)).length;
  if (filled === 0) return 'expired';
  return filled === order.instructions.length ? 'filled' : 'partial';
}

function fillText(f: FillRec) {
  return `${f.date.slice(5)} ${sideText(f.side)} ${f.name} ${f.qty}份 @${f.price.toFixed(2)}`;
}

function instructionText(i: OrderRec['instructions'][number]) {
  const size = i.qty != null ? `${i.qty}份` : i.amount != null ? yuan(i.amount) : '';
  return `${sideText(i.side)} ${i.name}${size ? ' ' + size : ''}`;
}

/** 条件单数量（份）：优先指令自带 qty，其次同单同标的的成交数量，否则按金额/触发价换算成整手 */
function legQty(o: OrderRec, i: OrderRec['instructions'][number], fills: FillRec[]): number | undefined {
  if (i.qty != null) return i.qty;
  const f = fills.find((x) => x.orderId === o.orderId && x.symbol === i.symbol);
  if (f) return f.qty;
  if (i.amount != null && i.trigger?.value && i.lot) {
    return Math.floor(i.amount / i.trigger.value / i.lot) * i.lot;
  }
  return undefined;
}

export async function cmdReport(flags: Record<string, string | boolean>) {
  // 主产物落到工作区产物目录；只有在本仓库开发（web 源码在旁边）时才额外同步一份给 vite dev
  const target = outPath('export');
  mkdirSync(target, { recursive: true });
  const webData = layout().scope === 'legacy' || existsSync(rootPath('packages/web/src'))
    ? rootPath('packages/web/public/data')
    : null;
  const targets = webData && existsSync(webData) ? [target, webData] : [target];

  const replays = existsSync(outPath('replay')) ? readdirSync(outPath('replay')).sort() : [];
  const latest = str(flags, 'run') ?? replays.at(-1);
  const runs: unknown[] = [];

  for (const run of replays) {
    const file = join(outPath('replay', run), 'summary.json');
    if (!existsSync(file)) continue;
    const summary = JSON.parse(readFileSync(file, 'utf8')) as { summaries: { dir: string }[] };
    const curves = summary.summaries
      .map((s) => join(outPath('replay', run), `${s.dir}-curve.json`))
      .filter((f) => existsSync(f))
      .map((f) => JSON.parse(readFileSync(f, 'utf8')));
    copyFileSync(file, join(target, `${run}-summary.json`));
    writeJson(join(target, `${run}-curves.json`), curves);
    runs.push({ run, summary });
  }

  const weeksDir = outPath('ledger', 'weeks');
  const ledgerWeeks = existsSync(weeksDir)
    ? readdirSync(weeksDir).filter((f) => f.endsWith('.json')).sort()
    : [];
  writeJson(join(target, 'ledger.json'), {
    weeks: ledgerWeeks.map((f) => JSON.parse(readFileSync(join(weeksDir, f), 'utf8'))),
  });

  const orderWeeks = existsSync(outPath('orders')) ? readdirSync(outPath('orders')).sort() : [];
  writeJson(join(target, 'orders.json'), {
    weeks: orderWeeks.map((week) => ({
      week,
      files: listOrders(week),
    })),
  });

  // 卡片数据：最新 run 的每策略卡片，持仓与事件由 fills + orders 推导，mark 价取快照最后一笔收盘
  if (latest) {
    const runDir = outPath('replay', latest);
    const summaryFile = join(runDir, 'summary.json');
    if (existsSync(summaryFile)) {
      const summary = JSON.parse(readFileSync(summaryFile, 'utf8')) as {
        fromWeek: string;
        weeks: number;
        snapshot: { asOf: string };
        summaries: {
          strategy: string;
          dir: string;
          startEquity: number;
          endEquity: number;
          totalReturn: number;
          maxDrawdown: number;
        }[];
      };

      // 快照全量日线：逐日回放的净值与持仓 mark 都从这里取
      const barsByCode = new Map<string, { date: string; close: number }[]>();
      const namesByCode = new Map<string, string>();
      const daySet = new Set<string>();
      const barsFile = outPath('snapshots', summary.snapshot.asOf, 'bars.jsonl');
      if (existsSync(barsFile)) {
        for (const line of readFileSync(barsFile, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          const bar = JSON.parse(line) as { code: string; name: string; date: string; close: number };
          if (!barsByCode.has(bar.code)) barsByCode.set(bar.code, []);
          barsByCode.get(bar.code)!.push({ date: bar.date, close: bar.close });
          namesByCode.set(bar.code, bar.name);
          daySet.add(bar.date);
        }
        for (const bars of barsByCode.values()) bars.sort((a, b) => (a.date < b.date ? -1 : 1));
      }
      // 卡片时间轴从回放窗口起点开始：快照日线通常早于窗口一两周，
      // 那几周还没有任何成交，画进曲线会变成「前半段没有持仓」的死区间
      const fromArg = str(flags, 'from-date');
      const toArg = str(flags, 'to-date');
      const windowStart = fromArg ?? (summary.fromWeek ? mondayOfWeek(summary.fromWeek) : '');
      const windowEnd = toArg ?? summary.snapshot.asOf;
      const days = [...daySet]
        .sort()
        .filter((d) => (!windowStart || d >= windowStart) && (!windowEnd || d <= windowEnd));

      const entries = listStrategyDirs();
      const latestOrderWeek = orderWeeks.at(-1) ?? '';
      const cards = [];
      for (const [si, s] of summary.summaries.entries()) {
        const fillsFile = join(runDir, `${s.dir}-fills.json`);
        const ordersFile = join(runDir, `${s.dir}-orders.json`);
        const errorsFile = join(runDir, `${s.dir}-errors.json`);
        const fills: FillRec[] = existsSync(fillsFile) ? JSON.parse(readFileSync(fillsFile, 'utf8')) : [];
        fills.sort((a, b) => (a.date < b.date ? -1 : 1));
        const orders: OrderRec[] = existsSync(ordersFile) ? JSON.parse(readFileSync(ordersFile, 'utf8')) : [];
        const warnings: string[] = existsSync(errorsFile) ? JSON.parse(readFileSync(errorsFile, 'utf8')) : [];

        let name = s.dir;
        let description = '';
        const entry = entries.find((e) => e.dir === s.dir || e.id === s.strategy);
        if (entry) {
          name = entry.name;
          try {
            const resolved = await resolveStrategy(entry.dir);
            name = resolved.strategy.meta.name || name;
            description = resolved.strategy.meta.description;
          } catch {
            // 加载失败只影响简介，不阻断导出
          }
        }

        // 逐日回放：按交易日推进，实时 cash + 持仓按当日收盘重估
        const book = new Map<string, { qty: number; cost: number }>();
        let cash = s.startEquity;
        let fi = 0;
        const barIdx = new Map<string, number>();
        const daily: {
          date: string;
          equity: number;
          positions: { symbol: string; name: string; qty: number; avgCost: number; markPrice: number; pnlPct: number }[];
        }[] = [];
        for (const day of days) {
          while (fi < fills.length && fills[fi].date <= day) {
            const f = fills[fi++];
            const cur = book.get(f.symbol) ?? { qty: 0, cost: 0 };
            if (f.side === 'BUY') {
              cur.cost += f.amount + f.fee;
              cur.qty += f.qty;
              cash -= f.amount + f.fee;
            } else {
              if (cur.qty > 0) cur.cost *= Math.max(0, (cur.qty - f.qty) / cur.qty);
              cur.qty -= f.qty;
              cash += f.amount - f.fee;
            }
            book.set(f.symbol, cur);
          }
          let equity = cash;
          const positions: typeof daily[number]['positions'] = [];
          for (const [code, pos] of book) {
            if (pos.qty <= 0) continue;
            const bars = barsByCode.get(code) ?? [];
            let idx = barIdx.get(code) ?? -1;
            while (idx + 1 < bars.length && bars[idx + 1].date <= day) idx++;
            barIdx.set(code, idx);
            const mark = idx >= 0 ? bars[idx].close : pos.cost / pos.qty;
            const avgCost = pos.cost / pos.qty;
            equity += pos.qty * mark;
            positions.push({
              symbol: code,
              name: namesByCode.get(code) ?? code,
              qty: pos.qty,
              avgCost,
              markPrice: mark,
              pnlPct: avgCost > 0 ? (mark - avgCost) / avgCost : 0,
            });
          }
          daily.push({ date: day, equity, positions });
        }

        const eventLegsFromOrder = (o: OrderRec): EventLeg[] =>
          o.instructions.map((i) => ({
            side: i.side,
            symbol: i.symbol,
            name: i.name,
            triggerOp: i.trigger?.op,
            triggerValue: i.trigger?.value,
            amount: i.amount,
            qty: legQty(o, i, fills),
          }));

        const events: {
          date: string;
          action: '创建' | '成交' | '取消';
          detail: string;
          orderId: string;
          legs?: EventLeg[];
        }[] = [];
        for (const o of orders) {
          const status = orderStatus(o, fills);
          if (status === 'empty') {
            events.push({ date: o.asOf, action: '创建', detail: o.note ?? '空仓保持', orderId: o.orderId });
            continue;
          }
          const text = o.instructions.map(instructionText).join('、');
          events.push({ date: o.asOf, action: '创建', detail: text, orderId: o.orderId, legs: eventLegsFromOrder(o) });
          if (status === 'expired') {
            const err = warnings.find((w) => w.startsWith(o.week));
            const why = err ? `（${err.split(': ').slice(1).join(': ')}）` : '（有效期至 ' + o.validUntil + '）';
            events.push({ date: o.validUntil, action: '取消', detail: `${text} 未触发${why}`, orderId: o.orderId, legs: eventLegsFromOrder(o) });
          }
        }
        for (const f of fills) {
          events.push({
            date: f.date,
            action: '成交',
            detail: fillText(f).slice(6),
            orderId: f.orderId,
            legs: [{ side: f.side, symbol: f.symbol, name: f.name, qty: f.qty, price: f.price }],
          });
        }
        events.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

        cards.push({
          strategy: s.strategy,
          dir: s.dir,
          name,
          description,
          status: existsSync(join(outPath('orders'), latestOrderWeek, `${s.dir}.json`)) ? 'active' : 'stopped',
          startEquity: s.startEquity,
          equity: s.endEquity,
          pnl: s.endEquity - s.startEquity,
          pnlPct: s.totalReturn,
          maxDrawdown: s.maxDrawdown,
          warnings,
          daily,
          fills,
          events,
        });
      }

      // 指数卡与策略卡同源：从快照里读上证指数（000001），没有就退回基准
      const indexCode = barsByCode.has('000001')
        ? '000001'
        : barsByCode.has('000300')
          ? '000300'
          : '';
      const indexBars = (barsByCode.get(indexCode) ?? []).filter(
        (b) => (!days[0] || b.date >= days[0]) && (!days.at(-1) || b.date <= days.at(-1)!),
      );
      const index =
        indexBars.length > 0
          ? { code: indexCode, name: namesByCode.get(indexCode) ?? '指数', days: indexBars }
          : null;

      const payload = {
        runId: latest,
        fromWeek: summary.fromWeek,
        weeks: summary.weeks,
        index,
        cards,
      };
      for (const t of targets) writeJson(join(t, 'cards.json'), payload);
      // 同时落一份到 <output>/dashboard：`holdwell dashboard` 优先读这里，
      // 这样 cli 包脱离 packages/web 目录也能拿到数据
      writeJson(outPath('dashboard', 'cards.json'), payload);
    }
  }

  if (!latest && runs.length === 0) {
    throw new CliError('没有可导出的回放结果，先执行 holdwell replay');
  }

  const index = {
    generatedAt: new Date().toISOString(),
    latest: latest ?? null,
    runs: runs.map((r) => (r as { run: string }).run),
  };
  for (const t of targets) writeJson(join(t, 'index.json'), index);

  return {
    data: { targets, runs: runs.length, latest: latest ?? null, orderWeeks: orderWeeks.length },
    summary: `导出到 ${outputLabel('export')}（${runs.length} 个回放）`,
  };
}
