# 仪表盘（Dashboard）设计

状态：设计稿，未实现。实现时按本文档落代码，偏离处回写文档。

## 1. 定位

用户自定义的观测看板：一组**卡片**，每张卡片是一条只读 SQL 查询的持续展示（指标数 / 明细表 / 图表）。两条创建路径，共用同一 command 层：

- **用户在 UI 里调整**：增删、调宽度列数、调高度、调顺序；
- **agent 经 MCP 创建**：agent 查好数据、写好聚合 SQL，用 `dash_create` 把"这个查询值得常驻观看"固化成卡片。

卡片存的是**查询定义**而非数据快照——数据每次渲染现查，库更新后卡片自动反映最新值，无缓存失效问题。

## 2. 数据模型

持久化在 `~/.holdwell/dashboard.json`（与 `~/.holdwell/meta/`、`~/.holdwell/tasks/` 同目录约定：用户可手改、换机可迁移）。主进程模块 `packages/desktop/src/main/dashboard.ts` 负责 CRUD，写入原子化（tmp + rename）。

```ts
interface DashboardCard {
  id: string;            // kebab-case；agent 可指定，冲突报错（与 task_create 同策略）
  title: string;         // 中文名，卡片标题
  description?: string;  // 口径说明，空态/详情用
  colSpan: 1 | 2 | 3 | 4; // 占几列（列数见 §3 布局）
  height: number;        // 卡片高度 px，钳制 [160, 800]
  kind: "sql";           // v1 只有 SQL 卡；预留 task_status / 静态文本 等扩展
  database: string;      // ~/.holdwell/data/ 下的库名
  sql: string;           // 单条 SELECT/WITH，创建时经语句校验器验证
  limit: number;         // 取数行数上限，默认 100
  display: "metric" | "table" | "line" | "bar";
  refreshSecs: number;   // 自动刷新间隔秒，0 = 仅手动刷新
  createdAt: string;
  updatedAt: string;
}
```

- **display 语义**：`metric` 取第一行第一列渲染为大数字（配合 title 即"今日涨跌幅"这类指标卡）；`table` 渲染全部行列（卡内滚动）；`line` / `bar` 取前两列（或指定列，二期）渲染单系列图表——首列为 x 轴（日期/类目），次列为值，色板用 `--chart-*`（ui 包 `chart.tsx`，Recharts 已就位）。
- **SQL 校验**：`dash_create` / `dash_update` 落盘前复用 `db-client.ts` 的语句白名单校验（仅单条 SELECT/WITH/VALUES），并确认 `database` 存在——agent 建卡即得反馈，不把坏卡留到渲染时才报错。执行仍走 `db_execute_sql` 同一通道（物理只读），agent 无法借卡片写库。

## 3. 布局模型（瀑布流，固定列数）

- **列数固定 `COLUMN_COUNT = 4`**（常量，放在 renderer 布局模块顶部）。列宽 = 容器宽 ÷ 4 减 gap，窗口拉宽变宽的是列而不是列数——布局确定性不随视口漂移，agent 给的 `colSpan` 语义稳定。
- **放置算法：skyline 贪心**（矮者优先）。维护每列当前高度数组 `h[0..3]`，按卡片数组顺序逐张放置：对每个合法起点 `c`（`c + colSpan ≤ 4`）算落点高度 `max(h[c..c+colSpan-1])`，取最小者，平局取最左；落位后更新列高。容器总高 = `max(h)`。
- 卡片高度是 px 定值，布局是**纯函数**：`(cards, containerWidth) → {x, y, w}[]`，只需 ResizeObserver 观测容器宽度，不测卡片 DOM。约 50 行，放 `features/dashboard/use-masonry.ts`。
- 卡片顺序即数组顺序：上移/下移 = 改数组序；二期若做拖拽排序，也只是重排数组后重跑同一 packer。

与 CSS columns 方案的取舍：columns 无法表达 `colSpan > 1` 且列内是纵向填充序；skyline 保持从左到右阅读顺序，且天然支持跨列卡。代价是绝对定位（`position: absolute` + 计算坐标），可接受。

## 4. 命令层（MCP tools，`dash_` 前缀）

在 `commands.ts` 注册 4 个命令（自动成为 MCP tool），renderer 经 `window.holdwell.dispatch` 调同一入口：

| 命令          | readOnly | 说明 |
| ------------- | -------- | ---- |
| `dash_list`   | ✅       | 列出全部卡片（含布局参数与口径），agent 建卡前先看现有布局避免重复 |
| `dash_create` | ❌       | 创建卡片（id 可选，冲突报错；SQL/database 创建时校验）；返回卡片全文 |
| `dash_update` | ❌       | 按 id 部分更新任意字段（title/sql/display/colSpan/height/refreshSecs/description） |
| `dash_delete` | ❌       | 删除卡片 |

- 描述里给 agent **排版口径**：metric 建议 colSpan 1 / height 160；line|bar 建议 2 / 280；table 建议 3–4 / 360+（明细多时 4）。这个口径同时写进 skill。
- 命令数纪律：`list_commands` 目前 35 个，本组 +4 → 39。若后续要收敛，`dash_update` 可并入 `dash_create` 做 upsert（id 存在即更新），v1 先分开、语义清楚。
- **变更广播**：任何写命令成功后主进程向所有窗口 `webContents.send("dashboard:cards-changed", cards)`——agent 建/改卡时主窗口开着，画布即时更新（对齐 design.md「跨窗口状态同步走主进程广播」约定，不轮询）。preload 暴露 `onDashboardCardsChanged(cb)`。

## 5. Renderer（`features/dashboard/`）

入口：`app.tsx` 已有 `activeNav === "dashboard"` 占位空页，替换为 `<DashboardView />`。

```
features/dashboard/
  dashboard-view.tsx    # 页面壳：HeaderActions（刷新全部）+ 单一滚动容器 + masonry 画布
  use-masonry.ts        # skyline packer + 容器宽度观测
  dashboard-card.tsx    # 卡片壳：Card + 标题/口径 + 刷新按钮/时间 + ContextMenu
  card-views/
    metric-view.tsx     # 大数字（含同环比留待二期）
    table-view.tsx      # 明细表，卡内 ScrollArea
    chart-view.tsx      # line/bar，ChartContainer + ChartTooltipContent
  types.ts              # 与主进程返回结构对应的类型（renderer 不 import main 代码）
```

- **数据流**：`DashboardView` 持卡片列表（初始 `dash_list` + 订阅广播）；每张卡自持查询状态，挂载/刷新时 `dispatch("db_execute_sql", { database, sql, limit })` 现查，加载/错误/空态都在卡内呈现（错误显示 SQL 报错信息摘要，方便 agent 与用户定位坏卡）。`refreshSecs > 0` 的卡用 interval 轮询；v1 不做可见性优化（卡片数量级小）。
- **页面骨架**遵守 design.md：main 不滚动，页面自管单一滚动容器；页面标题走 `HeaderActions side="left"`。
- **卡片视觉**：shadcn `Card`（主窗口仪表类页面约定），`CardAction` 放手动刷新按钮与数据时间；卡内溢出滚动，卡片高度不由内容撑开。
- **编辑交互（v1 无拖拽）**：卡片右键 ContextMenu——调宽（colSpan ±1）/调高（±80px 步进，钳制范围）/上移/下移/删除（AlertDialog 确认）。全部调整走 `dash_update` / `dash_delete`，UI 与 agent 同一 command 层，无 renderer 私有写路径。
- **空状态**：shadcn `Empty`，主操作是「复制提示词」——AlertDialog 展示一段引导 agent 建卡的提示词（对齐 datasources 二级侧栏新建的复制交互），用户粘给 agent 即完成冷启动。

## 6. Skill 更新（`skills/holdwell/SKILL.md`）

- 能力地图加第 5 组：`dash_*`（仪表盘卡片增删改查）。
- 新工作流「5. 建观测卡片」：`db_describe_table` 读口径 → 写聚合 SQL（单条 SELECT、注意 limit、日期列排好序）→ `dash_create`（display/colSpan/height 按 §4 口径选）→ `dash_list` 验证。
- 铁律补两条：卡片是查询定义不是数据快照（改库自动反映）；先 `dash_list` 看现有布局再建，避免同义卡。

## 7. 边界与二期

- **单看板**：`dashboard.json` 顶层就是 `{ cards: [] }`；多看板（tab 切换）时演进为 `{ boards: [{ id, name, cards }] }`，命令加 `board` 参数，packer 不变。
- 拖拽排序/拖拽换位、metric 同环比、图表多系列与指定轴列、按可见性轮询，均为二期；数据模型已预留（数组序、SQL 自由度、chart 色板多系列）。
- 高度步进调整如果用户嫌糙，二期在编辑模式 Dialog 里输精确 px。

## 8. 实现清单

1. `main/dashboard.ts`：CRUD + 广播；`commands.ts` 注册 4 命令
2. preload：`onDashboardCardsChanged`
3. `features/dashboard/`：types → use-masonry → card-views → dashboard-card → dashboard-view；接进 `app.tsx`
4. `skills/holdwell/SKILL.md` 更新；重跑 `install_skill` 分发
5. `docs/MCP.md` 命令表补 4 行；本文件状态改「已实现」
