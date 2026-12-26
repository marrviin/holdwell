---
name: holdwell
description: HoldWell 桌面应用（本地金融数据工作台）的操作指南：经 MCP 浏览/查询本地 SQLite 数据库、运行与创建数据任务、维护库表中文元数据。当用户提到 holdwell、要通过 HoldWell 查数据/跑任务/建任务/管数据，或本会话已连接 holdwell MCP 工具时使用。
---

# HoldWell 操作指南

HoldWell 是本地金融数据工作台（Electron 桌面应用），通过 MCP（Streamable HTTP，仅绑 127.0.0.1）对外提供能力。所有功能收敛为「命令」：app 的 UI 与你手里的每个 holdwell MCP tool 共用同一 command 层，参数经 zod 校验，`readOnly` 标注只读性。

**分工原则**：单条命令的参数、返回结构、限制以各 tool description 为准，本 skill 不重复；这里讲的是 tool 描述承载不了的——能力地图、组合工作流、铁律与坑。动手前不确定有哪些能力时，先调 `list_commands` 看全集。

## 能力地图（4 组）

| 组 | 前缀 | 用途 |
|---|---|---|
| 数据源 | `db_*` | 浏览 `~/.holdwell/data/` 的 SQLite 库：库/表列表、表结构、只读 SQL、CSV 导出 |
| 元数据 | `meta_set_*` | 给库/表/列补中文名与口径说明（SQLite 无注释，口径存 `~/.holdwell/meta/` sidecar，UI 与 agent 都能读到） |
| 数据任务 | `task_*` | 触发/监控/停止任务脚本、运行历史与日志、agent 自助建任务 |
| 应用 | 无前缀 | 应用信息、设置窗口、外观、MCP 连接器（`list_connectors`/`configure_connector`）、技能分发（`list_skills`/`install_skill`） |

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

### 3. 建新任务（agent 自助 SOP）

1. `task_env_keys` 拿环境变量**键名**（值不下发，密钥不进你的上下文）；
2. `task_script_write` 写脚本到白名单目录 `~/.holdwell/tasks/scripts/`：bash 用 `$KEY`、python 用 `os.environ["KEY"]` 引用，缺键应显式非零退出便于取证；已存在同名脚本需 `overwrite: true`；
3. `task_create` 注册（`command` = 解释器如 `/bin/bash`，`args` = [脚本路径]；id 为 kebab-case，冲突报错不更新）；
4. `task_run` → `task_status`/`task_logs` 验证闭环。

注意：MCP **不开放任意命令执行**——只能触发注册表内的任务，"临时跑一段代码"应走建任务路径而不是绕路。

### 4. 维护口径（元数据）

发现库/表/列缺中文名或口径含糊时，用 `meta_set_table` / `meta_set_database` 补齐（逐列合并，传空字符串清除字段）——后续所有 agent 与 UI 都受益。查口径：`db_describe_table` 的 `columns[].description`。

## 铁律与坑

- **写库不走 SQL**：`db_*` 查询层只读是物理边界；数据写入走任务脚本（脚本内自行用 sqlite3/管道写库）。
- 破坏性操作都有备份：库删除移入 `~/.holdwell/data/.trash/`、技能卸载/覆盖移入 `~/.claude/skills/.trash/`，不物理删除，可手动找回。
- token 存于 `~/Library/Application Support/@holdwell/desktop/mcp-server.json`，不要打印或外传；server 只绑 127.0.0.1，不要把端口暴露到公网。
- app 未运行则 MCP 不可达（401/连接拒绝时先确认 app 在跑）；MCP 配置可经 `configure_connector` 自动写入 Claude Code（写前自动备份）。
- 领域口径（A 股两库分层、限速、表结构、数据坑）在 sibling skill `ashare-data-pipeline`，执行层 SOP 在 `ashare-data-tasks`；本 skill 只管 app 操作层，两者冲突时以领域 skill 为准。

## 安装与更新

本技能由 app 分发：设置窗口「技能」页安装，或 agent 经 `install_skill` 装到 `~/.claude/skills/holdwell/`。更新 = 重跑 `install_skill`（整目录覆盖，旧版自动进 `.trash/`）。`reveal_skill_dir` 可在 Finder 打开源目录直接查看内容。
