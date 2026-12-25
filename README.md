# HoldWell

基于 pnpm workspace 的 Electron 桌面应用 monorepo。

## 结构

```
packages/
  desktop/   # Electron 桌面应用（electron-vite + React + Tailwind v4）
    src/
      main/       # 主进程
      preload/    # 预加载脚本（contextBridge）
      renderer/   # 渲染层（React）
  ui/        # 共享 UI 包（shadcn/ui 组件 + Tailwind 主题）
    src/
      components/ # shadcn 组件（new-york 风格）
      lib/        # cn 等工具
      styles/     # theme.css（Tailwind v4 + shadcn CSS 变量）
  electron-kit/ # 业务无关基建：command registry + MCP HTTP server（外部 agent 控制）
```

外部 agent 通过 localhost MCP 控制 app，接入方式见 [docs/MCP.md](docs/MCP.md)；桌面端样式规范见 [docs/design.md](docs/design.md)。

## 常用命令

```bash
pnpm install      # 安装依赖
pnpm dev          # 启动桌面应用（dev 模式，renderer 走 HMR）
pnpm build        # 构建所有包
pnpm typecheck    # 全 workspace 类型检查
pnpm validate     # 依赖边界检查（业务/通用分层契约，规则见 .dependency-cruiser.cjs）
```

## 添加 shadcn 组件

在 `packages/ui` 目录下执行（`components.json` 已按包内别名配置好）：

```bash
cd packages/ui
pnpm dlx shadcn@latest add <component>
```

组件会生成到 `packages/ui/src/components/`，桌面端通过 `@holdwell/ui/components/<name>` 引入。
