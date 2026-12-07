#!/usr/bin/env tsx
import { bool, parseArgs } from './io/args.js';
import { CliError, exitCodeFor, print, runCommand, type Envelope } from './io/envelope.js';
import { cmdData } from './commands/data.js';
import { cmdUniverse } from './commands/universe.js';
import { cmdOrder } from './commands/order.js';
import { cmdSettle } from './commands/settle.js';
import { cmdReplay } from './commands/replay.js';
import { cmdReport } from './commands/report.js';
import { cmdStrategy } from './commands/strategy.js';
import { cmdDoctor } from './commands/doctor.js';
import { cmdDashboard } from './commands/dashboard.js';
import { cmdInit } from './commands/init.js';
import { cmdDemo } from './commands/demo.js';
import { cmdScreen } from './commands/screen.js';
import { cmdPulse } from './commands/pulse.js';

const HELP = `holdwell — 策略单操盘工具

用法：holdwell <group> <sub> [--flag value] [--json]

${[
  ['init [dir] [--global]', '创建/补齐工作区（.holdwell），生成 config 与空策略目录'],
  ['data ingest|ingest-batch|fixture|verify|list', '数据固化与校验'],
  ['universe build|scan', '选标的留档 / 候选池打分'],
  ['order build|validate|list', '生成/校验/列策略单'],
  ['settle --week 2026-W48', '结算成交与净值'],
  ['replay --from 2026-W37 --weeks 12', '回看任意 12 周（共享同一引擎）'],
  ['report export', '导出前端数据'],
  ['strategy list|validate|describe|scaffold', '策略 skill 管理'],
  ['screen run|explain|replay|list', '选股筛选：按规则算今天的池子 / 解释为何没进 / 逐日回放'],
  ['dashboard --port 8090', '启动策略观测台（运行时注入 cards.json）'],
  ['pulse --port 8091', '启动选股盘面看板（独立于 dashboard，读 .output/pulse/pulse.json）'],
  ['demo [--days 200] [--weeks 9]', '一键跑通演示（合成数据）：init→演示策略→出单→回放→导出画布数据'],
  ['doctor', '环境自检'],
].map(([cmd, desc]) => `  ${cmd!.padEnd(46)}${desc}`).join('\n')}

约定：--json 时 stdout 只有信封 JSON；退出码 0 成功 / 1 运行时 / 2 产物不合规 / 3 数据不足 / 4 用法错
`;

declare const __CLI_VERSION__: string;

async function main() {
  const argv = process.argv.slice(2);
  const { cmd, sub, flags } = parseArgs(argv);
  const json = bool(flags, 'json');

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    process.stdout.write(HELP);
    return;
  }

  // --version / -v / version：构建时由 esbuild 注入 __CLI_VERSION__（tsx 直跑时没有，回退 dev）
  if (cmd === 'version' || cmd === '--version' || cmd === '-v') {
    process.stdout.write(`${typeof __CLI_VERSION__ !== 'undefined' ? __CLI_VERSION__ : 'dev'}\n`);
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
    dashboard: ((_sub: string | null, flags: Record<string, string | boolean>) => cmdDashboard(flags)) as never,
    screen: cmdScreen as never,
    pulse: ((_sub: string | null, flags: Record<string, string | boolean>) => cmdPulse(flags)) as never,
    init: cmdInit as never,
  };

  let env: Envelope;
  if (cmd === 'demo') {
    env = await runCommand('demo', () => cmdDemo(flags));
  } else if (cmd === 'doctor') {
    env = await runCommand('doctor', () => cmdDoctor());
  } else if (cmd in table) {
    env = await runCommand(`${cmd} ${sub ?? ''}`.trim(), () => table[cmd]!(sub, flags) as never);
  } else {
    const e = new CliError(`未知命令 "${cmd}"，运行 holdwell help`, 4);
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
