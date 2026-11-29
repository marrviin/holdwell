#!/usr/bin/env tsx
import { bool, parseArgs } from './io/args.js';
import { CliError, exitCodeFor, print, runCommand } from './io/envelope.js';
import { cmdData } from './commands/data.js';
import { cmdUniverse } from './commands/universe.js';
import { cmdOrder } from './commands/order.js';
import { cmdSettle } from './commands/settle.js';
import { cmdReplay } from './commands/replay.js';
import { cmdReport } from './commands/report.js';
import { cmdStrategy } from './commands/strategy.js';
import { cmdDoctor } from './commands/doctor.js';

const HELP = `fin — 策略单操盘工具

用法：fin <group> <sub> [--flag value] [--json]

  data ingest|fixture|verify|list            数据固化与校验
  universe build                             选标的留档
  order build|validate|list                  生成/校验/列策略单
  settle --week 2026-W48                     结算成交与净值
  replay --from 2026-W37 --weeks 12          回看任意 12 周（共享同一引擎）
  report export                              导出前端数据
  strategy list|validate|describe|scaffold   策略 skill 管理
  doctor                                     环境自检

约定：--json 时 stdout 只有信封 JSON；退出码 0 成功 / 2 产物不合规 / 3 数据不足
`;

async function main() {
  const argv = process.argv.slice(2);
  const { cmd, sub, flags } = parseArgs(argv);
  const json = bool(flags, 'json');

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    process.stdout.write(HELP);
    return;
  }

  const table: Record<string, (sub: string | null, flags: Record<string, string | boolean>) => Promise<unknown>> = {
    data: cmdData as never,
    universe: cmdUniverse as never,
    order: cmdOrder as never,
    settle: ((_sub: string | null, flags: Record<string, string | boolean>) => cmdSettle(flags)) as never,
    replay: ((_sub: string | null, flags: Record<string, string | boolean>) => cmdReplay(flags)) as never,
    report: ((_sub: string | null, flags: Record<string, string | boolean>) => cmdReport(flags)) as never,
    strategy: cmdStrategy as never,
  };

  let env;
  if (cmd === 'doctor') {
    env = await runCommand('doctor', () => cmdDoctor());
  } else if (cmd in table) {
    env = await runCommand(`${cmd} ${sub ?? ''}`.trim(), () => table[cmd]!(sub, flags) as never);
  } else {
    const e = new CliError(`未知命令 "${cmd}"，运行 fin help`, 4);
    env = await runCommand(cmd, () => {
      throw e;
    });
  }

  print(env, json);
  process.exitCode = exitCodeFor(env);
}

main().catch((err) => {
  process.stderr.write(`fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exitCode = 1;
});
