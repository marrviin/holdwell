# 仪表盘（Dashboard）设计

状态：已实现（2026-12-28）。实现与设计一致的偏差：页面不设大标题，header 右缘为「添加卡片」图标按钮（portal 到布局 header 的 `HeaderActions`，该槽位机制随本功能在 main-layout 实现），点击打开复制提示词对话框；**不设「刷新全部」**——卡片挂载即现查、视图随导航卸载/重挂，进入仪表盘即自动刷新；`dash_update` 额外支持 `beforeId` 重排参数。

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
  template: string;      // 自定义 HTML 模板（≤65536 字符）；非空时优先于 display，空串走内置形态
  refreshSecs: number;   // 自动刷新间隔秒，0 = 仅手动刷新
  createdAt: string;
  updatedAt: string;
}
```

- **display 语义（内置形态，也是无 template 时的默认渲染）**：`metric` 取第一行第一列渲染为大数字（配合 title 即"今日涨跌幅"这类指标卡）；`table` 渲染全部行列（卡内滚动）；`line` / `bar` 取前两列（或指定列，二期）渲染单系列图表——首列为 x 轴（日期/类目），次列为值，色板用 `--chart-*`（ui 包 `chart.tsx`，Recharts 已就位）。
- **展示统一为「HTML 模板 + 数据注入」**：要自定义展示，`template` 传自包含 HTML 模板，优先于 display。注入语法：`{{#rows}}…{{/rows}}` 遍历查询结果每一行，块内 `{{列名}}` 取行值；块外 `{{列名}}` / `{{rowCount}}` / `{{_first}}`（首行首列）取首行上下文；`{{列名}}` 默认 HTML 转义，`{{{列名}}}` 原样。模板用内联 `<style>` 排版，不继承宿主样式，renderer 会把当前主题变量（`--foreground` 等）快照进文档供模板引用。实现：`features/dashboard/template.ts`（编译）+ `template-view.tsx`（iframe 壳）。
- **模板写作约束**（写入 SKILL.md 与 `dash_create` 描述，agent 建卡前自查）：
  1. **颜色只用注入的主题变量**（`--foreground` / `--background` / `--muted` / `--muted-foreground` / `--border` / `--primary` / `--primary-foreground` / `--accent` / `--card` / `--card-foreground`），禁止硬编码颜色——变量按渲染时的生效主题快照，硬编码色在另一主题下不可读；`prefers-color-scheme` 在 iframe 里反映 OS 主题而非 app 主题，不可依赖。
  2. **自包含、无外部资源**：沙箱禁网络请求，外链 CSS/JS/图片/字体加载不出来；样式内联 `<style>`，图标用 Unicode / 内联 SVG。
  3. **溢出自理**：模板渲染进固定高度 iframe，内容超高被裁切而非撑开卡片；长文本用 line-clamp / `overflow:hidden`。
  4. **脚本守则**：脚本可含 `<script>`（header 显示脚本徽标），隔离沙箱执行，无宿主/数据访问、无网络；避免死循环与长循环（冻住窗口）。
  5. **能不写就不写**：内置 display 能表达的优先内置形态，模板留给特殊排版。
  已知局限：主题变量是渲染时快照，停留页面切换明暗不会即时换肤，等下次数据刷新或重进仪表盘生效（二期可订阅外观广播给卡片发重渲染信号）。
- **脚本执行（含 `<script>` 的模板）走双保险沙箱**：iframe `sandbox="allow-scripts"`（不给 same-origin——opaque origin 拿不到宿主 DOM、localStorage 与 preload bridge）+ 自定义协议 `holdwell-template://`（[main/template-protocol.ts](../packages/desktop/src/main/template-protocol.ts)）。后者存在的根因：**srcdoc 文档继承宿主 CSP**（index.html `script-src 'self'`），内联脚本会被拦，而 iframe 内 meta CSP 只能收紧不能放宽。协议响应自带 CSP：`script-src 'unsafe-inline'` 放行内联脚本，`default-src 'none'` 让 connect-src/form-action/frame-src 全部落空（模板脚本发不了网络请求），img 仅 `data:`。宿主 CSP 相应加 `frame-src holdwell-template:`。渲染通道：renderer 渲染好文档后经 `dash_template_doc` 命令放入主进程内存（按 sha256 去重、LRU 上限 200），iframe src 指向协议 URL。模板无脚本时走 srcdoc + `sandbox=""`（全锁）。含脚本的卡片 header 显示脚本徽标。**注意：脚本是同一 renderer 进程内执行，死循环会冻住卡片所在窗口**——本地模板自担风险，agent 生成模板时应避免循环轮询。
- **SQL 校验**：`dash_create` / `dash_update` 落盘前复用 `db-client.ts` 的语句白名单校验（仅单条 SELECT/WITH/VALUES），并确认 `database` 存在——agent 建卡即得反馈，不把坏卡留到渲染时才报错。执行仍走 `db_execute_sql` 同一通道（物理只读），agent 无法借卡片写库。

## 3. 布局模型（瀑布流，固定列数）

- **列数固定 `COLUMN_COUNT = 4`**（常量，放在 renderer 布局模块顶部）。列宽 = 容器宽 ÷ 4 减 gap，窗口拉宽变宽的是列而不是列数——布局确定性不随视口漂移，agent 给的 `colSpan` 语义稳定。
- **放置算法：skyline 贪心**（矮者优先）。维护每列当前高度数组 `h[0..3]`，按卡片数组顺序逐张放置：对每个合法起点 `c`（`c + colSpan ≤ 4`）算落点高度 `max(h[c..c+colSpan-1])`，取最小者，平局取最左；落位后更新列高。容器总高 = `max(h)`。
- 卡片高度是 px 定值，布局是**纯函数**：`(cards, containerWidth) → {x, y, w}[]`，只需 ResizeObserver 观测容器宽度，不测卡片 DOM。约 50 行，放 `features/dashboard/use-masonry.ts`。
- 卡片顺序即数组顺序：**拖拽排序已实现**（HTML5 DnD，无依赖——拖拽经过 iframe 的卡时容器临时关闭 iframe 指针事件；落点按指针在目标卡左/右半边换算插入位，映射为 `beforeId` 重排），右键上移/下移同理，重跑同一 packer。

与 CSS columns 方案的取舍：columns 无法表达 `colSpan > 1` 且列内是纵向填充序；skyline 保持从左到右阅读顺序，且天然支持跨列卡。代价是绝对定位（`position: absolute` + 计算坐标），可接受。

## 4. 命令层（MCP tools，`dash_` 前缀）

在 `commands.ts` 注册 4 个命令（自动成为 MCP tool），renderer 经 `window.holdwell.dispatch` 调同一入口：

| 命令          | readOnly | 说明 |
| ------------- | -------- | ---- |
| `dash_list`   | ✅       | 列出全部卡片（含布局参数与口径），agent 建卡前先看现有布局避免重复 |
| `dash_create` | ❌       | 创建卡片（id 可选，冲突报错；SQL/database 创建时校验；`template` 可选，自定义 HTML 模板+数据注入，不传走 display 内置形态）；返回卡片全文 |
| `dash_update` | ❌       | 按 id 部分更新任意字段（title/sql/display/template/colSpan/height/refreshSecs/description，template 传空串回退内置形态） |
| `dash_delete` | ❌       | 删除卡片 |

- 描述里给 agent **排版口径**：metric 建议 colSpan 1 / height 160；line|bar 建议 2 / 280；table 建议 3–4 / 360+（明细多时 4）。这个口径同时写进 skill。
- 命令数纪律：`list_commands` 目前 35 个，本组 +4 → 39。若后续要收敛，`dash_update` 可并入 `dash_create` 做 upsert（id 存在即更新），v1 先分开、语义清楚。
- **变更广播**：任何写命令成功后主进程向所有窗口 `webContents.send("dashboard:cards-changed", cards)`——agent 建/改卡时主窗口开着，画布即时更新（对齐 design.md「跨窗口状态同步走主进程广播」约定，不轮询）。preload 暴露 `onDashboardCardsChanged(cb)`。

## 5. Renderer（`features/dashboard/`）

入口：`app.tsx` 已有 `activeNav === "dashboard"` 占位空页，替换为 `<DashboardView />`。

```
features/dashboard/
  dashboard-view.tsx    # 页面壳：HeaderActions（添加卡片，开复制提示词对话框）+ 单一滚动容器 + masonry 画布
  use-masonry.ts        # skyline packer + 容器宽度观测
  dashboard-card.tsx    # 卡片壳：Card + 标题/口径 + 刷新按钮/时间 + ContextMenu
  template.ts           # HTML 模板编译（数据注入）+ srcdoc 构建
  template-view.tsx     # 自定义模板卡：sandbox srcdoc iframe 渲染
  card-views/
    metric-view.tsx     # 大数字（含同环比留待二期）
    table-view.tsx      # 明细表，卡内 ScrollArea
    chart-view.tsx      # line/bar，ChartContainer + ChartTooltipContent
  types.ts              # 与主进程返回结构对应的类型（renderer 不 import main 代码）
```

- **数据流**：`DashboardView` 持卡片列表（初始 `dash_list` + 订阅广播）；每张卡自持查询状态，挂载/刷新时 `dispatch("db_execute_sql", { database, sql, limit })` 现查，加载/错误/空态都在卡内呈现（错误显示 SQL 报错信息摘要，方便 agent 与用户定位坏卡）。`refreshSecs > 0` 的卡用 interval 轮询；v1 不做可见性优化（卡片数量级小）。
- **页面骨架**遵守 design.md：main 不滚动，页面自管单一滚动容器；页面标题走 `HeaderActions side="left"`。
- **卡片视觉**：shadcn `Card`（主窗口仪表类页面约定），`CardAction` 放手动刷新按钮与数据时间；卡内溢出滚动，卡片高度不由内容撑开。
- **编辑交互**：整卡可拖拽排序（dragover 按指针位置显示主色插入指示线，drop 经 `dash_update` 的 `beforeId` 重排，广播回流布局）；卡片右键 ContextMenu——调宽（colSpan ±1）/调高（±80px 步进，钳制范围）/上移/下移/删除（AlertDialog 确认）。全部调整走 `dash_update` / `dash_delete`，UI 与 agent 同一 command 层，无 renderer 私有写路径。
- **空状态**：shadcn `Empty`，主操作是「复制提示词」——AlertDialog 展示一段引导 agent 建卡的提示词（对齐 datasources 二级侧栏新建的复制交互），用户粘给 agent 即完成冷启动。

## 6. Skill 更新（`skills/holdwell/SKILL.md`）

- 能力地图加第 5 组：`dash_*`（仪表盘卡片增删改查）。
- 新工作流「5. 建观测卡片」：`db_describe_table` 读口径 → 写聚合 SQL（单条 SELECT、注意 limit、日期列排好序）→ `dash_create`（display/colSpan/height 按 §4 口径选）→ `dash_list` 验证。
- 铁律补两条：卡片是查询定义不是数据快照（改库自动反映）；先 `dash_list` 看现有布局再建，避免同义卡。

## 7. 边界与二期

- **单看板**：`dashboard.json` 顶层就是 `{ cards: [] }`；多看板（tab 切换）时演进为 `{ boards: [{ id, name, cards }] }`，命令加 `board` 参数，packer 不变。
- metric 同环比、图表多系列与指定轴列、按可见性轮询，均为二期；数据模型已预留（数组序、SQL 自由度、chart 色板多系列）。
- 高度步进调整如果用户嫌糙，二期在编辑模式 Dialog 里输精确 px。

## 8. 实现清单

1. `main/dashboard.ts`：CRUD + 广播；`commands.ts` 注册 4 命令
2. preload：`onDashboardCardsChanged`
3. `features/dashboard/`：types → use-masonry → card-views → dashboard-card → dashboard-view；接进 `app.tsx`
4. `skills/holdwell/SKILL.md` 更新；重跑 `install_skill` 分发
5. `docs/MCP.md` 命令表补 4 行；本文件状态改「已实现」
