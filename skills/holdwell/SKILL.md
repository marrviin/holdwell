---
name: holdwell
description: HoldWell 桌面应用（本地金融数据工作台）的操作指南：经 MCP 浏览/查询本地 SQLite 数据库、运行与创建数据任务、维护库表中文元数据、浏览实验项目与产物。当用户提到 holdwell、要通过 HoldWell 查数据/跑任务/建任务/管数据/看实验产物，或本会话已连接 holdwell MCP 工具时使用。
---

# HoldWell 操作指南

HoldWell 是本地金融数据工作台（Electron 桌面应用），通过 MCP（Streamable HTTP，仅绑 127.0.0.1）对外提供能力。所有功能收敛为「命令」：app 的 UI 与你手里的每个 holdwell MCP tool 共用同一 command 层，参数经 zod 校验，`readOnly` 标注只读性。

**分工原则**：单条命令的参数、返回结构、限制以各 tool description 为准，本 skill 不重复；这里讲的是 tool 描述承载不了的——能力地图、组合工作流、铁律与坑。动手前不确定有哪些能力时，先调 `list_commands` 看全集。

## 能力地图（6 组）

| 组       | 前缀         | 用途                                                                                                                       |
| -------- | ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 数据源   | `db_*`       | 浏览 `~/.holdwell/data/` 的 SQLite 库：库/表列表、表结构、只读 SQL、CSV 导出                                               |
| 元数据   | `meta_set_*` | 给库/表/列补中文名与口径说明（SQLite 无注释，口径存 `~/.holdwell/meta/` sidecar，UI 与 agent 都能读到）                    |
| 数据任务 | `task_*`     | 触发/监控/停止任务脚本、运行历史与日志、agent 自助建任务                                                                   |
| 仪表盘   | `dash_*`     | 观测卡片的增删改查：把一条只读 SQL 固化为用户看板上的常驻卡片（瀑布流布局，宽度占列数、高度自定义）                        |
| 实验室   | `lab_*`      | 用户自选的实验项目文件夹：浏览目录树、收集产物（markdown/html/图片/视频）、读取文件、在系统里打开或 Finder 显示            |
| 应用     | 无前缀       | 应用信息、设置窗口、外观、MCP 连接器（`list_connectors`/`configure_connector`）、技能分发（`list_skills`/`install_skill`） |

## 典型工作流

### 1. 查数据

`db_list_databases` → `db_describe_table`（先读列中文名与口径 description，别只看列名猜语义）→ `db_execute_sql`。

- 查询连接层物理只读：仅单条 `SELECT`/`WITH`/`VALUES`/`PRAGMA`，其余一律被拒绝；结果默认 200 行、上限 1000（`truncated` 标记）。
- 整表取数用 `db_export_table_csv`（流式落盘 userData/exports/，返回路径），别用 SQL 硬拉千万行。
- `db_list_tables` 带缓存；外部改动库文件后以重新查询为准。

### 2. 跑数据任务

`task_list` → `task_run {id}`（立即返回 runId，不阻塞）→ `task_status` 轮询结构化进度（progressDone/progressTotal/progressNote）→ 失败时 `task_logs {runId}` 取证。

- 任务单飞：运行中再触发返回现有 runId（`alreadyRunning: true`），不要重复触发。
- 长任务不要空转等待，按 `task_status` 的进度判断节奏。
- 定时执行：`task_schedule_set { id, schedule }` 配置（interval：everyMinutes≥1 / daily：at "HH:mm" / weekly：days 0=周日…6=周六 + at，本地时间）；schedule=null 清除，省略 schedule 仅切 enabled。到点由 app 自动触发（等同 task_run，单飞）；应用退出期间不执行，重启后错过的补跑一次（schedule 里 `catchUp: false` 可关）。

### 3. 建新任务（agent 自助 SOP）

1. `task_env_keys` 拿环境变量**键名**（值不下发，密钥不进你的上下文）；
2. `task_script_write { taskId, name, content }` 写脚本到任务工作区 `~/.holdwell/tasks/<taskId>/scripts/`（taskId 必传以获得隔离工作区：cwd 默认指向它、临时文件不冲突、删任务整体回收；task_create 未指定 cwd 时自动沿用）：bash 用 `$KEY`、python 用 `os.environ["KEY"]` 引用，缺键应显式非零退出便于取证；已存在同名脚本需 `overwrite: true`；**输出规范见下方「让任务"可被可视化"的输出规范」**；
3. `task_create` 注册（`command` = 解释器如 `/bin/bash`，`args` = [脚本路径]；id 为 kebab-case，冲突报错不更新）；
4. `task_run` → `task_status`/`task_logs` 验证闭环；
5. 脚本若新建了表，用 `meta_set_table` 补齐表与逐列的中文名/口径（见「建表与维护口径」），再汇报完成。

注意：MCP **不开放任意命令执行**——只能触发注册表内的任务，"临时跑一段代码"应走建任务路径而不是绕路。

#### 让任务"可被可视化"的输出规范

执行对话框按**日志行的时间戳按秒统计活动**（活动卡）并解析**进度行**（分段进度条），脚本输出直接决定可视化效果：

1. **进度行**：每处理一个条目，向 stdout 输出一行 `[progress] done=<已完成> total=<总数> note=<摘要>`（note 可省略，单行、勿多行拼 JSON）。有进度行 → 进度条为确定态并显示 `done/total`；没有 → 只能显示扫描动画。
2. **活动行**：除进度行外，每个条目至少再输出一行结果日志（如 `已入库跳过 https://...` 或条目标题）。活动卡按秒点亮格子——逐条输出 → 均匀点亮；攒到最后一次性 echo 全部 → 全部挤在 1 秒内，前面全是灰格。
3. **不要自己打时间戳**：runner 会给日志文件逐行加时间戳并做语义着色（`[progress]` 高亮、含 error/fail 标红），脚本输出纯内容即可。
4. **缓冲**：runner 已注入 `PYTHONUNBUFFERED=1`，python `print` 无需手动 flush；bash `echo` 天然逐行。
5. **收尾**：结束前输出一行人类可读总结（如 `完成：新入库 5 篇 / 共 10 篇`），它是运行历史与日志里最醒目的一行。

### 4. 建表与维护口径（元数据）

- **建表必配口径**：新建表（任务脚本里 CREATE TABLE，或任何方式建的表）算完成前，必须用 `meta_set_table` 为表写中文名 title 与描述 description，并**逐列补齐中文列名 title 与口径 description**——列名是英文的，UI 表头与后续 agent 全靠这份元数据读懂语义；漏了列的 title 视为建表未完成。
- 发现库/表/列缺中文名或口径含糊时，同样用 `meta_set_table` / `meta_set_database` 补齐（逐列合并，传空字符串清除字段）。
- 查口径：`db_describe_table` 的 `columns[].title` / `columns[].description`。

### 5. 建观测卡片（仪表盘）

用户想"长期盯着某个数"时，把查询固化成仪表盘卡片：`dash_list` 看现有布局（避免同义卡）→ `db_describe_table` 读口径 → 写好聚合 SQL → `dash_create` → `dash_list` 验证。

- **卡片存查询定义不是数据快照**：SQL 现查现渲染，库更新卡片自动反映；把过滤/聚合/排序都写进单条 SELECT（仅 SELECT/WITH，建卡即校验）。
- **展示 = HTML 模板 + 数据注入**：默认内置形态 `display`（metric/table/line/bar）；要自定义展示就传 `template`（自包含 HTML 模板，优先于 display）——`{{#rows}}…{{/rows}}` 遍历行、块内 `{{列名}}` 取行值（默认 HTML 转义，`{{{列名}}}` 原样）、块外取首行，特殊变量 `rowCount` / `_first`（首行首列）。
- **模板写作约束**（违反不报错，但渲染出来会有问题，建卡前自查）：
  - **颜色只用注入的主题变量，禁止硬编码**：模板渲染进 iframe，变量值按渲染时的生效主题注入——`--foreground` / `--background` / `--muted` / `--muted-foreground` / `--border` / `--primary` / `--primary-foreground` / `--accent` / `--card` / `--card-foreground`。硬编码颜色在另一个主题下不可读；也别用 `prefers-color-scheme`（iframe 里反映的是操作系统主题，不是 app 选的主题）。
  - **自包含，无外部资源**：沙箱禁网络请求，外链 CSS/JS/图片/字体全部加载不出来；样式写内联 `<style>`，图标用 Unicode 或内联 SVG。
  - **溢出自理**：模板渲染进固定高度（height px）的 iframe，内容超高会被裁切而非撑开卡片；长文本/多列表用 line-clamp 或 `overflow:hidden` 处理。
  - **脚本守则**：脚本可含 `<script>`（卡片 header 会显示脚本徽标），在隔离沙箱执行——拿不到宿主与数据、发不了网络请求，适合计算/格式化/自绘 SVG；避免死循环与长循环（会冻住窗口）。
  - **能不写模板就不写**：metric/table/line/bar 能表达的别用模板；模板留给内置形态表达不了的排版。
- **排版口径**：指标卡 `display=metric`（取首行首列渲染大数字，colSpan 1 / height 160）；趋势/柱状 `line|bar`（首列为 x 轴、次列为值，2 / 280）；明细表 `table`（3-4 / 360+）。colSpan 1-4，height 160-800。
- **改卡与排序**：`dash_update` 改任意字段（含 `template`，传空串回退内置形态）；`beforeId` 重排（插到某卡之前，null = 移到末尾）。用户在 UI 可拖拽或右键卡片做同样的事，两边即时同步。

### 6. 浏览实验项目与产物（实验室）

实验室是用户自选的实验文件夹集合（存 `~/.holdwell/lab.json`），每个文件夹是一个"项目"，UI 里当文件树/产物板看，agent 经 `lab_*` 工具读同一份内容。典型流程：`lab_get_dir` 拿项目列表与激活项目 → `lab_list_artifacts` 收集产物（按 md/html/image/video 分组、修改时间倒序）→ `lab_read_file` 读具体文件 → `lab_open_file` 用系统默认应用打开、`lab_reveal_file` 在 Finder 显示，让用户直接看到。

- **没有项目时不要自己造路径**：`activeId` 为 null 说明用户还没添加项目；添加只能经 `lab_pick_dir`，它会弹系统模态对话框，必须由用户在 UI 里触发，agent 调它会卡住交互。提示用户在 UI 添加后再继续。
- **路径全部相对项目根、防越界**：`lab_list_dir` / `lab_read_file` / `lab_open_file` 的 `path` 是 `/` 分隔的相对路径，越出项目目录直接报错；工具默认作用于激活项目，跨项目操作显式传 `projectId`，或先用 `lab_set_active` 切换（切换会影响后续所有 lab 工具的默认行为）。
- **读大文件注意上限**：文本上限 40 万字符、二进制上限 20MB，超限有 `truncated` 标记；图片/视频走 base64 + MIME，读图前先看 `lab_list_artifacts` 的 size，太大的让用户用 `lab_open_file` 自己看。
- **`previewOrigin` 不要外传**：`lab_get_dir` 回包里的 `previewOrigin` 是 app 内渲染媒体用的带 token 本地基址（127.0.0.1，仅本次启动有效），agent 不需要用它，不要打印或转发。
- **只读窗口**：`lab_*` 没有写入/删除/重命名工具，这是刻意边界——agent 要产出文件进实验目录，走任务脚本写盘（见「建新任务」），或让用户手动放入。`exists=false` 的项目目录已被外部删除，需用户在 UI 重新添加。

## 铁律与坑

- **写库不走 SQL**：`db_*` 查询层只读是物理边界；数据写入走任务脚本（脚本内自行用 sqlite3/管道写库）。仪表盘卡片同理——卡片 SQL 只读，展示层借它写不了库。
- 破坏性操作都有备份：库删除移入 `~/.holdwell/data/.trash/`、技能卸载/覆盖移入 `~/.claude/skills/.trash/`，不物理删除，可手动找回。
- token 存于 `~/Library/Application Support/@holdwell/desktop/mcp-server.json`，不要打印或外传；server 只绑 127.0.0.1，不要把端口暴露到公网。
- app 未运行则 MCP 不可达（401/连接拒绝时先确认 app 在跑）；MCP 配置可经 `configure_connector` 自动写入 Claude Code（写前自动备份）。

## 安装与更新

本技能由 app 分发：设置窗口「技能」页安装，或 agent 经 `install_skill` 装到 `~/.claude/skills/holdwell/`。更新 = 重跑 `install_skill`（整目录覆盖，旧版自动进 `.trash/`）。`reveal_skill_dir` 可在 Finder 打开源目录直接查看内容。
