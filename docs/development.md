# 开发者指南

## 仓库布局

```
.holdwell/          本仓库自己就是一份 project 工作区（与用户装 CLI 后形态一致）
  config/           风险口径、周期定义、休市日
  strategies/       策略 skill（s01–s08）
  output/           产物：orders/fills/ledger 证据链入库，其余可重建不入库
packages/core/      类型与计算（schema / fill / metrics / calendar），零 IO
packages/cli/       操盘工具 `holdwell`，唯一写产物的一方；发布为 @holdwell/cli
packages/web/       观测前端，构建产物随 CLI 分发
skills/holdwell/    agent 元技能（SKILL.md + references + 门禁脚本）
docs/               文档
```

## 本地开发

```bash
corepack enable && pnpm install
./bin/holdwell doctor            # 自检（工作区按 cwd 解析，与发布版行为一致）
pnpm typecheck && pnpm test
./bin/holdwell strategy validate
```

- `bin/holdwell` 不切换目录：在哪个 cwd 调用就操作哪个工作区；要指定工作区用 `HOLDWELL_ROOT=...`。
- 开发期合成数据验证链路时，所有产物命令记得带 `--allow-synthetic`。
- 门禁脚本：`bash skills/holdwell/scripts/check-strategy.sh <策略目录> <week> <as-of>`（在本仓库内用仓库相对路径；装到用户机器后是 `~/.claude/skills/holdwell/scripts/...`）。

## 策略运行时

CLI 用文件系统扫描加载 `strategy.ts`：源码直跑时交给 tsx；发布版（纯 node）没有 TS 编译器，改用 esbuild 现场把策略及其本地依赖打成一段 ESM，并把 `@holdwell/core` 别名到随包的 `dist/core.js`。两条路径共用同一份 core 实现，策略跑出来的成交/指标口径与回放引擎一致。

- 策略文件里只能 `import` `@holdwell/core` 与 node 内置模块，不要引用 CLI 内部实现。
- `@holdwell/core` 保持 `private` 不单独发布，避免「用户装错版本、口径分叉」。

## 发布

```bash
pnpm --filter @holdwell/cli build      # 先构建 web，再 esbuild 出 dist/main.js + dist/core.js，复制 dashboard/
cd packages/cli
npm pack --dry-run                     # 核实清单（dist / dashboard，不含示例数据）
npm publish --access public --registry=https://registry.npmjs.org
```

- 发布前 bump `packages/cli/package.json` 的 version。
- `dashboard/data` 保持空目录：不带开发机回放残留，也不塞演示策略，新用户首次打开看到"先建策略"引导。
- npm 镜像同步有延迟，发布后 `npm view @holdwell/cli versions --prefer-online` 确认再通知用户。

## 产物完整性

策略单 `hash = sha256(内容)`，`manifest.json` 记 `dataDigest + strategyVersion + paramsHash`。改动任一字段，`order validate` 报「哈希不匹配」并退出 2。

## 当前限制

- 交易日历未覆盖未来时，执行日按工作日估算（会告警）。
- 多策略共用 `config/risk.yaml` 的初始资金，但结算按策略各自独立虚拟账户；跨策略资金分配未做。
- 回放的胜率/归因字段留空，需 `settle` + `review` 补齐。
