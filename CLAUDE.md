# CLAUDE.md

HoldWell：基于 pnpm workspace 的 Electron 桌面应用 monorepo。

## 常用命令

```bash
pnpm install      # 安装依赖
pnpm dev          # 启动桌面应用（renderer 走 HMR）
pnpm build        # 构建所有包
pnpm typecheck    # 全 workspace 类型检查
pnpm validate     # 依赖边界检查（dependency-cruiser）
```

## 结构与分层契约

```
packages/
  desktop/                        # 唯一的业务代码聚集地
    src/renderer/src/
      features/<模块>/             # 业务功能：允许（且应该）出现领域名词
      components/                 # 业务级组合组件：跨 feature 复用但含业务语义
      hooks/ lib/                 # 应用内通用（无业务语义，但未达到晋升门槛）
  ui/                             # 纯展示：shadcn 基座 + 业务无关组件
  electron-kit/                   # 业务无关基建：command registry + MCP HTTP server + token 存储
  shared/                         # （第二个消费者出现时再建）纯 TS 逻辑/类型
```

desktop 样式规范（无边框窗口/红绿灯安全区/拖拽/颜色 token/字号）见 **docs/design.md**，写 UI 前先读它。

## 复用 vs 业务：判断标准与晋升流程

**一句话标准：删掉所有业务名词后组件还成立吗？成立才有资格进 packages/ui（或未来的 shared / electron-kit）。**

规则（每次写代码都要执行）：

1. **默认写业务侧**：新组件/逻辑先落在 `features/` 或 `components/`，禁止预测性抽象，禁止为了"以后可能复用"提前建通用包。
2. **二次出现才沉淀**：只有当同一个能力在第二个场景也要用时，才把它晋升——`git mv` 到目标包、把 import 改成 `@holdwell/<pkg>/...`、在原处留下最小适配（如需要）。
3. **拿不准就记录**：感觉"这在写第二遍了"但还没到晋升时机时，在 `docs/REUSE.md` 候选清单里加一行，不动代码。
4. **`@holdwell/ui` 的 exports 是公开 API**：凡是从 `@holdwell/ui/...` 能 import 的东西，必须能用一句话向不懂业务的人解释清楚；命名不得含业务领域词（`DataTable` 可以，`StrategyTable` 不行）。

## 依赖边界（由 `pnpm validate` 强制）

- `packages/ui` 禁止 import `electron`，禁止依赖 `@holdwell/desktop`；
- `packages/*` 通用包禁止依赖业务应用（方向只能 desktop → 通用包）；
- renderer 禁止直接 import `electron`，只能通过 preload 暴露的 bridge（`window.*`）。

新增通用包（shared / electron-kit）时，在 `.dependency-cruiser.cjs` 里补对应规则。

## 可被外部 agent 控制（MCP）

所有功能必须注册为主进程命令（`packages/desktop/src/main/commands.ts`），renderer 与 MCP tool 共用 command 层——**不要在 renderer 里实现只在 UI 里能触发的功能**。命令即 MCP tool（详见 docs/MCP.md）：语义级粒度、zod 校验参数、readOnly 标注、总数控制在二三十个以内。server 只绑 127.0.0.1 且强制 Bearer token，安全约束见 docs/MCP.md，不要绕过。

## 添加 shadcn 组件

在 `packages/ui` 目录下执行（`components.json` 已配置好包内别名）：

```bash
cd packages/ui && pnpm dlx shadcn@latest add <component>
```

组件生成到 `packages/ui/src/components/`，桌面端通过 `@holdwell/ui/components/<name>` 引入。

- 组件基座是 Base UI（`style: base-nova`），不是 Radix：多态场景用 `render` prop（如 `<Button render={<a />} nativeButton={false}>`），不用 `asChild`；
- 不要直接安装或 import `@radix-ui/*`。

## 工程注意事项

- 文件命名非必要统一小写字母、中划线分割（kebab-case），如 `button.tsx`、`mcp-server.ts`；组件名等标识符不受此限。
- 无边框窗口（macOS `titleBarStyle: 'hidden'`）：顶部拖拽用 main.css 里的 `app-drag` 工具类，可交互控件加 `app-no-drag`；红绿灯位置在 `BrowserWindow.trafficLightPosition` 配置。**红绿灯让位一律用 `var(--mac-safe)`（79px，html.mac 时生效）推导**，禁止散落魔法数；细节与 WorkBuddy 对齐表见 docs/design.md。
- Tailwind 只扫描 `main.css` 里 `@source` 指定的目录；该路径相对 CSS 文件计算（`../../../../../ui/src`，5 级到 `packages/ui/src`）。在 ui 包新增组件后若样式缺失，先检查这里的路径与扫描结果。
- `ui` 包的 `Button` 封装了 Base UI：**variant/size 等都必须透传给 `buttonVariants()`**（曾因迁移漏掉 `size` 导致所有按钮尺寸失效）；多态用 `render` prop，不新增 `asChild`。
- dev 模式主进程开启 CDP 调试端口 9223（`remote-debugging-port`），可用 Playwright/DevTools 直连检查 renderer 样式与交互（含自动化验证）。
- **对齐/参考其他应用（如 WorkBuddy）时，必须以真实界面量测为准**（CDP 连接 + DOM 几何测量），不要靠构建产物或源码反推布局结构——反推曾连续多轮与实际不符。
- Electron preload 产物是 `out/preload/index.mjs`（package 为 `"type": "module"`），主进程引用路径需用 `.mjs` 后缀。
- pnpm 拦截依赖构建脚本，新增带 postinstall 的依赖（如 electron）需加进 `pnpm-workspace.yaml` 的 `allowBuilds` / `onlyBuiltDependencies`。
