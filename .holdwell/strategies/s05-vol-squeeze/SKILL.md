# s05 · 波动率压缩

## 何时用

波动收敛、方向未定，想赚“压缩后突破”的钱时用；不做趋势追涨。

## 一条命令

```bash
./bin/holdwell order build --strategy s05 --week "$WEEK" --as-of "$AS_OF" --json
```

## 产出什么

`.output/orders/<week>/s05-vol-squeeze.json`，字段见 `packages/core/src/schema.ts`；随后 `holdwell replay --strategy s05 --from 2026-W37 --weeks 12 --snapshot 2026-11-27` 出净值曲线。

## 参数

volWindow（默认 5）：短期波动窗口；baseWindow（默认 20）：基准波动窗口；maxRatio（默认 0.80）：压缩比上限，5 日波动 / 20 日波动 必须 ≤ 该值才入选；topN（默认 1）；minAmount（默认 3e7）：20 日均成交额门槛。

## 验证结果（2026-W37 ~ 2026-W48，合成快照）

frozen 12 周：收益 +0.71%，MDD 0.87%，平均仓位 19.1%，12 单 / 15 笔成交；experiment（5/20→10/40 之外的口径）为 -0.45% / MDD 1.51%，未优于 frozen。

## 禁止事项

- 不允许绕过 CLI 手工调仓；动作只能落进策略单
- 不允许在验证期内改 `params.frozen`
- 不允许引入 `Date.now()` / 随机数 / 网络请求（日历型策略只读 ctx 传入的日期）
