# MCP：让外部 agent 控制 HoldWell

HoldWell 在主进程内嵌了一个 localhost 的 MCP（Streamable HTTP）server：**所有功能收敛为命令（command 层），renderer UI 与外部 agent 共用同一入口**。

## 连接方式

- 端点：`http://127.0.0.1:14200/mcp`（端口被占时自动 +1 顺延，实际端口回写到 token 文件）
- 鉴权：`Authorization: Bearer <token>`，token 首次启动自动生成，存于应用 userData：

```
~/Library/Application Support/@holdwell/desktop/mcp-server.json
```

重置 token：删除该文件并重启 app。

Claude Code 接入示例：

```bash
claude mcp add --transport http holdwell http://127.0.0.1:14200/mcp --header "Authorization: Bearer <token>"
```

裸协议验证（initialize / tools/call）：

```bash
TOKEN=$(python3 -c "import json;print(json.load(open('$HOME/Library/Application Support/@holdwell/desktop/mcp-server.json'))['token'])")
curl -s -X POST http://127.0.0.1:14200/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_app_info","arguments":{}}}'
```

## 新增一个可被 agent 控制的功能

在 `packages/desktop/src/main/commands.ts` 注册命令，即自动成为 MCP tool：

```ts
registry.register({
  name: "run_screening", // snake_case，即 MCP tool 名
  description: "给 agent 看的功能说明，写清楚口径",
  inputSchema: z.object({ date: z.string() }), // zod schema，自动校验参数
  readOnly: true, // 只读命令带 readOnlyHint 注解
  handler: (input) => {
    /* 业务逻辑 */
  },
});
```

renderer 侧调用同一命令：preload 暴露了通用 `window.holdwell.dispatch(name, input)`，走 IPC `commands:dispatch`，与 MCP tool 同一 command 层。

## 当前命令

| 命令                     | readOnly | 说明                                                                                                                                                                                       |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `get_app_info`           | ✅       | 应用版本、运行环境、运行时长                                                                                                                                                               |
| `list_commands`          | ✅       | 列出全部已注册命令                                                                                                                                                                         |
| `set_window_title`       | ❌       | 设置主窗口标题（写操作演示）                                                                                                                                                               |
| `show_main_window`       | ✅       | 唤回隐藏在托盘的主窗口                                                                                                                                                                     |
| `copy_mcp_server_config` | ✅       | 复制 MCP server 连接配置片段（JSON 含 token）到系统剪贴板，供任意 MCP 客户端手动粘贴  |
| `open_settings_window`   | ✅       | 打开（或聚焦）设置窗口；可选 section 直达分类（general/appearance/skills/connectors）                                                                                                        |
| `get_appearance`         | ✅       | 获取外观：theme 用户选择（light/dark/system）+ effective 实际生效明暗                                                                                                                       |
| `set_appearance`         | ❌       | 设置主题风格（light/dark/system），持久化到 userData/appearance.json，经 nativeTheme 即时应用到所有窗口                                                                                     |
| `list_connectors`        | ✅       | 列出可自动配置 MCP 的 agent 连接器及状态（token 脱敏）                                                                                                                                     |
| `configure_connector`    | ❌       | 写入（`enabled: true`，默认）或移除（`enabled: false`）HoldWell MCP 配置（含鉴权 token）；当前支持 `claude_code`（写 `~/.claude.json` 的 `mcpServers`，写前自动备份为 `.holdwell-backup`） |
| `list_skills`            | ✅       | 列出可为 agent 安装的 HoldWell 内置技能及各 agent 安装状态（技能目录、是否已安装、内置技能源路径）。安装用 `install_skill`                                                                  |
| `install_skill`          | ❌       | 把内置技能目录（含 SKILL.md）复制到指定 agent 技能目录（claude_code → `~/.claude/skills/holdwell/`）；整目录覆盖，已有安装先移入 `~/.claude/skills/.trash/` 备份；可重复调用更新技能          |
| `uninstall_skill`        | ❌       | 从 agent 技能目录移除 HoldWell 技能：整目录移入 `~/.claude/skills/.trash/`（不物理删除，可找回）；未安装时幂等返回 `removed=false`                                                          |
| `reveal_skill_dir`       | ❌       | 在 Finder 中打开内置技能源目录（打包后为应用 resources 内的 skills/holdwell），可直接查看/编辑技能内容                                                                                      |
| `set_mcp_server_running` | ❌       | 启动或停止 MCP server；停止后外部 agent 断连，设置页连接器面板可再开启                                                                                                                     |
| `db_list_databases`         | ✅       | 列出 ~/.holdwell/data/ 下的 SQLite 数据库（与 ashare 数据管道共用目录，名称/大小/表数量/创建日期），并附库的中文名/描述（`title`/`description`，来自 `~/.holdwell/meta/<db>.json` 顶层）          |
| `db_create_database`        | ❌       | 新建空数据库（名称仅限字母数字下划线中划线，重名报错）                                                                                                                                      |
| `db_delete_database`        | ❌       | 删除数据库：文件移入 `~/.holdwell/data/.trash/`（加时间戳防覆盖），可手动找回                                                                                                                 |
| `db_list_tables`            | ✅       | 列出指定库的全部用户表及行数，并附中文名/描述（`title` / `description`，来自 `~/.holdwell/meta/<db>.json`）。带缓存：库文件未变直接回缓存；变了先回旧值并后台重数（新值经事件推送 UI） |
| `db_describe_table`         | ✅       | 表结构：列（含列中文名 `title` 与口径说明 `description`）、索引、建表 DDL、总行数，附表的中文名/描述                                                                                                                            |
| `meta_set_table`         | ❌       | 设置表的中文名称（`title`）、中文描述（`description`）与逐列元数据（`columns`：列名→说明，或 `{ title, description }`；逐列合并，传空字符串即清除对应字段），写入 `~/.holdwell/meta/<database>.json` 的 `tables`；表级 `title`/`description` 传空字符串清除 |
| `meta_set_database`      | ❌       | 设置数据库的中文名称与描述，写入 `~/.holdwell/meta/<database>.json` 顶层；字段传空字符串清除                                                                                                              |
| `db_query_table`            | ✅       | 分页读取表数据（offset/limit 上限 500，单列排序）；表名列名经白名单校验。自由查询用 `db_execute_sql`                                                                                            |
| `db_execute_sql`            | ✅       | 在指定库上执行只读 SQL：仅单条 `SELECT`/`WITH`/`VALUES`/`PRAGMA`，连接层只读（写入被数据库物理拒绝），结果默认 200 行、上限 1000（`truncated` 标记），可查视图                                    |
| `db_export_table_csv`       | ❌       | 整表流式导出 CSV 到 userData/exports/，返回文件路径与行数                                                                                                                                    |
| `task_list`              | ✅       | 列出全部数据任务（id/名称/命令参数/超时/启用/running）+ 定时配置（schedule/scheduleEnabled/nextRunAt）+ 最近一次运行摘要                                                                                                                     |
| `task_run`               | ❌       | 按任务 id 触发执行，立即返回 `{ runId, alreadyRunning }`；单飞（运行中返回现有 runId）；只能触发注册表内任务，不开放任意命令执行                                                              |
| `task_status`            | ✅       | 运行详情 + 结构化进度：传 `runId` 查指定运行，传 `id` 查最近一次；status/progressDone/progressTotal/progressNote/起止/退出码/err                                                               |
| `task_stop`              | ❌       | 停止运行中任务：杀进程组（SIGTERM 3s 宽限后 SIGKILL），记录置 cancelled                                                                                                                      |
| `task_logs`              | ✅       | 读指定运行日志尾部 N 行（默认 200 上限 2000），失败取证用                                                                                                                                    |
| `task_history`           | ✅       | 任务运行历史（默认 20 条上限 100，倒序）                                                                                                                                                     |
| `task_heatmap`           | ✅       | 任务近 N 天（默认 91 上限 365）每日执行聚合（本地日粒度）：`[{date, total, ok, fail, stopped}]`，缺数据补零；热力图/统计用                                                                                     |
| `task_script`            | ✅       | 读任务引用的脚本文件内容（解释器+首参文件 / 命令本身即脚本）；返回 path/language/content/truncated，内联 -c 无脚本时 path=null                                                              |
| `task_reveal_script`     | ❌       | 在 Finder 打开任务脚本所在目录并选中脚本文件（shell.showItemInFolder）；无独立脚本文件时报错                                                                                                |
| `task_env_list`          | ✅       | 读数据任务环境变量配置 `{ vars: [{key,value}] }`（执行脚本时注入子进程 env）                                                                                                                  |
| `task_env_set`           | ❌       | 整体替换环境变量配置并持久化（userData/task-env.json）；键名须匹配 `[A-Za-z_][A-Za-z0-9_]*` 且不可重复，返回保存后的 `{ vars }`                                                                |
| `task_env_keys`          | ✅       | 只返回环境变量键名 `{ keys }`（不含值）；agent 写脚本据此引用（bash `$KEY` / python `os.environ["KEY"]`）                                                                                       |
| `task_script_write`      | ❌       | 写任务脚本（文件名仅字母数字._-；已存在需 overwrite）。推荐带 `taskId` 写入任务工作区 `~/.holdwell/tasks/<taskId>/scripts/`（task_create 默认 cwd 随之指向工作区，删任务整体回收）；省略则写旧扁平目录。返回 `{ path, envKeys }`                                                                              |
| `task_create`            | ❌       | 注册新任务（id 小写字母数字连字符、冲突报错）；command+args 指向解释器与脚本；可选 schedule 一步配好定时；返回任务摘要 + `envKeys`                                                                                          |
| `task_schedule_set`      | ❌       | 设置/清除定时执行：interval（everyMinutes ≥1）/ daily（HH:mm）/ weekly（days 0=周日…6=周六 + HH:mm），本地时间；schedule=null 清除、省略仅切 enabled。运行期间到点自动触发（等同 task_run 单飞），退出期间错过启动后补跑一次（catchUp=false 关）；返回 `{ schedule, scheduleEnabled, nextRunAt }` |
| `lab_get_dir`            | ✅       | 获取实验项目列表与激活项目：projects 各含 id/name/dir/exists（exists=false 目录被外部删除）/dataDir（项目数据目录 ~/.holdwell/lab/<项目名>/，可按项目存内容）；activeId 为 null 表示无激活项目                                                                   |
| `lab_pick_dir`           | ❌       | 打开系统目录选择对话框（macOS 可直接新建文件夹）供用户选择/创建实验文件夹，选中后作为一个实验项目加入列表并激活（同目录已存在则仅切换激活）；取消时状态不变。须由用户在 UI 触发（会弹模态对话框）                  |
| `lab_set_active`         | ❌       | 切换激活的实验项目：后续 lab_list_dir / lab_list_artifacts / lab_open_file 默认作用于该项目                                                                                                    |
| `lab_list_dir`           | ✅       | 列出实验项目目录（或子目录 path）下的文件与文件夹：名称/相对路径/类型/大小/修改时间/starred；目录在前，同类中加星在前按名排序。默认作用于激活项目（projectId 可指定），未添加项目或路径越界报错                                          |
| `lab_list_artifacts`     | ✅       | 递归扫描实验项目收集产物（markdown/html/image/video，按扩展名分类）：名称/相对路径/分组/大小/修改时间/starred；加星的在前，其余修改时间倒序；跳过隐藏项与 node_modules 等，深度 6、上限 2000（truncated 标记）。默认激活项目（projectId 可指定） |
| `lab_open_file`          | ❌       | 用系统默认应用打开实验项目内产物文件（path 相对路径，越界报错，仅限文件）；默认激活项目（projectId 可指定）                                                                                      |
| `lab_read_file`          | ✅       | 读取项目内文件供预览：文本返回 utf8（上限 40 万字符，truncated 标记），二进制返回 base64 + MIME（上限 20MB）；越界报错、仅限文件；默认激活项目（projectId 可指定）                                |
| `lab_reveal_file`        | ❌       | 在 Finder 中显示项目内文件/目录并选中（path 相对路径，越界/不存在报错）；默认激活项目（projectId 可指定）                                                                                          |
| `lab_star_file`          | ❌       | 给项目内文件/目录加/取消星标（path 相对路径；starred 缺省为切换）；星标按项目持久化，lab_list_dir / lab_list_artifacts 条目带 starred 且加星的排在前面                                                              |
| `lab_write_log`          | ❌       | 记录/更新一篇实验日志（markdown 正文）。存储：项目数据目录 `logs/<日志id>/log.md`，每篇一个文件夹，图片等资源与正文同目录存放（正文里直接写文件名引用）。按日汇总改动/任务/产物成结构化日志；同日已有日志先 lab_list_logs 找到传 logId 更新。title 必填、date 为实验日期 YYYY-MM-DD（缺省今天）                                      |
| `lab_list_logs`          | ✅       | 列出项目实验日志：id/标题/实验日期/时间戳，按日期倒序；正文用 lab_read_log 读                                                                                                                 |
| `lab_read_log`           | ✅       | 读取一篇实验日志：元数据（标题/实验日期/时间戳）+ markdown 正文；正文引用的图片由日志面板自动从文章目录加载（相对文件名直接可显示）                                                                                                                               |
| `dash_list`              | ✅       | 列出仪表盘全部观测卡片：标题/口径/布局参数（colSpan/height）/库与 SQL/display/自定义 template/刷新间隔；建卡前先看现有布局避免同义卡                                                                              |
| `dash_create`            | ❌       | 创建观测卡片：一条只读 SQL 供数的常驻展示，渲染为 HTML 模板+数据注入——传 `template` 自定义展示（`{{#rows}}` 遍历行、`{{列名}}` 取值、sandbox 沙箱无脚本），否则用内置形态 metric=首行首列大数字 / table=明细 / line\|bar=首两列单系列图；建卡即校验 SQL 白名单与库存在；id 可选不传自动生成。卡片存查询定义，数据现查、改库自动反映 |
| `dash_update`            | ❌       | 按 id 更新卡片任意字段（含 `template`，传空串回退内置形态）；可选 `beforeId` 重排（插到该卡之前，null = 移到末尾）                                                                                                                |
| `dash_delete`            | ❌       | 按 id 删除观测卡片                                                                                                                                                                          |
| `dash_template_doc`      | ❌       | 把渲染好的模板 HTML 放入内置模板文档服务（内存 LRU 200），返回可作卡片 iframe src 的 `holdwell-template://` URL；模板卡含脚本时走此通道（srcdoc 继承宿主 CSP 会拦脚本）。响应 CSP：脚本/样式放行、网络请求全禁 |
| `message_list`           | ✅       | 列出消息中心通知（最新在前）：id/kind/level/title/body/link/createdAt/readAt，返回 `{ items, unreadCount }`；可按 kind、unreadOnly 筛选，limit 默认 50 上限 200，beforeId 翻页。消息只由主进程事件产生（任务结果等），agent 不能写入 |
| `message_update`         | ❌       | 更新消息状态：`mark_read`（id 或 ids）/ `mark_all_read` / `delete`（id）/ `clear_read`（清空已读）；返回 `{ unreadCount }`（clear_read 另含 removed） |

## 设计约定

- **tool 映射语义级功能**（`run_screening`），不映射 UI 控件粒度；返回结构化 JSON。
- **tool 总数控制在二三十个以内**，多了 agent 选择准确率下降；描述首句统一「[领域] 动作：…」格式。
- **命名按模块前缀分组**：任务 `task_*`、数据源 `db_*`、元数据 `meta_set_*`；应用/外观/MCP 连接器数量少未加前缀。新模块一律带前缀。
- **破坏性命令**（readOnly: false）在 handler 内保留确认交互或提供 `dry_run` 参数。
- 鉴权失败一律 401；参数不合法返回 MCP `-32602`；命令抛错返回 `isError: true`。
- 只绑 `127.0.0.1`，开启 DNS rebinding 保护；不要把端口暴露到公网，远程控制需另加网关。

## 实现位置

- `packages/electron-kit`（业务无关基建）：command registry、MCP HTTP server、token 存储
- `packages/desktop/src/main/commands.ts`（业务命令注册处）
- 数据源库/表元数据 sidecar：`~/.holdwell/meta/<database>.json`，由 `packages/desktop/src/main/table-meta.ts` 读写；SQLite 没有注释能力，元数据放库外，raw/clean 重建不受影响。结构：`{ title?, description?, tables: { 表名: { title?, description?, columns? } } }`（兼容旧格式：顶层直接是表名映射）；种子在 ashare skill 的 `references/table-meta/`，换机时复制过来
- SQL 安全边界在连接层：所有查询走 `readOnly: true` 的 SQLite 连接（`node:sqlite`），写入被物理拒绝；语句级仅放行单条 SELECT/WITH/VALUES/PRAGMA，非 PRAGMA 统一包一层 LIMIT 截断。管道写库与查询互不干扰（busy_timeout 5s）
