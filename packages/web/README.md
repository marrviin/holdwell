# @holdwell/web

策略观测台前端：无限画布 + 策略卡片 + 3:4 视频导出。数据只读 JSON（`report export` 产出），不碰账本。

```bash
pnpm --filter @holdwell/web dev      # 本地开发 http://localhost:8090
pnpm --filter @holdwell/web build    # 类型检查 + 产物构建
```

## 数据流

卡片数据在**运行时**通过 `fetch('/data/cards.json')` 获取，不参与构建：

- 发布形态：`holdwell dashboard` 每次请求现解析工作区的 `cards.json`——`report export` 后刷新浏览器即生效，无需重启
- 本地 `vite dev`：读 `public/data/*.json`（由 `report export` 同步，不入库）

## 无限画布

页面是一块可平移/缩放的世界坐标画布，策略卡是画布上的节点（交互对齐 ReactFlow，但未引入依赖——卡片内有图表与滚动区，节点测量/边裁剪反而多余）。

代码：`src/canvas/InfiniteCanvas.tsx`（视口/平移缩放/小地图/画框）、`CanvasNode.tsx`（可拖拽节点）、`viewport.ts`（坐标换算）、`edges.ts`（连线）、`layout.ts`（布局常量，世界坐标 = 导出画框内 1px；手动拖拽位置存 localStorage，右上角「重置布局」归位）。

| 操作 | 效果 |
| --- | --- |
| 滚轮 / 触控板双指 | 平移画布 |
| ⌘/Ctrl + 滚轮（触控板捏合） | 以光标为锚点缩放（20%–250%） |
| 空格/中键/空白处拖拽 | 平移 |
| 双击空白处 | 适配画框 |
| 拖动卡片 | 移动节点，落点吸附 4px 网格 |
| `+` `-` `0` `F` | 放大 / 缩小 / 100% / 适配画框 |
| 小地图 | 点击跳转视口 |

## 时间轴与榜单对齐

- 卡片、排行榜、上证指数统一以回放窗口的交易日为准（`report export` 把 `daily` 裁到 `fromWeek` 周一，指数用 `alignIndexToDays` 对齐，缺日沿用前一收盘），三者 x 轴同长同序
- 榜单换位有最短停留（页面 2.2s / 导出 2.4s），只有倒挂超过 1.5pp 才跳过停留立刻纠正——微小交叉不触发抖动

## 3:4 视频导出

导出画框 `EXPORT_FRAME = 1080×1440`（3:4），所有卡片落在框内。右上角「导出 3:4」逐帧用 Canvas 2D 重绘整块板（不是录屏），WebCodecs + mp4-muxer 出 H.264 MP4，浏览器不支持时回退 MediaRecorder（WebM）。

- 实现在 `src/lib/export-video.ts`，导出复用 `buildLayout()`，画布排版与视频逐像素对齐
- 时长 ≈ 每交易日 0.15s + 收尾停留 1.2s；音轨用 OfflineAudioContext 离线渲染再编 AAC，不依赖浏览器手势
- 文件名 `holdwell-board-3x4-<runId>.mp4`
