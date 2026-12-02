import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CliError } from '../io/envelope.js';
import { listSnapshots, loadRisk, loadSnapshot, readYaml } from '../io/store.js';
import { layout, outPath, outputLabel, strategiesRoot } from '../io/paths.js';
import { listStrategyDirs, resolveStrategy } from '../lib/resolve.js';

export async function cmdDoctor() {
  const checks: { name: string; pass: boolean; detail: string }[] = [];
  const check = (name: string, pass: boolean, detail: string) => checks.push({ name, pass, detail });

  const L = layout();
  check('node', Number(process.versions.node.split('.')[0]) >= 22, `node ${process.versions.node}`);
  check(
    'workspace',
    true,
    `${L.scope} · ${L.root}（依据：${L.reason}；策略在 ${L.strategiesDir}）`,
  );

  try {
    const risk = loadRisk();
    check('config/risk.yaml', risk.capital > 0, `capital=${risk.capital}, fillPolicy=${risk.fillPolicy} @ ${L.configDir}`);
  } catch (e) {
    check('config/risk.yaml', false, `${e instanceof Error ? e.message : String(e)}（先跑 holdwell init）`);
  }
  try {
    readYaml('config/cycle.yaml');
    check('config/cycle.yaml', true, 'ok');
  } catch (e) {
    check('config/cycle.yaml', false, e instanceof Error ? e.message : String(e));
  }

  const snaps = listSnapshots();
  check('snapshots', snaps.length > 0, snaps.length ? `${snaps.length} 个：${snaps.slice(-3).join(', ')}` : '无快照：先 holdwell data ingest 灌真实行情（仅验链路可 data fixture，需用户同意）');
  const latest = snaps.at(-1);
  const snap = latest ? loadSnapshot(latest).snapshot : null;

  // 每个策略 skill：五件套（含自有标的池），且不许混入包结构
  const entries = listStrategyDirs();
  for (const e of entries) {
    const missing = Object.entries(e.files).filter(([, ok]) => !ok).map(([k]) => k);
    check(
      `skill:${e.dir}`,
      missing.length === 0,
      missing.length ? `缺少 ${missing.join(', ')}` : 'SKILL.md/strategy.yaml/strategy.ts/changelog/universe 齐备',
    );

    const junk = ['package.json', 'node_modules', 'src'].filter((f) => existsSync(join(strategiesRoot(), e.dir, f)));
    check(`skill-clean:${e.dir}`, junk.length === 0, junk.length ? `混入 ${junk.join(', ')}` : '无包结构残留');

    try {
      const resolved = await resolveStrategy(e.dir);
      const u = resolved.universe;
      check(`pool:${e.dir}`, u.items.length > 0, `${u.items.length} 个标的，benchmark=${u.benchmark}`);

      // 池子可以任意大，但快照里没有数据的代码是取不到的——把缺口显式列出来
      if (snap) {
        const missingCodes = u.items.filter((i) => !snap.meta.codes.includes(i.code)).map((i) => i.code);
        check(
          `pool-data:${e.dir}`,
          missingCodes.length === 0,
          missingCodes.length
            ? `快照 ${snap.meta.asOf} 缺 ${missingCodes.length} 个：${missingCodes.slice(0, 8).join(', ')}`
            : `${u.items.length} 个标的在快照 ${snap.meta.asOf} 均有数据`,
        );
      }
      check(`load:${e.dir}`, true, 'strategy.ts 可被加载');
    } catch (err) {
      check(`load:${e.dir}`, false, err instanceof Error ? err.message : String(err));
    }
  }

  for (const d of ['orders', 'ledger', 'replay']) {
    check(outputLabel(d), true, existsSync(outPath(d)) ? '存在' : '尚未生成（正常）');
  }

  const failed = checks.filter((c) => !c.pass);
  // 全新工作区本来就没有配置/快照/策略，这不是"装坏了"，别吓用户
  const fresh = snaps.length === 0 && listStrategyDirs().length === 0 && failed.every((f) =>
    ['config/risk.yaml', 'config/cycle.yaml', 'snapshots'].includes(f.name),
  );
  if (fresh) {
    return {
      data: {
        workspace: { scope: L.scope, root: L.root, strategies: L.strategiesDir, output: L.outputDir },
        checks,
        fresh: true,
      },
      summary: `全新工作区（${L.scope}：${L.root}）：还没有配置/快照/策略，这是正常起点。下一步：holdwell init . → 取行情并 data ingest → 建策略（或让 holdwell 技能带你走）`,
    };
  }
  if (failed.length > 0) {
    throw new CliError(`自检发现 ${failed.length} 项问题：${failed.map((f) => `${f.name}(${f.detail})`).join('; ')}`);
  }
  return {
    data: { workspace: { scope: L.scope, root: L.root, strategies: L.strategiesDir, output: L.outputDir }, checks, fresh: false },
    summary: `自检通过 ${checks.length} 项（${L.scope}：${L.root}）`,
  };
}
