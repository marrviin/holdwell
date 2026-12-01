# @holdwell/web

策略观测台前端。数据来自 `.output/replay/**`，通过 `holdwell report export` 复制到 `public/data/`，前端只读 JSON，不碰账本。

技术栈：Vite + React + Tailwind CSS v4，UI 组件来自 shadcn registry（radix-nova 预设）+ Aceternity UI（`@aceternity/bento-grid`）。

```bash
pnpm --filter @holdwell/web dev      # 开发 http://localhost:8090
pnpm --filter @holdwell/web build    # 类型检查 + 产物构建
```

数据在**运行时**取 `/data/cards.json`（`fetch`），不参与构建：发布形态由 `holdwell dashboard` 提供该端点，
本地 `vite dev` 则读 `public/data/cards.json`。所以改完卡片的展示不需要重新构建前端，只要 `report export` 一次。

## 无限画布

页面不再是一条纵向列表，而是一整块可平移/缩放的世界坐标画布，卡片是画布上的节点（交互对齐 ReactFlow，但没有引入依赖，因为卡片内部有图表、悬浮提示和滚动区，节点测量/边裁剪反而多余）。

- 时间轴：卡片、排行榜、上证指数统一以回放窗口的交易日为准（`report export` 把 `daily` 裁到 `fromWeek` 周一，指数用 `alignIndexToDays` 对齐到这串日期、缺日沿用前一收盘），三者 x 轴同长同序，窗口外的行情不画。
- 榜单：页面 2.2s、导出 2.4s 的换位最短停留（≈18 个交易日才动一次）；只有倒挂超过 1.5pp（明显排错）才跳过停留立刻纠正——0.10pp 那种微小交叉会让榜单每帧都抖，已废弃。23 周成片里换位约 11 次。
- 质感：全部面板走 `.glass-card` / 画布 `drawCardBg` 的同一套「深色玻璃」语言——近黑半透明渐变底（顶 86% → 中 74% → 底 80%，带一点蓝灰）、背景模糊 22px、斜向反光条、顶沿细亮线、内侧暗边；导出无实时模糊，用「暗色底压 72% + 左上柔光斑 + 斜向反光 + 顶边高光」模拟，白高光全部压到 5% 以下，避免发奶。
- 版面：左栏 300px 宽，竖排「上证指数（176 高，按内容撑开：标题 + 价格 + 一条走势）+ 排名（368 高，8 行 × 40 步长）+ Clawd 吉祥物（208 高，动作编排在 `src/lib/clawd-motion.ts`，13s 循环：挥手 → 蹲伏预备 → 三连跳（顶点 -54px、落地压扁 0.80、落地扬尘+速度线）→ 后退变糊变小（scale 0.58 / blur 1.2px）→ 冲近镜头（scale 1.36、虚焦 1.7px 再对焦）→ 原地翻面转身 → 回位）」；右栏 320px 宽，8 张策略卡一行两张、共四行，单卡 215 高（行距 22），整块 1080×1440 落在 3:4 画框内。215 高的卡只画「标题 / 持仓方块 + 方块右侧最新成交（`11-23 买入 医疗ETF 200份`，紧凑版面舍掉单价）/ 净值细线（不铺渐变）/ 3 行事件」。开场第一帧连线与卡片全部到位，不做渐入；音轨用 OfflineAudioContext 离线渲染（开场 success、每 14 个交易日的 pop、榜首更换 success、条件单区间的键盘声），再经 AudioEncoder 编成 AAC 2ch/48kHz 写进 MP4，不依赖浏览器手势。

画布代码：`src/canvas/InfiniteCanvas.tsx`（视口、平移缩放、小地图、画框）、`src/canvas/CanvasNode.tsx`（可拖拽节点）、`src/canvas/viewport.ts`（坐标换算）、`src/canvas/edges.ts`（连线路径）
- 布局常量：`src/canvas/layout.ts`，全部以「世界坐标 = 导出画框内 1px」为单位，默认布局 + 手动拖拽位置（localStorage `holdwell.dashboard.positions.v1`，右上角「重置布局」可归位）

交互：

| 操作 | 效果 |
| --- | --- |
| 滚轮 / 触控板双指 | 平移画布 |
| ⌘/Ctrl + 滚轮（触控板捏合） | 以光标为锚点缩放（20%–250%） |
| 空格 + 拖拽 / 中键拖拽 / 空白处拖拽 | 平移 |
| 双击空白处 | 适配画框 |
| 拖动卡片 | 移动节点，落点吸附 4px 网格 |
| `+` `-` `0` `F` | 放大 / 缩小 / 回到 100% / 适配画框 |
| 小地图 | 点击跳转视口 |

## 3:4 视频导出

画框 `EXPORT_FRAME = 1080×1440`（3:4）就是导出取景，所有卡片都落在框内。右上角「导出 3:4」逐帧用 Canvas 2D 重绘整块板（不是录屏），走 WebCodecs + mp4-muxer 出 H.264 MP4，浏览器不支持时回退 MediaRecorder（WebM）。

- 实现：`src/lib/export-video.ts`，导出时复用 `buildLayout()`，所以画布上的排版和视频里逐像素对齐
- 时长 ≈ 每个交易日 0.15s + 收尾停留 1.2s（23 周 / 109 个交易日 ≈ 17.4s，开场无渐入、第一帧即全量），1080×1440 / 30fps / 12Mbps
- 导出过程中不阻塞页面播放以外的交互，可取消；文件名 `holdwell-board-3x4-<runId>.mp4`
