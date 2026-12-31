# Desktop 样式规范

适用于 `packages/desktop` 渲染层。通用组件（颜色 token、shadcn 组件）属于 `packages/ui`，本文件只约定桌面端的使用规则；组件本身的规范见 `packages/ui` 的 `components.json` 与 `theme.css`。

## 1. 无边框窗口（macOS）

### 1.1 窗口配置

- macOS 使用 `titleBarStyle: 'hidden'`：系统标题栏隐藏，**红绿灯保留**；其他平台暂时 `default`，自绘窗口控件为待办。
- 红绿灯位置：`trafficLightPosition: { x: 16, y: 21 }`——顶栏高度 56px（`h-14`），红绿灯高约 12px，y=21 使其垂直居中。
- 窗口最小尺寸 `minWidth: 960` / `minHeight: 640`，防止布局在极小窗口下崩坏。
- **窗口状态记忆**（`main/window-state.ts`）：main / settings 窗口的尺寸/位置/最大化持久化到 `userData/window-state.json`，启动恢复前校验可见显示器范围；新建工具窗口照接 `loadWindowState` + `trackWindowState`。
- **macOS 侧栏材质**：试过 `vibrancy: 'sidebar'` 毛玻璃（半透明侧栏露出材质），因透出壁纸、观感偏深于 2026-12-30 回退——侧栏保持纯色 `--sidebar`，`backgroundColor: '#ffffff'` 不透明。系统级惯例（应用菜单、文本右键菜单、通知等）见 §9。

### 1.2 红绿灯安全区（对齐 WorkBuddy 的做法）

WorkBuddy（本机 /Applications/WorkBuddy.app，Electron 45）的方案已反查核实：窗口配置与 ours 相同（`titleBarStyle:'hidden'`、`trafficLightPosition:{x:16,y:15}`），核心是**一个全局安全区变量，所有让位点从它推导**：

- `main.css` 定义 `--mac-safe`（`:root` 为 0px，`html.mac` 为 **79px**）；`main.tsx` 启动时按 UA 给 `html` 加 `mac` class。新增让位点一律写 `pl-[var(--mac-safe)]` / `ml-[var(--mac-safe)]`，**不要再散落魔法数（pl-20、ml-16）**；需要非 macOS 回退时用 `pl-[max(var(--mac-safe),16px)]`。
- **sidebar 顶部为两行**（真实量测确认，详见 §7 交互细节）：
  - 行1（`h-14`，即 56px titlebar）：图标按钮组**右对齐**（右边距 10px），红绿灯区留空仅作拖拽；
  - 行2：应用名（14px/700）+ 版本号（10px，名称正下方），左内边距 24px；不放 logo。
- WorkBuddy 的其他让位点（顶栏标题、会话列表 topbar、通知面板展开钮）同样全部 `calc(safe-area ± 常数)` 推导，可参考其命名：`--wb-mac-traffic-light-safe-area`。
- 红绿灯区域的点击事件由系统接管，网页收不到，不要试图在其上叠加按钮。

### 1.3 拖拽区（app-region）

工具类定义在 `main.css`（Tailwind v4 `@utility`）：

- `app-drag`：可拖拽移动窗口。**整条顶栏默认可拖**（内容区 header + sidebar 顶部），这是窗口移动的唯一入口。
- `app-no-drag`：拖拽区内所有可交互控件（按钮、输入框、菜单触发器）必须加，否则收不到点击。
- 规则：
  - 拖拽区只允许出现在窗口顶部条带（`h-14` header 一行），不要把 `app-drag` 加到内容区、列表、表单上；
  - 双击拖拽区 = 最大化/还原（系统行为，无需实现）；
  - 拖拽区内不要放 hover 弹层（tooltip 等）：鼠标停留即触发拖拽判定，体验差；
  - 浮层组件（dropdown/sheet）走 portal 渲染，天然不受 header 拖拽影响，无需处理。

## 2. 布局

- 布局组件统一放 `layouts/`，入口处选择；布局只管骨架，不含业务语义，业务内容通过 props 注入。
- 当前默认：`MainLayout`（左侧 sidebar + 右侧内容区）。
  - sidebar 收起为 **整体隐藏**（`collapsible="offcanvas"`，WorkBuddy 式），不收窄条：收起按钮在 sidebar 顶部行1 右端，展开按钮只在收起后的内容区 header 出现（`SidebarTrigger`，Cmd/Ctrl+B 亦可）。
  - **内容区 header 分状态**：展开态只渲染 56px 拖拽带（底部 `border-b border-border` 作分隔线，内容从线下开始）；收起态渲染 header（同样 `border-b`，只含展开按钮，**不显示应用名**，左缘 `calc(var(--mac-safe)+16px)` 让位红绿灯）。实验室右侧文件侧栏 header 同样 `border-b border-border`，与内容区 header 底线对齐。
  - **页面级内容进顶部 header**：页面需要把内容放到最顶部 header 区域时，用 `layouts/main-layout.tsx` 导出的 `<HeaderActions side="left" | "right">`（portal 到布局在 header 左/右缘预留的挂载点，容器 `app-no-drag`，其余区域保持可拖拽）——左槽放页面标题，右槽放操作按钮，不要在内容里自己绝对定位到顶部，也不要在内容首行放页面标题/主操作。收起态 header 上它与展开按钮共存。
  - sidebar 顶部两行结构见 §1.2：应用名 + 版本号（版本经 preload `appInfo()` 注入），不放 logo。
  - 内容区 `main` 是 **`flex-1 overflow-hidden`**（不滚动），**滚动由页面自管**：详情/工作区页用 `flex h-full min-h-0 flex-col` 撑满，固定区（header/状态卡）`shrink-0`，可变区 `flex-1 min-h-0` 内放**单一**滚动容器——表格/列表用 `ScrollArea`，执行日志用 Code Block（`CodeBlockContent` 自带滚动内容区，不再外套 ScrollArea）。禁止页面级 `overflow-auto` 再套内部滚动容器（双层滚动）；同一页多个可变面板用 Tabs 切换，各自一个滚动容器。
  - **固定 sidebar**（`collapsible={false}`，设置等工具窗口用）：sidebar 不渲染收起按钮与 `SidebarRail`（Rail 点击会翻转 collapsed 状态、误触发内容区展开 header）；宽度用 `sidebarWidth` prop 调窄（设置窗口 `13.5rem`，默认 16rem）。顶部 header 可用 `sidebarHeader` prop 整体替换默认两行结构（如设置窗口的搜索框，输入框加 `app-no-drag`，容器 `pt-12` 避开红绿灯）。**`SidebarProvider` 必须给确定高度（`h-svh`）**：shadcn sidebar 的 `collapsible="none"` 分支是 `h-full` 百分比高度，wrapper 只有 `min-h-svh`（height: auto）时解析不出，sidebar 会塌成内容高度。
  - **sidebar 间距用 shadcn 上游默认**：组间 `SidebarContent` `gap-2`、组内菜单项间 `SidebarMenu` `gap-1`。不要改成 `gap-0`——两个带胶囊底色的菜单项/组会贴在一起（2026-12-26 踩过：一级导航两胶囊贴合、数据源侧栏两分组无间距）。布局层需要不同间距时在 `<SidebarContent className="gap-*">` 覆盖（tailwind-merge 会替换组件默认值），不要动 ui 包。
  - **二级 sidebar（数据源工作区，WorkBuddy 资料库式）**：自己写的 `<aside>` 用 `bg-card` + `border-r`（与一级侧栏的 `bg-sidebar` 浅灰区分层次），宽度动画与一级收展同曲线。约定：`SidebarGroupLabel` 分组（不要在 label 行右侧放图标按钮——试过效果不好）；**组内末尾放固定「新建」菜单项**（与普通菜单完全同式样的 `SidebarMenuButton`，点击弹 AlertDialog 展示提示词，底部「取消」/「复制」——复制后按钮原地变「已复制」约 0.9s 再关闭，让用户看到反馈）；库分组默认收起（`Collapsible`，搜索时强制展开命中项）；带中文元数据的行用**两行式**（中文主行 + 等宽小字原表名），状态点用语义色（运行中 `bg-primary animate-pulse` / 成功 `bg-success` / 失败 `bg-destructive`）。
  - **二级 sidebar 菜单行字号/图标与一级对齐**（2026-12-28）：文字继承 `SidebarMenuButton` 默认 `text-sm`、图标 `size-4`，**不要写死 `text-xs font-medium`**（那是辅助信息档位；非激活恒定加粗也是错的，激活加粗交给 `data-active:font-medium`）；辅助信息（表行数徽标、占位提示）保持 `text-xs`。会激活加粗的行文字用 `StableBoldText`（见 §5 假加粗）。数据任务**统一一个「数据任务」组**，不按类别分分组——类别只体现在详情页徽标与行图标上（`TASK_CATEGORY_ICON`：采集=下载/清洗=闪光/转换=箭头/分析=柱状/同步=刷新，图标不带类别色）。
  - **数据库概览页与库下子项（2026-12-31）**：点数据库卡片 / 侧栏库展开后首项「概览」→ 右侧打开 `DatabaseDetail`（`features/datasources/database-detail.tsx`：顶部信息卡 + 表关系 `Canvas`），**不再跳到第一张表**；库子项顺序固定为「概览 → 各表 → 新建数据表」（`newTablePrompt`，SQLite 建表 + `meta_set_table` 写元数据），子项行 `min-h-7`。当前库（概览页或选中表所属库）自动展开 + `scrollIntoView({ block: "nearest" })`；库行挂 `data-db-name` 供定位。表详情的「列」卡片改名「表结构」，总行数移入顶部信息卡指标（见 §5），去掉底部「共 N 行」。
  - **工具窗口内容区顶部 = 固定 header（48px 纯拖拽留白）**：`MainLayoutInset` 在固定模式下渲染真实 header（`h-12`，整条 `app-drag`），**内容面板不设 padding-top**——顶部留白、可拖拽区、对齐线三者重合于这一个元素。对齐契约：侧栏搜索框 `pt-12`(48px) ↔ 内容 header `h-12`(48px)，两侧顶部内容同起于 y=48；主窗口可收起模式仍是透明 `h-14` 拖拽带，互不影响。
  - **`headerBorder` prop 关掉 header 底线（2026-12-31）**：`MainLayout` 默认 `headerBorder`（`border-b border-border`）；设置窗口传 `headerBorder={false}`——固定 48px 拖拽区下不再画横线，面板首个分组标签也不再 `mt-3`（紧跟 48px 区，后续分组标签仍保留 `mt-3` 的 20px 间距）。
  - **`sidebarFooter` 放侧栏底部固定入口（2026-12-31）**：`MainLayout` 的 `sidebarFooter` 渲染在 `SidebarFooter`，内容区外、不随导航滚动。设置窗口的「关于」即此用法：`border-t border-border` 分隔线 + 常规 `SidebarMenu` 菜单项（复用 `activeNav`，`ALL_SECTION_IDS` 里要登记），**不要**放进设置导航分组里被搜索过滤。
- 页面内容边距建议 `p-4` ～ `p-6`，同一应用内保持一致。
- **多窗口**：每个独立窗口 = 一个 renderer html 入口（如 `settings.html`，在 `electron.vite.config.ts` 的 `build.rollupOptions.input` 登记）+ 主进程窗口模块（`src/main/<name>-window.ts`，kebab-case，单例：已打开则聚焦）。窗口沿用无边框配置（`titleBarStyle: 'hidden'` + 同款 `trafficLightPosition`），renderer 入口复用 `MainLayout` 并在入口 main.tsx 里加 `html.mac` 类。**窗口宽度不得低于 768px**（shadcn sidebar 在更窄视口走移动端抽屉模式，左侧栏会消失）。打开/聚焦窗口注册为只读 command（如 `open_settings_window`），renderer 经 preload `dispatch` 调用，与 MCP tool 共用 command 层。**跨窗口状态同步走主进程广播**：主进程在状态变化时 `webContents.send` 给所有窗口（如 `mcp:status-changed`），preload 暴露 `onMcpStatusChanged(cb)` 订阅（返回取消订阅函数）——不要靠各窗口轮询或单次查询（主窗口 footer 的 MCP 指示点即此机制的消费者）。
- **设置窗口视觉基调**（对齐 WorkBuddy 设置页实测，2026-12）：全窗灰底（`--sidebar`，入口 main.tsx 加 `html.settings` 类 + main.css 规则，主窗口保持白底不受影响），**卡片是白色**（`bg-card`）浮起，`rounded-xl px-4 py-3` 无边框无阴影；卡内结构为**左文案右控件**：标题 14px/500 + 描述 14px/50% 两行（描述可以带"未检测到"等状态例外，用语义色）；控制件用 **Switch** 居卡右侧（状态即语义：如连接器开=已写入配置、关=移除配置，MCP 开关标题随状态切换「已启用/已停用」）；区块标签 14px/50%、**与卡片左缘平齐**（不加 ml-缩进），与卡片间距上 20px 下 8px（容器 `gap-2` + 标签 `mt-3`）；侧栏项高 32px 圆角 8px，激活胶囊与搜索框用 `bg-sidebar-accent` 无边框。品牌图标（如 Claude starburst）放卡片左侧 `size-8`，用官方 path + 品牌色，不进 ui 包。
  - **数据管理页模式（2026-12-31）**：存储占用用**分段条**——`h-1.5 rounded-full bg-foreground/10` 轨道，`bg-primary` = 数据目录、`bg-foreground/40` = 磁盘其余已用、轨道剩余 = 可用；图例 `size-1.5 rounded-full` 同色点，右侧 `tabular-nums` 汇总。字节格式对齐 WorkBuddy：`<100` 保留两位小数、`>=100` 保留一位（`1.40 GB / 926.3 GB`）。行内编辑：`Input` 默认 `disabled`，`更改`（outline）→ `保存`（default）→ 原地短暂显示「已保存」再回静默；卡内分区用 `my-3 border-t border-border` 分隔。图标按钮（同步 `RefreshCwIcon`、打开目录 `FolderOpenIcon`）`variant="outline" size="icon-sm"` + `aria-label` + `title`，同步中图标 `animate-spin`。
  - **关于页（2026-12-31）**：内容居中（`h-full flex-col items-center justify-center gap-4`），应用图标 `size-20 rounded-2xl shadow-sm`（`resources/icon.png` 静态 import，`env-assets.d.ts` 声明 `*.png`）+ 应用名 `text-lg font-semibold` + 版本 `text-sm text-muted-foreground`（读 `appInfo()`，加载中显示「版本读取中…」）。
- **主窗口仪表类页面的卡片用 shadcn `Card`**（`@holdwell/ui/components/card`，自带 `ring-1 ring-foreground/10` 描边 + 圆角）：数据浏览等主窗口页面统一用 `Card/CardHeader/CardTitle/CardAction/CardContent` 组合，标题/操作按钮用 `CardAction` 右上角槽位，不要手写 `bg-card` 的 section 顶替；设置窗口的面板卡保持上述无边框形态。
- **总览类卡片网格**：`grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3`（2026-12-28 从 220px 上调；`auto-fill` 保证单卡时按列宽展示、不拉伸满行）。信息卡要「左侧文案自适应 + 右侧徽标/控件**垂直居中**」时，用 `CardContent flex items-center gap-6` 的左右两列布局（左列 `min-w-0 flex-1`），**不要用 `CardAction`**——那是右上角槽位，只对齐标题行。
- **详情钻取用 Dialog，列表常驻**（2026-12-28）：列表页的行点击打开对话框展示详情（如任务执行记录），不要页内替换列表 + 返回按钮——列表是稳定锚点，对话框随时可关。

## 3. 主题与颜色

- **只用语义 token**：`bg-background`、`text-foreground`、`bg-primary`、`text-muted-foreground`、`border-border`、`bg-sidebar` 等。禁止裸色值（`text-gray-500`、`bg-zinc-100` 这类）。
- **灰阶层级（亮色，oklch）**：侧栏底 `--sidebar: 0.976`（#f7f7f7，对齐 WorkBuddy，比页面白底深半档）；**hover/激活统一 `--accent` 与 `--sidebar-accent: 0.931`（#e8e8e8）**——两变量同值，胶囊底色（侧栏激活/搜索框、ghost/outline 按钮 hover、下拉菜单项）全站一个灰阶；边框 `--border/--sidebar-border: 0.922`（#e5e5e5）。调灰阶先看这条对照：`#fff=1.000`、`#f7f7f7=0.976`、`#f0f0f0=0.955`、`#e8e8e8=0.931`、`#e5e5e5=0.922`。
- **`--hover` 面级 hover 底色（2026-12-31）**：`--hover` 亮色 `oklch(0.976 0 0)`（= #f7f7f7，与 `--sidebar` 同值）、暗色 `oklch(0.205 0 0)`（= 暗色 `--sidebar`），`@theme inline` 暴露为 `--color-hover`。分工：**卡片 / 列表行等「面」的 hover 用 `hover:bg-hover`**（比 `--accent` 浅一档，不抢控件态）；按钮、菜单项、侧栏激活等胶囊控件仍用 `--accent` / `bg-sidebar-accent`。卡片 hover 不再用 `hover:shadow-sm` 或 `hover:bg-card/70`（数据库卡片、实验产物卡片、日志列表行已切换）。
- **类别区分色 token（2026-12-28）**：`--info`（蓝）/`--warning`（琥珀）/`--violet`（紫）/`--teal`（青），与 `--success`/`--destructive` 同风格，明暗两套都在 theme.css。用途：任务类别等多态标签，配色公式 `bg-{token}/10 text-{token}`；类别清单与映射在 `features/tasks/types.ts` 的 `TASK_CATEGORIES`（含每个类别的 `dotClass`/`icon`，侧栏行图标按类别区分但不带色）。**坑：Tailwind 只扫描源码字面量**——运行时拼接/替换出的类（如 `"bg-info/10".replace("/10","")` 得到的 `bg-info`）不会生成工具类，需要动态变体时把完整类名写成字面量字段。
- **图表色板（2026-12-28）：Apple 系统色**。`--chart-1..5` 取 HIG systemBlue/green/teal/orange/purple 换算的 oklch（浅色 `#007AFF/#34C759/#30B0C7/#FF9500/#AF52DE`，深色 `#0A84FF/#30D158/#40C8E0/#FF9F0A/#BF5AF2`，hex 都在 theme.css 注释里）。Apple 语境里红/绿是涨跌/成败语义色，不做普通类别色；单系列图表只用一个主色。配套风格：只留横向虚线网格、柱体小圆角、tooltip 用 ChartTooltipContent。
- token 定义在 `packages/ui/src/styles/theme.css`（Tailwind v4 `@theme inline` + CSS 变量），支持 `.dark` class 切换深色模式。
- **color-scheme 与选区**：theme.css 在 `:root`/`.dark` 声明 `color-scheme: light/dark`（原生控件、插入符、拼写检查线随主题）；文本选区 `::selection` 用主色 20%（main.css，`color-mix(in oklab, var(--primary) 20%)`），不要用浏览器默认蓝。
- **主题切换走外观命令，不要手写 classList.toggle**：`set_appearance`（light/dark/system）持久化在 `userData/appearance.json`，主进程 `appearance.ts` 用 `nativeTheme.themeSource` 解析生效明暗（system 跟随 OS），变化经 `appearance:changed` 广播给所有窗口；renderer 用 `hooks/use-appearance.ts` 订阅并按 effective 切 `.dark`，入口 `main.tsx` 首帧前经 preload `appearanceInitial()`（sendSync）应用初始明暗防闪烁。设置窗口「外观」页提供 WorkBuddy 式三张预览卡（浅色/深色/跟随系统，SVG 插图 + radio）。预览插图用固定色板（浅色预览在深色模式下也保持浅色），属语义 token 规则的豁免项。
- 圆角体系来自 `--radius`（默认组件用 `rounded-md`），不要自定 `rounded-[3px]` 之类的任意值。
- 阴影用 token 化的 `shadow-xs` / `shadow-sm`，不自定 box-shadow。

## 4. 字体与字号

- 字号：正文与控件默认 `text-sm`（14px），辅助文字 `text-xs` + `text-muted-foreground`，页面标题 `text-3xl font-semibold tracking-tight`，区块标题 `text-sm font-medium`；版本徽标例外用 `text-[10px]`（对齐 WorkBuddy）。
- 字体栈：theme.css 的 `--font-sans` 已改为 **PingFang SC 优先**（`'PingFang SC', -apple-system, …`，保证 CJK 渲染一致，对齐 WorkBuddy）；改字体只动 theme.css，不要在页面里覆盖。
- 文本抗锯齿：main.css 给 `body` 全局 `-webkit-font-smoothing: antialiased`（WebKit 内核下字体更细腻，对齐 WorkBuddy；`-moz-osx-font-smoothing` 一并设置），不要在局部页面重复设置。
- 图标统一 `lucide-react`，默认 `size-4`（shadcn 组件已内置），不要混用其他图标库；sidebar 收起/展开统一用 `SquarePaddingLeft`。

## 5. 组件使用

- 组件一律从 `@holdwell/ui/components/<name>` 引入，缺的组件在 `packages/ui` 下用 `pnpm dlx shadcn@latest add <name>` 生成，不要手写等价物。
- 组件基座是 Base UI：多态场景用 `render` prop（如 `<Button render={<a />} nativeButton={false}>`），不用 `asChild`；禁止 import `@radix-ui/*`。
- Base UI Select 两个坑（踩过）：① `items` prop 只做值→文字映射，弹层仍必须显式渲染 `SelectContent`（Portal/Positioner/Popup）+ `SelectItem`，漏了点击无下拉；② 默认 `alignItemWithTrigger` 会把弹层叠在触发器上（原生菜单式），表单下拉一律传 `alignItemWithTrigger={false}` 改为下方弹出。
- Tailwind 类名扫描范围由 desktop 的 `main.css` 中 `@source` 决定（指向 `packages/ui/src`）；ui 包新增组件后样式不生效时先检查这里。
- **空状态一律用 shadcn `Empty`**（2026-12-28）：`EmptyMedia variant="icon"` + `EmptyTitle` + `EmptyDescription`，主操作按钮放 `EmptyContent`；容器给 `h-full` / `flex-1` 让组件自带的 flex 居中生效，不要手写灰底占位 `<p>`。
- **激活加粗用假加粗 `StableBoldText`**（`components/stable-bold-text.tsx`，2026-12-28）：真加粗（font-weight 400→500）时拉丁字符字形会变宽（字体度量使然，任何占位副本只能稳外框、稳不住字形），菜单行会视觉抖动。组件把字重锁死 400、激活时用 0.4px `-webkit-text-stroke` 描粗——度量不变，宽度从构造上稳定；嫌粗细不合适调组件里的 0.4。一级导航与二级侧栏任务行已应用。
- **快捷键展示一律用 shadcn `Kbd`，组合键用 `KbdGroup` 逐键拆分**（2026-12-30）：应用内统一走 `ShortcutKbd`（`renderer/src/components/shortcut-kbd.tsx`），传 Electron accelerator 原文（如 `CmdOrCtrl+N`），由 `shared/shortcuts.ts` 的 `acceleratorParts()` 拆成修饰键符号 + 主键，中间以 `+` 连接——不要手写 `<kbd>`、不要预格式化成 "⌘N" 单串。tooltip 里（如收起侧边栏）、命令面板右侧都走它；tooltip 深底的适配样式 Kbd 已内建（`in-data-[slot=tooltip-content]:bg-background/20`）。
- **Dialog/AlertDialog 宽度覆盖的坑**：组件内部宽度类可能带变体前缀（AlertDialog 是 `data-[size=default]:sm:max-w-sm`），tailwind-merge 不认为它与 `max-w-xl` 冲突，变体规则会胜出——**AlertDialog 覆盖必须用 important（`max-w-xl!`）**；Dialog 是普通 `sm:max-w-sm`，`sm:max-w-2xl` 直接合并覆盖。
- **ContextMenu 行内右键菜单**：列表行的次级操作（执行/删除等）放右键菜单而非常驻按钮堆；菜单项 `text-xs` 对齐侧栏行字号，破坏性项用 `variant="destructive"`，删除一律先 AlertDialog 确认。
- **react-resizable-panels v4（shadcn Resizable）三个坑**（2026-12-28）：① 属性叫 `orientation`（不是 v3 的 `direction`）；② 尺寸约束**数字=像素、字符串=百分比**（`minSize="30"` 是 30%）；③ 手柄命中区要覆盖组件内的 `aria-[orientation=horizontal]:h-px`——普通 `h-1.5` 优先级不够，要写 `aria-[orientation=horizontal]:h-1.5`。数据表页数据 tab 的长值查看面板即此实现（表格 minSize 30% + 面板 default 25%/10–70%，拖拽调整高度；后续同页新增面板往同一 `PanelGroup` 加）。
- **与 Card 并列切换的 CodeBlock 描边要对齐 Card**：Card 是 `ring-1 ring-foreground/10 rounded-xl`（ring 不占布局），CodeBlock 默认 `border border-input rounded-lg`（真实 1px、占布局）——同位置页签切换会 1px 错位；给 CodeBlock 实例加 `border-0 ring-1 ring-foreground/10 rounded-xl` 对齐（见任务详情页任务脚本页签），不要反向改 ui 包的 Card。
- **数据表密度与键盘导航**（2026-12-30）：数据密集表（执行记录等）用 `Table density="compact"`（ui 包新增 prop，行高约 34px，macOS 数据表惯例）；可交互行列表挂方向键导航——容器上加 `onKeyDown={handleListKeyDown}`（`hooks/use-list-keyboard.ts`，↑/↓/Home/End 移动焦点、输入框焦点时不拦截），表格行用 roving tabindex（参照任务执行记录表：↑/↓ 移动、Enter 打开）。应用级快捷键（⌘N/⌘F/⌘K/⌘,）统一走主进程应用菜单 + `src/shared/shortcuts.ts` 映射 + `app:shortcut` IPC，不要 renderer 各自 bind；命令面板（`components/command-palette.tsx`，基于 shadcn `Command`/cmdk，ui 包 `command.tsx`——`CommandDialog` 已包 cmdk 根节点，Item 必须在 Context 内）是新入口的挂载点。
- **卡片/列表项的图标底座（2026-12-31）**：数据库卡片、实验产物卡片、日志列表行、各详情页信息卡统一「**图标方块 + 文案**」——图标放进 `size-9 rounded-lg bg-accent` 底座、图标 `size-5 text-foreground`（`size-8` + `size-4` 是紧凑列表行的档位，如日志列表），不要裸放一个 `text-muted-foreground` 小图标当装饰。文案结构：主行 `text-sm font-medium` + 原标识等宽小灰字 `font-mono text-xs text-muted-foreground`，次行描述 `text-xs text-muted-foreground` 单行截断（`truncate`）。
- **详情页顶部信息卡（2026-12-31）**：`Card className="gap-1 py-3"`，`CardContent flex items-center gap-4` 三段式——左图标底座；中 `min-w-0 flex-1`（标题 + 等宽标识 / 描述 `truncate`）；右 `flex shrink-0 items-center gap-5` 横向指标（**数值大 `text-lg font-semibold leading-none` + 单位小灰 `text-xs leading-none text-muted-foreground`**，容器 `tabular-nums`）。已用于表详情（行/列）、数据库详情（张表/大小）、任务详情（任务类别图标替换终端图标）。行数/列数等总量放这里，不要再在页面底部单挂一行「共 N 行」。
- **Canvas 节点画布（2026-12-31，`@holdwell/ui/components/canvas`）**：ui 包新增的无第三方图库节点编辑器组件——`Canvas`（拖背景平移、滚轮/捏合缩放、`fitView` / `fitViewOnResize`、`onConnect` 拖/键盘连线）+ `CanvasNode` / `CanvasEdge`（`type`: `default` | `animated` | `temporary`）/ `CanvasControls`（默认 bottom-start：放大/缩小/fit/锁）/ `CanvasPanel` / `CanvasToolbar`。底层用 `--canvas-x/--canvas-y/--canvas-zoom/--canvas-dir` 四个 CSS 变量驱动视图，节点样式复刻 Card（`CanvasNodeHeader/Title/Description/Action/Content/Footer`），`data-slot="canvas-*"` 便于量测；键盘可达（方向键平移、± 缩放、0 fit、Esc 取消选择/连线）。**连线流动点动画的 keyframes 在 desktop `main.css`**（`@keyframes canvas-edge-dot` + `@theme --animate-canvas-edge-dot`，2s linear infinite），`animated` 边 = `stroke-muted-foreground/60` 的细线 + 叠加一条 `stroke-primary stroke-8 [stroke-dasharray:0_2] [stroke-linecap:round]` 的流动点路径，`motion-reduce` 停动画。使用约定：异步数据要先等齐（如所有表结构就绪）再挂 `Canvas`，让节点高度稳定后 `fitView` 一次居中，否则异步撑高会被裁切；节点宽由调用方定（`w-60`），坐标按有向层次自行计算（引用方在左、被引用方在右）；字段级徽标（PK/FK）用 `rounded bg-muted px-1 text-[10px] text-muted-foreground`。当前消费者：数据库详情页「数据表与关系」。
- **图标语义与图标按钮（2026-12-31）**：实验日志统一 `BookTextIcon`（侧栏按钮 / 日志列表 / 空状态，替换旧 `ScrollTextIcon`）；空状态主操作按钮「记录日志」用 `PlusIcon`；消息中心的任务类消息（`task_result`/`task_schedule`）按任务类别取 `TASK_CATEGORY_ICON`（与侧栏任务行一致），取不到回退 `SquareTerminalIcon`。同步记录的「已推送到远程」图标用语义色 `text-success`、未推送 `text-muted-foreground`。纯图标按钮一律 `aria-label` + `title`（提供悬停提示），如打开数据目录、同步刷新、表节点上的 `ArrowUpRightIcon`（打开表）、长值面板的复制按钮（`CopyIcon ↔ CheckIcon` 切换，标签随状态变为「已复制/复制」）。同步记录的「已推送到远程」图标应为语义色 `text-success`、未推送 `text-muted-foreground`。

## 6. 文件与命名

- 渲染层文件名 kebab-case（`main-layout.tsx`）；组件名 PascalCase。
- 业务页面进 `features/<模块>/`，业务级组合组件进 `components/`，`layouts/` 只放布局。

## 7. WorkBuddy 对齐参考（本机实测，2026-12）

从 WorkBuddy 5.13.2（Electron 45）的构建产物提取，作为细节规范的对照基线；后续调细节优先按此表对齐。

| 维度     | WorkBuddy                                                         | HoldWell 现状                         | 结论                                            |
| -------- | ----------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------- |
| 窗口     | `titleBarStyle:'hidden'`，`trafficLightPosition:{x:16,y:15}`      | 同左，y:21                            | 一致；y 值使红绿灯在 56px 顶栏内垂直居中，保持  |
| 安全区   | `--wb-mac-traffic-light-safe-area:79px`，全局单变量推导           | `--mac-safe:79px`（`html.mac`）       | ✅ 已对齐                                       |
| 顶栏高度 | `--wb-titlebar-height:56px`                                       | `h-14`=56px                           | ✅ 一致                                         |
| 收起模式 | topbar `--collapsed` 变体，整栏收起                               | `collapsible="offcanvas"` 整体滑出    | ✅ 一致                                         |
| 字体栈   | `"PingFang SC", -apple-system, ...`（中文优先）                   | ✅ theme.css 已改为 PingFang SC 优先  | ✅ 已对齐                                       |
| 字号     | 12/13/14/16/18/20/24/28/32（UI 常用 13-14）                       | text-sm(14) 正文、text-xs(12) 辅助    | 保持 shadcn 档位                                |
| 间距     | `--wb-spacing-*`: 2/4/8/12/16/20/24/32/40/48/64                   | Tailwind 4 的倍数体系                 | 等价，保持                                      |
| 控件高度 | `--wb-size-control-*`: sm24/md32/lg40/xl48                        | icon-sm 32 / default 36               | 接近，保持                                      |
| 圆角     | xs2/sm4/md6/lg8/xl12/2xl16                                        | `--radius` 10px 体系（md6/lg10/xl14） | 保持 shadcn 体系                                |
| 暗色     | `html[data-theme=dark]` + 灰阶 palette（#fafafa↔#141414 等 5 级） | `.dark` class + shadcn oklch token    | 保持 `.dark`（shadcn 生态默认）                 |
| 品牌色   | green/teal 系（brand-9 `#009273`）                                | 未定（shadcn neutral 灰）             | 定品牌色时参考：主色 teal 系 + 5 级灰阶 palette |
| 图标     | 16px 线性 SVG                                                     | lucide `size-4`(16px)                 | ✅ 一致                                         |

要点提炼：WorkBuddy 的规范核心是"**一个常量 + calc 推导**"（安全区）、"**成对 token**"（每类尺寸给全档位），以及中文优先的字体栈。这三点已吸收；其余差异属实现风格，不强求一致。

### 交互细节（真实 UI 量测，2026-12-25，CDP 截图 + DOM 几何）

以下数字从运行中的 WorkBuddy 5.13.2 真实界面量测（非 CSS 推测），HoldWell 已按此对齐：

- **sidebar 顶部为两行**（此前"单行"的推断是错的）：
  - **行1（56px titlebar）**：图标按钮组**右对齐**（32×32、圆角 8px、间距 4px、右边距 10px），红绿灯区留空拖拽。WorkBuddy 三个按钮（收起/搜索/筛选）x=140/176/228；HoldWell 仅收起按钮，x≈213（同右缘）。
  - **行2（y=64 起）**：应用名 **14px/700、黑 90%**（x=24），**版本号 10px/400、黑 50% 紧贴名称正下方**（y=84），左内边距 24px。名称行右侧是"发现应用"下拉（HoldWell 暂无对应功能，未实现）。
- **内容区展开态只渲染拖拽带，不渲染 header 内容**：页面内容直接开始（WorkBuddy 首页如此）；仅在 sidebar 收起后出现主顶栏，且**只包含展开按钮**（不显示应用名），按钮左缘 = `calc(var(--mac-safe) + 16px)`（红绿灯右缘再留 16px+ 间距）。HoldWell：展开态渲染 56px 拖拽带（底部 `border-b` 分隔线），收起态渲染 header。
- **收起/展开按钮**：两处统一 lucide `SquarePaddingLeft` 图标；ghost + iconOnly。**只有收起按钮有 tooltip**（bottom + 快捷键提示 ⌘B）；展开按钮无 tooltip。`TooltipProvider` 全局 `delay=400`——hover 停留 400ms 才弹出，避免扫过即弹；新加 tooltip 一律走 Provider 延迟，不要单独设置。WorkBuddy 收起态把 actions 集群经 portal 移入主顶栏（`data-titlebar-entry="expand"`），另有 hover-peek 变体（未实现）；其图标是自绘 16px 实心面板 glyph（`SidebarToggleGlyph`），HoldWell 保持 lucide 体系。
- **收起动效**：`width` 收敛 + 右侧裁切（0.3s + standard easing），内容不滑过红绿灯。**教训：宽度过渡和内容钉位（`sidebar-inner` 绝对定位 + 定宽）必须是双向常驻规则，不能挂在收起态选择器上**——否则展开瞬间规则失效、内容回流重排，右对齐的图标会从红绿灯底下滑出来。配套：收起态隐藏 SidebarRail、切换时复位容器 scrollLeft（否则残留滚动会让内容左移越过红绿灯）。
- **内容区 header 标题不滑过红绿灯**（2026-12-30）：收起态 header 的展开按钮（`SidebarTrigger`）与二级 sidebar 标题左侧的同款按钮**常驻挂载**，展开态用 `w-0 opacity-0`（`transition-[width,opacity]`，与 sidebar 宽度同曲线）收窄淡出、`tabIndex={-1}` 退出焦点序——不要按状态卸载按钮：按钮瞬时消失会让标题先左跳（失去占位）再右滑，观感上从红绿灯下方钻出。header 自身 `pl-[calc(var(--mac-safe)+16px)] ↔ pl-4` 的 padding-left 过渡与 sidebar 宽度同曲线同步，标题全程单调右移（实测 rAF/定时采样 x 从 135 单调到 280，最低 135 > mac-safe 79）。
- **动效 token**：duration 档位 instant .1s / fast .15s / base .2s / gentle .3s / slow .4s，easing standard(=ease-in-out)/emphasized/decelerate——后续做动效时按此档位用 Tailwind 的 duration-_/ease-_。
- **层级**：topbar z-index 101，浮层 portal 在其上；HoldWell shadcn 体系 z-50 起步，保持。

## 8. 滚动条（2026-12-29，2026-12-30 修订）

目标是**滚动条零占宽**：内容从不溢出变为溢出时容器宽度不变（占宽滚动条会让内容瞬间变窄、布局抖动）。

- **走 Chromium overlay 滚动条，主进程强制开启**：`main/index.ts` 里 `app.commandLine.appendSwitch('enable-features', 'OverlayScrollbar:mode/overlay')`。特性在 macOS 默认开启，但 `mode` 默认 `device`（跟随系统设置）——用户系统设了「始终显示滚动条」（`AppleShowScrollBars=Always`）时是 classic、实测占 15px 槽宽；`mode/overlay` 强制 overlay（Chromium `ui/native_theme/features/native_theme_features.cc`），零占宽、滚动时浮现、自动隐藏、颜色随主题明暗（`nativeTheme.themeSource` 映射 `prefers-color-scheme`，切主题已走 `set_appearance`，无坑）。所有平台生效；改此开关需重启应用（electron-vite 不会热重启主进程）。
- **renderer 统一样式：只用标准 `scrollbar-color` / `scrollbar-width`，禁用 `::-webkit-scrollbar`**：`main.css` 的 `@layer base` 全局 `* { scrollbar-width: thin; scrollbar-color: var(--scrollbar-thumb) transparent }`。2026-12-30 复测：在 `OverlayScrollbar:mode/overlay` 下两者不触发 classic，overlay 探针 `offsetWidth - clientWidth` 仍为 0、溢出前后宽度稳定（早先"非 auto 即 classic"的结论只在未强制 overlay 时成立）；`::-webkit-scrollbar` 定尺寸仍会强制 classic（实测占 8px），继续禁用。滑块颜色 token 定义在 `theme.css`：`--scrollbar-thumb` 浅色 `oklch(0 0 0 / 18%)`、深色 `oklch(1 0 0 / 20%)`；`ScrollArea` 的 thumb 用同一个 `bg-scrollbar-thumb`，轨道 padding 1.5px 使 thumb 7px 与原生 thin（实测 7px）一致。
- **三种用法**：普通容器什么都不写（全局规则自动统一成浅色半透明 thin overlay）；要隐藏滚动条的容器加 `no-scrollbar`（main.css 的 `@utility`，`scrollbar-width: none`——utilities 层优先于 base 的 `*` 规则）；要常驻可见/自定义样式的滚动容器用 `ScrollArea`（Base UI，viewport 已隐藏原生滚动条、自定义滚动条 `position: absolute` 真 overlay，thumb 与原生共用 `--scrollbar-thumb` token）。
- **验证方式**：CDP 连 dev 应用（9223），对 `overflow: scroll` 探针元素量 `offsetWidth - clientWidth`，应为 0；再向容器注入超长内容对比溢出前后 `clientWidth` 应不变；另核对探针 `getComputedStyle().scrollbarColor` 解析到 `--scrollbar-thumb`。

## 9. macOS 桌面设计惯例对照（2026-12-30）

对照基线：Apple HIG（macOS）+ 一线 Mac 应用通用做法（Finder / Notes / Things / Linear / Raycast / WorkBuddy）。现状依据：dev 应用 CDP 截图与 DOM 量测 + 主进程代码走查。**本节差距（§9.2）已于 2026-12-30 全部落地**，表中记录各项的实现位置；§9.3 列出有意偏离，不照搬。

### 9.1 已对齐

- **窗口**：`titleBarStyle: 'hidden'` 保留红绿灯、`trafficLightPosition {16,21}` 在 56px 顶栏垂直居中；拖拽区只在顶栏、交互控件统一 `app-no-drag`、让位全从 `--mac-safe` 推导（§1）。
- **侧栏**：行高 32px / 圆角 8px / 字号 14px（实测）、图标 16px 线性；收起**按钮** tooltip 带 ⌘B 提示，⌘B 切换由 shadcn SidebarProvider 提供。
- **字体**：`-apple-system` + PingFang SC 中文优先、全局 antialiased；数字列 `tabular-nums` / 等宽（§4）。
- **明暗**：token 化明暗两套 + `nativeTheme.themeSource` 与系统同步、首帧前同步主题防闪烁、提供「跟随系统」（§3）。
- **滚动条**：overlay 零占宽 + 浅色半透明 thin，深浅两色统一（§8）。
- **控件**：按钮/输入 32px 高、8px 圆角（实测）；hover/active/disabled 齐全；键盘焦点走 `focus-visible` 环。
- **对话框**：销毁性操作前 AlertDialog 确认；按钮「取消左 / 确认右」；Esc 关闭、Enter 确认（Base UI）。
- **上下文菜单**：列表行、文件树、预览文本已有右键菜单（预览文本菜单带 ⌘C/⌘A 提示）。
- **系统集成**：菜单栏 template 图标随深浅色反色 + 托盘菜单；Dock 图标（dev 兜底）；点 Dock 图标唤回窗口（`app.activate`）；外链 `shell.openExternal`；打开文件夹/在 Finder 中显示走系统对话框与 `shell.showItemInFolder`。
- **标准编辑键**：Electron 默认应用菜单自带 Edit roles，输入框内 ⌘C/V/X/Z/A 可用（定制菜单时须保留）。

### 9.2 差距与落地（2026-12-30 全部完成）

| 维度          | 落地实现（2026-12-30）                                                                                                                                                                                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 应用菜单（P0）  | `main/menu.ts` 中文菜单（App/文件/编辑/显示/窗口/帮助），role 保留标准快捷键（⌘C/V/X/Z/A、⌘W、⌘M、⌃⌘F…）；「设置… ⌘,」的 accelerator 取自 `open_settings_window` 命令的 `shortcut` 字段（electron-kit `CommandDefinition` 新增可选 `shortcut`，`list_commands` 一并输出）；`app.setAboutPanelOptions` 配置关于面板；显示菜单含外观单选（随 `onAppearanceChange` 刷新勾选）、搜索/命令面板入口、dev 才有重新加载与开发者工具 |
| 文本右键菜单（P0） | `main/context-menu.ts` 给每个窗口挂 `webContents.on('context-menu')`：可编辑字段弹撤销/重做/剪切/复制/粘贴/全选，只读选区弹复制/全选；lab 预览的自定义 TextContextMenu 已删除（原生接管），行/文件树的自定义菜单不受影响；**新文本场景不要再自建复制菜单**，除非要在非选区放业务动作                                                          |
| 窗口状态（P0）  | `main/window-state.ts`：main / settings 两窗口把 normal bounds + 最大化持久化到 `userData/window-state.json`（写入节流 300ms、close 时落盘、`getNormalBounds` 防止最大化覆盖正常尺寸），恢复前校验窗口仍在可见显示器 workArea 内（外接屏拔掉不落屏外），最小尺寸保持 960×640 / 768×480                                                                                     |
| 系统通知 / Dock（P1） | `tasks.ts` 暴露 `setRunFinishedListener`；`index.ts` 在主窗口未聚焦时：任务完成/失败发系统 Notification（点击唤回主窗口并广播 `app:navigate` → 数据源 → 任务详情），失败累计 `app.dock.setBadge`，主窗口 focus 即清零；cancelled/interrupted 不通知                                                                                                       |
| color-scheme（P1） | theme.css：`:root { color-scheme: light }`、`.dark { color-scheme: dark }`，原生控件/插入符/拼写检查线随主题                                                                                                                                                                                                            |
| 系统强调色（P1）  | 采用方案 b：保留中性黑品牌色；文本选区 `::selection` 用 `color-mix(in oklab, var(--primary) 20%)`（main.css），随明暗主题。不读系统强调色（记录为选择）                                                                                                                                                                              |
| 数据密度 / 键盘（P1） | ui `Table` 新增 `density="compact"`（th h-9 / td py-1.5，实测行高 34px），任务执行记录表已应用；表格行 roving tabindex（↑/↓/Home/End 移动、Enter 打开）；列表方向键导航统一用 `hooks/use-list-keyboard.ts`，挂载点：MainLayout 的 SidebarContent（主/设置窗口 sidebar）、数据源二级 nav、lab 文件树——新列表容器照挂即可，输入框焦点时不拦截按键                                                              |
| 动效降级（P2）   | main.css 全局 `@media (prefers-reduced-motion: reduce)` 把动画/过渡收敛到 0.01ms（run-breathe/log-line-in 保留各自的静态退化）                                                                                                                                                                                                |
| 侧栏材质（P2）   | 主窗口纯色：不开 vibrancy，`backgroundColor: '#ffffff'`，一级侧栏 `bg-sidebar` 不透明（vibrancy 毛玻璃试过，透出壁纸观感偏深，2026-12-30 回退）；设置窗口同为纯色灰底                                                                                      |
| Dock / 关于（P2） | `app.dock.setMenu`：显示主窗口 / 新建数据任务 / 设置…；关于面板并入 P0 菜单条目                                                                                                                                                                                                                                                |
| 快捷入口（P2）   | 共享映射唯一来源 `src/shared/shortcuts.ts`（`APP_SHORTCUTS` + `formatAccelerator`）；⌘N 新建数据任务（文件菜单 → `app:shortcut` IPC → 数据源工作区打开提示词对话框）；⌘F 聚焦当前窗口的 `[data-search-input]`（无搜索框回退命令面板）；⌘K 命令面板（`components/command-palette.tsx`：导航/新建/外观/设置/打开任务，↑↓+Enter，renderer keydown 兜底 accelerator）——**新应用级快捷键一律加在 APP_SHORTCUTS 或命令 `shortcut` 字段，不要 renderer 单独 bind** |

### 9.3 有意偏离（保持现状，记录理由）

- **正文 14px**（HIG 系统正文 13pt）：对齐 WorkBuddy 与 shadcn 档位，中文 14px 更清晰（§4）。
- **圆角 10px 体系**（macOS 小控件 6px）：shadcn 设计语言全站统一（§3）。
- **确认对话框用中心 Dialog 而非 window sheet**：与 Linear / Raycast 一致；本应用无文档概念，单窗口工具型，sheet 收益低。
- **红点关窗 = 隐藏到托盘（不退出）**：常驻菜单栏 + MCP 后台服务的产品前提；点 Dock 图标/托盘可唤回，⌘Q 才退出（§1、主进程 `close` 拦截）。
- **下拉/选择用 Base UI 自定义弹层而非原生 NSMenu**：主题一致性与跨平台优先，Base UI 保证键盘可达。
