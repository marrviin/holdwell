import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { bool, str } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import { HOLDWELL_DIR, WORKSPACE_MARKER, layoutFor, resetLayoutCache } from '../io/layout.js';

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
function ensurePackageJson(root: string): 'created' | 'present' | 'skip' {
  const file = join(root, 'package.json');
  if (existsSync(file)) return 'present';
  writeFileSync(
    file,
    `${JSON.stringify({ name: `${basename(root)}-strategies`, private: true, type: 'module' }, null, 2)}\n`,
  );
  return 'created';
}

/** 只忽略可重建产物，绝不整目录忽略：策略和 config 是用户资产，必须能提交 */
const GITIGNORE_BLOCK = [
  '# holdwell：产物里不可重建的（策略单/成交/账本/复盘）入库，其余可重建的不入库',
  `${HOLDWELL_DIR}/output/*/`,
  `!${HOLDWELL_DIR}/output/orders/`,
  `!${HOLDWELL_DIR}/output/fills/`,
  `!${HOLDWELL_DIR}/output/ledger/`,
  `!${HOLDWELL_DIR}/output/review/`,
].join('\n');

function ensureGitignore(root: string): string | null {
  const file = join(root, '.gitignore');
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const ignored = current.split('\n').map((l) => l.trim()).filter(Boolean);
  if (ignored.includes(`${HOLDWELL_DIR}/output/*/`)) return null;
  // 用户可能已经整目录忽略了：这种情况不重复加，交给 doctor/init 提示
  const whole = ignored.some((l) => l === HOLDWELL_DIR || l === `${HOLDWELL_DIR}/`);
  if (whole) return 'warn';
  writeFileSync(file, `${current}${current.endsWith('\n') || current === '' ? '' : '\n'}${GITIGNORE_BLOCK}\n`);
  return 'added';
}

export async function cmdInit(sub: string | null, flags: Record<string, string | boolean>) {
  const global = bool(flags, 'global');
  if (global && sub) throw new CliError('--global 不接受目录参数：全局工作区固定为 ~/.holdwell');

  const root = global ? join(homedir(), HOLDWELL_DIR) : resolve(str(flags, 'dir') ?? sub ?? process.cwd());
  const L = layoutFor(root, global ? 'global' : 'project');
  const baseDir = L.baseDir;

  // 旧仓库已有 packs/strategies + .output，再造一个 .holdwell 会让两个工作区打架
  if (!global && existsSync(join(root, 'pnpm-workspace.yaml')) && existsSync(join(root, 'packages', 'strategies'))) {
    throw new CliError(`${root} 已是旧仓库布局（packages/strategies + .output），无需 init；直接跑 holdwell doctor`, 4);
  }

  mkdirSync(baseDir, { recursive: true });
  const created: string[] = [];

  for (const [name, dir] of Object.entries({
    config: join(baseDir, 'config'),
    strategies: join(baseDir, 'strategies'),
    data: join(baseDir, 'data'),
    output: join(baseDir, 'output'),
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
        '# holdwell 工作区标记：从任意子目录向上查找此文件',
        'version: 1',
        `name: ${basename(global ? homedir() : root)}`,
        '# strategies/ 是策略目录（可提交）；output/ 是产物（已 gitignore）',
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
  if (ensurePackageJson(root) === 'created') created.push('package.json');
  if (
    writeIfAbsent(
      join(root, 'tsconfig.json'),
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
          include: [`${HOLDWELL_DIR}/strategies/**/*.ts`],
        },
        null,
        2,
      )}\n`,
    )
  ) {
    created.push('tsconfig.json');
  }

  const gitignore = global ? 'skip' : ensureGitignore(root);
  if (gitignore === 'warn') {
    throw new CliError(
      `${HOLDWELL_DIR}/ 被整体写进了 ${join(root, '.gitignore')}：策略和 config 会一起丢掉。请改成只忽略 ${HOLDWELL_DIR}/output/*/（orders/fills/ledger/review 还要白名单回补）`,
      2,
    );
  }

  resetLayoutCache();

  return {
    data: {
      scope: global ? 'global' : 'project',
      root: global ? root : root,
      baseDir,
      configDir: join(baseDir, 'config'),
      strategiesDir: join(baseDir, 'strategies'),
      outputDir: join(baseDir, 'output'),
      created,
      gitignore,
    },
    summary: [
      `已初始化${global ? '全局' : '项目'}工作区 ${baseDir}`,
      `策略目录 ${join(baseDir, 'strategies')}（空目录是正常起点，策略由 agent 按 holdwell 技能创建）`,
      '不需要 npm install：@holdwell/core 由 CLI 运行时注入',
      '下一步：holdwell data ingest 灌数据 → holdwell doctor',
    ].join('；'),
  };
}
