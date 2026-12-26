import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliError } from '../io/envelope.js';
import { WORKSPACE_MARKER, resolveLayout } from '../io/layout.js';

/** 默认口径：与仓库 config/ 保持一致，新工作区开箱可跑 */
const RISK_YAML = `# 账户与执行口径：本工作区所有策略共用
capital: 100000          # 初始资金（元）
maxPositions: 3          # 单期最多同时持有
perSymbolPct: 0.30       # 单标的市值上限
maxDeployedPct: 0.95     # 总仓位上限
lotSize: 100             # 最小交易单位
feeRate: 0.0003          # 单边费率
slippageBps: 5           # 滑点（基点），始终对己方不利
fillPolicy: next-open    # next-open | next-close
allowMargin: false
`;

const CYCLE_YAML = `# 周期定义：周日晚上生成，周一执行
generate: sunday-2100
timezone: Asia/Shanghai
validFrom: next-trading-day   # 下周一（或之后第一个交易日）
validUntilTradingDays: 4      # 有效期：之后的第 4 个交易日
`;

const CALENDAR_YAML = `# 休市日：只在「交易日历未覆盖」时用于估算执行日/有效期。
# 覆盖范围内一律以基准指数当日是否有数据为准（基准序列就是权威交易日历）。
timezone: Asia/Shanghai
holidays: []
`;

function writeIfAbsent(file: string, content: string): boolean {
  if (existsSync(file)) return false;
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, content);
  return true;
}

/** 工作区里放一份最小 package.json：`type: module` 让编辑器和 lint 认出 ESM 写法 */
function ensurePackageJson(root: string): 'created' | 'present' {
  const file = join(root, 'package.json');
  if (existsSync(file)) return 'present';
  writeFileSync(
    file,
    `${JSON.stringify({ name: 'holdwell-workspace', private: true, type: 'module' }, null, 2)}\n`,
  );
  return 'created';
}

export async function cmdInit(sub: string | null, _flags: Record<string, string | boolean>) {
  if (sub) throw new CliError('init 不接受目录参数：工作区固定在 ~/.holdwell', 4);
  const L = resolveLayout();
  const baseDir = L.root;

  mkdirSync(baseDir, { recursive: true });
  const created: string[] = [];

  for (const [name, dir] of Object.entries({
    config: L.configDir,
    strategies: L.strategiesDir,
    data: L.dataDir,
    output: L.outputDir,
  })) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      created.push(name);
    }
  }

  const marker = join(baseDir, WORKSPACE_MARKER);
  if (
    writeIfAbsent(
      marker,
      [
        '# holdwell 工作区标记：工作区固定在 ~/.holdwell',
        'version: 1',
        'name: holdwell-workspace',
        '# strategies/ 是策略目录；output/ 是产物',
        '',
      ].join('\n'),
    )
  ) {
    created.push(WORKSPACE_MARKER);
  }

  if (writeIfAbsent(join(baseDir, 'config', 'risk.yaml'), RISK_YAML)) created.push('config/risk.yaml');
  if (writeIfAbsent(join(baseDir, 'config', 'cycle.yaml'), CYCLE_YAML)) created.push('config/cycle.yaml');
  if (writeIfAbsent(join(baseDir, 'config', 'calendar.yaml'), CALENDAR_YAML)) created.push('config/calendar.yaml');
  if (writeIfAbsent(join(baseDir, 'strategies', '.gitkeep'), '')) created.push('strategies/');
  if (writeIfAbsent(join(baseDir, 'data', '.gitkeep'), '')) created.push('data/');
  if (writeIfAbsent(join(baseDir, 'output', '.gitkeep'), '')) created.push('output/');

  // 策略是 TS 代码：`@holdwell/core` 由 CLI 在运行时注入，工作区不需要装任何依赖
  if (ensurePackageJson(baseDir) === 'created') created.push('package.json');
  if (
    writeIfAbsent(
      join(baseDir, 'tsconfig.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            strict: true,
            skipLibCheck: true,
            noEmit: true,
          },
          include: ['strategies/**/*.ts'],
        },
        null,
        2,
      )}\n`,
    )
  ) {
    created.push('tsconfig.json');
  }

  return {
    data: {
      root: baseDir,
      configDir: L.configDir,
      strategiesDir: L.strategiesDir,
      outputDir: L.outputDir,
      created,
    },
    summary: [
      `已初始化工作区 ${baseDir}`,
      `策略目录 ${L.strategiesDir}（空目录是正常起点，策略由 agent 按 holdwell 技能创建）`,
      '不需要 npm install：@holdwell/core 由 CLI 运行时注入',
      '下一步：holdwell data ingest 灌数据 → holdwell doctor',
    ].join('；'),
  };
}
