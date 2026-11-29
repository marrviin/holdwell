# @fin/web

策略观测台前端。数据来自 `.output/replay/**`，通过 `fin report export` 复制到 `public/data/`，前端只读 JSON，不碰账本。

技术栈：Vite + React + Tailwind CSS v4，UI 组件来自 shadcn registry（radix-nova 预设）+ Aceternity UI（`@aceternity/bento-grid`）。

```bash
pnpm --filter @fin/web dev      # 开发 http://localhost:8090
pnpm --filter @fin/web build    # 类型检查 + 产物构建
```

页面：回放时钟（暂停/重播）+ 策略卡片（bento-grid 布局），含净值曲线、持仓方块、事件流。数据结构不变。
