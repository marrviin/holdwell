# 上画布与出片

策略通过门禁后，它在画布上是**自动出现**的：`report export` 按 `cards.json` 里的策略顺序生成卡片，`buildLayout()` 一行两张自动排位。不需要手写前端。

```bash
# 1) 先全量回放（关键：单个策略的 replay 会让 cards.json 只剩那一张卡）
holdwell replay --from 2026-W27 --weeks 23 --snapshot 2026-11-30

# 2) 导出前端数据（日期区间必须覆盖整段回放，否则指数卡与策略卡 x 轴不齐）
holdwell report export --from-date 2026-07-01 --to-date 2026-11-30

# 3) 打开观测台（默认 127.0.0.1:8090）
holdwell dashboard
```

产出落在**当前工作区**的 `<工作区>/output/dashboard/cards.json`（`holdwell doctor` 会打印工作区在哪；`project` 作用域即 `<项目>/.holdwell/output/`）。前端只读 JSON，卡片数据每次请求现解析——`report export` 后刷新浏览器即可，**不需要重新构建前端，也不用重启 dashboard**。

## 三个会踩的点

| 症状 | 原因 | 处理 |
| --- | --- | --- |
| 画布上只剩 1 张卡 | 上一次跑的是 `replay --strategy s02`（单策略） | 重跑全量 `replay`（不带 `--strategy`），再 `report export` |
| 指数卡与策略卡曲线的起止日不一致 | `--from-date` 没对齐回放窗口首日 | 区间按回放 summary 的 `fromWeek` 周一 → 快照 `asOf` 写死 |
| 第 9 张卡掉出 3:4 画框 | 布局是一行两张、单卡 215 高，四行刚好 8 张 | **8 张是硬上限**，且版式常量烤在 CLI 的 `dist` 里、外部改不了；第 9 个策略要么不上面板，要么另起一个工作区单独看 |

## 验收清单（四条，缺一条说明链路没走完）

1. 卡片数量 == `holdwell strategy list` 的策略数
2. 每张卡右上净值 == 该策略最后一次 replay 的 `totalReturn` 口径
3. 时间轴首尾 == `--from-date` / `--to-date`，四行卡与左栏指数同序
4. `holdwell doctor` 无新增告警

## 导出 3:4 视频

在画布右上角「导出 3:4」触发：1080×1440、30fps、带 AAC 音轨，文件名 `holdwell-board-3x4-<runId>.mp4`。需要支持 WebCodecs 的 Chrome；`holdwell dashboard` 只负责起静态服务，不做服务端渲染，没有 WebCodecs 时会回退 MediaRecorder 出 WebM（画质与音轨会掉档）。

导出的时长与节奏由 `src/lib/export-video.ts` 决定（`DAY_S` / `HOLD_S` / `ORDER_HOLD_S`），改节奏只改那里；画布上的实时回放不受影响，两者共用同一份 `cards.json`。
