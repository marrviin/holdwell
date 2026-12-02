# @holdwell/cli

投资策略的**策略单工厂**命令行：把「想法 → 策略 → 回测 → 策略单 → 观测台」串成一条链，回测和实盘共用同一份引擎。

```bash
npm i -g @holdwell/cli
holdwell demo             # 内置真实行情片段，30 秒出 1 张卡的画布（离线、不联网）
holdwell doctor
holdwell dashboard        # http://127.0.0.1:8090
```

> 大多数用户不需要直接用这个包——装 [holdwell skill](https://github.com/marrviin/holdwell#三分钟上手) 后，AI 助手会替你驱动它。本页给想手动操作的人。

## 你能用它做什么

1. **固化行情**：agent 检索或手工整理的日 K 线（markdown 表），`data ingest` 解析、去重、落成带 digest 的快照——回放只读快照，杜绝前视偏差
2. **生成策略单**：`order build` 把策略信号变成一张带哈希的可执行单，缺字段、模糊表述（「视情况/逢低」）直接拒绝
3. **结算与回放**：`settle` 按下一交易日开盘价成交记账；`replay` 用同一份 `composeOrder` 重放任意 12 周
4. **观测台画布**：`report export` + `dashboard`，策略卡 / 净值曲线 / 指数对照一屏看完，一键导出 3:4 竖版视频

## 快速上手

```bash
holdwell init                       # 建工作区 .holdwell/（幂等）
holdwell data ingest --file 510300.md --code 510300 --as-of 2026-11-27
holdwell data verify --as-of 2026-11-27
holdwell order build --strategy s01 --week 2026-W48 --as-of 2026-11-27
holdwell order validate --file .holdwell/output/orders/2026-W48/s01.json
holdwell replay --weeks 12 --snapshot 2026-11-27
holdwell report export && holdwell dashboard
```

工作区**不需要 npm install**：策略依赖的 `@holdwell/core` 由 CLI 运行时注入，策略和回放引擎永远共用同一份实现。

## 纪律是写死在代码里的

- **策略单是唯一交易入口**：所有买卖只能落在校验过的策略单上
- **快照固化**：meta 记录 provider、查询原文、digest，每个回放数字可追溯
- **合成数据默认拒绝**：`universe` / `order build` / `replay` / `settle` 对合成快照要求显式 `--allow-synthetic`，假数字进不了决策链

完整命令参考见 [docs/commands.md](https://github.com/marrviin/holdwell/blob/main/docs/commands.md)。

## 关于数据

包内只带一份**内置真实行情片段**（510300 / 510500 / 000001，2026-09-01..2026-11-30 日收盘，`holdwell demo` 用），不联网、可直接跑通整条链路；除此之外不带任何示例策略或数据，首次 `holdwell dashboard` 是空画布 + 建策略引导。真实使用时的行情必须来自检索（日 K、前复权），`data verify` 会拦重复交易日、价格越界、疑似未复权的跳空。

## 关于导出视频

画布右上角「导出 3:4」在浏览器里渲染：1080×1440、30fps、AAC 音轨（WebCodecs；不支持时回退 WebM）。`holdwell dashboard` 只起静态服务，不做服务端渲染。

## 许可

MIT
