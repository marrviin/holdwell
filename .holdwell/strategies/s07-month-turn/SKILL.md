# s07 · 月末效应

## 何时用

只想在换月窗口吃宽基漂移时用；信号完全来自日历，与价格无关。

## 一条命令

```bash
./bin/holdwell order build --strategy s07 --week "$WEEK" --as-of "$AS_OF" --json
```

## 产出什么

`.output/orders/<week>/s07-month-turn.json`，字段见 `packages/core/src/schema.ts`；随后 `holdwell replay --strategy s07 --from 2026-W37 --weeks 12 --snapshot 2026-11-27` 出净值曲线。

## 参数

crossMonthOnly（默认 true）：仅当执行周跨越自然月边界时建仓；篮子固定 510300 与 510500，不做横截面排序；risk.perSymbolPct 0.30（受全局单标的上限约束）。

## 验证结果（2026-W37 ~ 2026-W48，合成快照）

frozen 12 周：收益 -0.89%，MDD 1.28%，平均仓位 9.2%，12 单 / 8 笔成交；换月窗口仅 3 次，样本不足以下结论。

## 禁止事项

- 不允许绕过 CLI 手工调仓；动作只能落进策略单
- 不允许在验证期内改 `params.frozen`
- 不允许引入 `Date.now()` / 随机数 / 网络请求（日历型策略只读 ctx 传入的日期）
