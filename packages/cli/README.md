# @holdwell/cli

一套**策略单工厂**的命令行：把「假设 → 选股 → 策略单 → 结算 → 回放 → 观测台」串成一条链，同一份引擎既跑回放也跑实盘。

```bash
npm i -g @holdwell/cli
holdwell doctor
holdwell dashboard        # http://127.0.0.1:8090
```

## 它产出什么

- **策略单**（JSON，含每笔的 `symbol / side / orderType / trigger / qty|amount / validUntil / reason`），所有操盘动作只能通过这张单落地
- **成交与净值账本**（按下一交易日成交价结算）
- **回放产物**（`summary.json` + 逐日净值曲线）
- **`cards.json`**（前端画布唯一数据源）
- **观测台**（3:4 画布，1080×1440，可导出 MP4）

## 命令

```bash
holdwell init [dir] [--global]                 # 创建/补齐工作区（.holdwell）
holdwell data ingest | ingest-batch | fixture | verify | list
holdwell universe build | scan                 # 选标的留档 / 候选池打分
holdwell order build | validate | list          # 生成 / 校验 / 列策略单
holdwell settle --week 2026-W48                # 结算成交与净值
holdwell replay --from 2026-W27 --weeks 23 --snapshot 2026-11-30
holdwell report export --from-date 2026-07-01 --to-date 2026-11-30
holdwell strategy list | validate | describe | scaffold
holdwell dashboard [--port 8090] [--host] [--dir] [--cards]
holdwell doctor                                # 环境自检
```

约定：加 `--json` 时 stdout **只有**信封 JSON；退出码 `0` 成功 / `1` 运行时 / `2` 产物不合规 / `3` 数据不足 / `4` 用法错。

## 关于数据

包内**不带示例数据**：首次 `holdwell dashboard` 打开的是空画布，页面会提示先按 `holdwell` 技能创建一个策略，再 `holdwell replay` + `holdwell report export`。

用真实数据：`holdwell data ingest --file <行情表.md> --as-of <日期>`，或 `data ingest-batch --dir <目录>`（文件名以 6 位代码开头）。

## 关于导出视频

画布右上角「导出 3:4」在**浏览器**里渲染：1080×1440、30fps、AAC 音轨。需要支持 WebCodecs 的 Chrome；不支持时回退 MediaRecorder 出 WebM（画质与音轨会掉档）。`holdwell dashboard` 只起静态服务，不做服务端渲染。

## 许可

MIT
