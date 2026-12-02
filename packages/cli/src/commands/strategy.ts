import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { required, str } from '../io/args.js';
import { CliError } from '../io/envelope.js';
import { readYaml } from '../io/store.js';
import { layout, outputLabel, strategiesLabel, strategiesRoot } from '../io/paths.js';
import { listStrategyDirs, resolveStrategy } from '../lib/resolve.js';

export async function cmdStrategy(sub: string | null, flags: Record<string, string | boolean>) {
  switch (sub) {
    case 'list': {
      const entries = listStrategyDirs();
      return {
        data: entries,
        summary: entries.length
          ? entries.map((e) => `${e.dir}(${e.id} v${e.version})`).join('  ')
          : '还没有策略：先 holdwell strategy scaffold --id s01 --sid s01 --name 示例，或按 holdwell 技能引导创建',
      };
    }

    case 'describe': {
      const key = required(flags, 'strategy');
      const entry = listStrategyDirs().find((e) => e.dir === key || e.id === key);
      if (!entry) throw new CliError(`未知策略 ${key}`, 4);
      const yaml = readYaml<Record<string, unknown>>(join(strategiesRoot(), entry.dir, 'strategy.yaml'));
      return { data: { ...entry, yaml }, summary: `${entry.dir} 文件: ${Object.entries(entry.files).map(([k, v]) => `${k}=${v}`).join(' ')}` };
    }

    case 'validate': {
      // 逐个真加载一遍，确保每个 skill 目录都能被 CLI 执行；带 --strategy 时只校验这一个
      const key = str(flags, 'strategy');
      const all = listStrategyDirs();
      const entries = key ? all.filter((e) => e.dir === key || e.id === key) : all;
      if (key && entries.length === 0) throw new CliError(`未知策略 ${key}（当前没有策略，先 scaffold）`, 4);
      const failed: string[] = [];
      for (const e of entries) {
        try {
          await resolveStrategy(e.dir);
        } catch (err) {
          failed.push(`${e.dir}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (failed.length) throw new CliError(`策略校验未通过：${failed.join('; ')}`, 2);
      return {
        data: { checked: entries.length },
        summary: entries.length
          ? `${entries.length} 个策略均可加载`
          : '没有可校验的策略：先 holdwell strategy scaffold（或按 holdwell 技能创建）',
      };
    }

    case 'scaffold': {
      // 没 init 就跑 scaffold 会把策略悄悄写到 ~/.holdwell，用户会以为丢了
      const ws = layout();
      const markerOk =
        ws.scope === 'legacy' ||
        existsSync(join(ws.baseDir, 'holdwell.yaml')) ||
        existsSync(join(ws.baseDir, 'fin.yaml'));
      if (!markerOk) {
        throw new CliError(
          `工作区还没初始化（当前会写到 ${strategiesLabel('')}）：先在项目目录跑 holdwell init .，再 scaffold`,
          4,
        );
      }
      const id = required(flags, 'id');
      const dir = join(strategiesRoot(), id);
      if (existsSync(dir)) throw new CliError(`目录已存在: ${strategiesLabel(id)}`);
      mkdirSync(dir, { recursive: true });
      const sid = str(flags, 'sid', id.split('-')[0])!;
      const name = str(flags, 'name', id)!;

      writeFileSync(
        join(dir, 'strategy.yaml'),
        `id: ${sid}\nname: ${name}\nversion: 0.1.0\ncadence: sunday-2100\n\n# 标的池写在同目录 universe.yaml，归本策略私有\nrisk:\n  maxPositions: 2\n  perSymbolPct: 0.30\n  maxDeployedPct: 0.95\n\nparams:\n  frozen:\n    lookbackDays: 20\n    topN: 1\n  experiment:\n    lookbackDays: 10\n    topN: 2\n`,
      );
      writeFileSync(
        join(dir, 'universe.yaml'),
        [
          '# 本策略私有候选池：只影响这个策略',
          '# 换池子前先确认这些代码在快照里都有数据（holdwell doctor 的 pool-data 会告诉你缺哪些）',
          `name: ${name} 标的池`,
          'lotSize: 100',
          'items:',
          '  - { code: 510300, name: 沪深300ETF }',
          '  - { code: 510500, name: 中证500ETF }',
          '  - { code: 159915, name: 创业板ETF }',
          'benchmark: 000300',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(dir, 'SKILL.md'),
        [
          `# ${sid} · ${name}`,
          '',
          '## 何时用',
          '',
          '（一句话说明适用场景）',
          '',
          '## 一条命令',
          '',
          '```bash',
          `holdwell order build --strategy ${id} --week "$WEEK" --as-of "$AS_OF" --json`,
          '```',
          '',
          '## 标的池',
          '',
          '`universe.yaml` 是本策略私有的候选集，与其它策略互不影响。新增代码后要先用 `holdwell data ingest` 灌数据。',
          '',
          '## 产出什么',
          '',
          `\`${outputLabel('orders', '<week>', `${id}.json`)}\`，字段见 \`holdwell order validate --file\` 的 schema 校验。`,
          '',
          '## 禁止事项',
          '',
          '- 不允许绕过 CLI 手工调仓',
          '- 不允许在验证期内改 `params.frozen`',
          '',
        ].join('\n'),
      );
      const code = [
        "import { defineStrategy } from '@holdwell/core';",
        "import type { Selection, DraftInstruction } from '@holdwell/core';",
        '',
        'export default defineStrategy({',
        '  meta: {',
        `    id: '${sid}',`,
        `    name: '${name}',`,
        "    version: '0.1.0',",
        "    description: '',",
        "    cadence: 'sunday-2100',",
        '  },',
        '  select(ctx): Selection[] {',
        '    void ctx;',
        '    return [];',
        '  },',
        '  build(ctx, selection): DraftInstruction[] {',
        '    void ctx, selection;',
        '    return [];',
        '  },',
        '});',
        '',
      ].join('\n');
      writeFileSync(join(dir, 'strategy.ts'), code);
      writeFileSync(join(dir, 'changelog.yaml'), `- date: ${new Date().toISOString().slice(0, 10)}\n  version: 0.1.0\n  change: scaffold 创建\n`);
      mkdirSync(join(dir, 'fixtures'), { recursive: true });
      writeFileSync(join(dir, 'fixtures', '.keep.json'), '{"note":"放置单测用的历史片段"}\n');
      return {
        data: { dir: strategiesLabel(id), abs: dir },
        summary: `已生成 ${strategiesLabel(id)}，跑 holdwell strategy validate 确认可加载`,
      };
    }

    default:
      throw new CliError(`未知子命令 strategy ${sub ?? ''}`, 4);
  }
}
