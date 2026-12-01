# s06 · 双均线趋势

## 何时用

中期趋势明确、需要“趋势成立才上车”的过滤时用；不猜底、不做反转。

## 一条命令

```bash
./bin/holdwell order build --strategy s06 --week "$WEEK" --as-of "$AS_OF" --json
```

## 产出什么

`.output/orders/<week>/s06-ma-trend.json`，字段见 `packages/core/src/schema.ts`；随后 `holdwell replay --strategy s06 --from 2026-W37 --weeks 12 --snapshot 2026-11-27` 出净值曲线。

## 参数

fastWindow（默认 10）/ slowWindow（默认 30）：快慢均线；minSpread（默认 0.002）：(快-慢)/慢 的乖离下限；topN（默认 2）。入选还需收盘 > 快线。

## 验证结果（2026-W37 ~ 2026-W48，合成快照）

frozen 12 周：收益 +0.75%，MDD 2.10%，平均仓位 51.0%，12 单 / 19 笔成交；experiment（10/40）为 -1.76% / MDD 1.88%，未优于 frozen。

## 禁止事项

- 不允许绕过 CLI 手工调仓；动作只能落进策略单
- 不允许在验证期内改 `params.frozen`
- 不允许引入 `Date.now()` / 随机数 / 网络请求（日历型策略只读 ctx 传入的日期）
