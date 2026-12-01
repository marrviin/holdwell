# s08 · 缩量回踩

## 何时用

趋势中的回调、想等抛压释放完再上车时用；与 s03 放量突破方向相反。

## 一条命令

```bash
./bin/holdwell order build --strategy s08 --week "$WEEK" --as-of "$AS_OF" --json
```

## 产出什么

`.output/orders/<week>/s08-volume-dryup.json`，字段见 `packages/core/src/schema.ts`；随后 `holdwell replay --strategy s08 --from 2026-W37 --weeks 12 --snapshot 2026-11-27` 出净值曲线。

## 参数

fastWindow（默认 20）：均线窗口且要求上行；pullbackBand（默认 0.02）：收盘与均线偏离的绝对值上限；dryRatio（默认 0.80）：5 日额 / 20 日额 上限；topN（默认 1）。

## 验证结果（2026-W37 ~ 2026-W48，合成快照）

frozen 12 周：收益 -1.82%，MDD 1.98%，平均仓位 9.2%，12 单 / 8 笔成交；experiment（10/0.03/0.65/topN2）为 +0.55% / MDD 0.67%，优于 frozen，但样本仅 12 周。

## 禁止事项

- 不允许绕过 CLI 手工调仓；动作只能落进策略单
- 不允许在验证期内改 `params.frozen`
- 不允许引入 `Date.now()` / 随机数 / 网络请求（日历型策略只读 ctx 传入的日期）
