# 数据任务（Task Runner）设计

app 做任务脚本的维护管理与稳定执行，agent 经 MCP 按任务 id 调用与检查。系统不预置任何任务——任务均由用户或 agent 按下方 SOP 创建（首个闭环验证即由 agent 自助建的采集任务完成）。

## 命名分层

引擎层保持通用命名（`task` / `task_run` 表、`task_*` 命令、`tasks.ts`、`~/.holdwell/tasks/`），**不改成 `data_task`**——执行器（单飞/进度/日志/超时/停止/恢复）与领域无关，改名反而把通用引擎锁死在数据域。领域区分放在两处：

- **`task.category` 字段**：`data`=数据任务；后续形态（策略回测、筛选等）用新类别，复用同一引擎与命令，无需新表新命令。
- **UI 分组**：侧栏按 category 分组渲染，标题映射在 `features/tasks/types.ts` 的 `TASK_CATEGORY_LABEL`（`data`→「数据任务」）。

任务 id 自带领域语义（如 `ashare-daily`、`aibase-news-fetch`），MCP 按 id 调用，天然区分。

## 分工

- **app（执行平台）**：任务注册表、进程执行器（单飞/进度/日志/超时/停止/退出清理/崩溃恢复）、运行历史、UI 控制台。
- **agent（操作员）**：经 MCP `task_*` 命令触发与检查；排障、改脚本仍走代码工作流。
- **脚本（执行引擎）**：app 只引用不复制；agent 经 `task_script_write` 写入用户空间 `~/.holdwell/tasks/scripts/`。

## 目录与库表

```
~/.holdwell/tasks/
  tasks.db              # 任务系统状态库（注册表 + 运行历史），WAL
  scripts/              # 任务脚本（agent 经 task_script_write 写入）
  logs/run-<id>.log     # 每次运行一个日志文件
```

```sql
CREATE TABLE task(
  id TEXT PRIMARY KEY,          -- kebab-case，如 ashare-daily
  name TEXT NOT NULL,           -- 中文名（UI 显示）
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'data',  -- 类别：data=数据任务，新形态加类别
  command TEXT NOT NULL,        -- 可执行文件，如 /bin/bash
  args TEXT NOT NULL DEFAULT '[]',  -- JSON 数组
  cwd TEXT,                     -- 缺省 ~/.holdwell/tasks
  timeout_secs INTEGER NOT NULL DEFAULT 3600,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE task_run(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL,         -- running / ok / fail / cancelled / interrupted
  started_at TEXT NOT NULL, finished_at TEXT,
  exit_code INTEGER, pid INTEGER, log_path TEXT,
  progress_done INTEGER NOT NULL DEFAULT 0,
  progress_total INTEGER NOT NULL DEFAULT 0,
  progress_note TEXT, err TEXT
);
CREATE INDEX idx_task_run_task ON task_run(task_id, id DESC);
```

tasks.db 很小（注册表 + 历史），主进程 `node:sqlite` 同步读写即可（`timeout: 5000`），不进 db-worker 池——那个池是为千万行级 COUNT 的重查询准备的。

## 进度协议

脚本向 stdout 按行输出，执行器解析后写入 `task_run` 并广播：

```
[progress] done=3 total=10 note=已采集 2026-12-24（3 只标的）
[done] demo_quote 共 30 行        # 结束标记（可选，仅入日志）
[error] ...                      # stderr 末尾若干行在失败时记入 err
```

非协议行原样进日志。后续接 ashare 时，进度也可改读 `ingest_state` 聚合，协议保持兼容。

## 执行器语义（main/tasks.ts）

| 语义 | 做法 |
|---|---|
| 单飞 | 内存 `Map<taskId, entry>`；运行中再触发返回现有 runId + `alreadyRunning: true` |
| 进程组 | `spawn detached: true`，停止/超时杀整组 `process.kill(-pid)`，先 SIGTERM 3s 宽限再 SIGKILL |
| 超时 | `timeout_secs` 到点杀组，status=fail，err=超时说明 |
| 退出清理 | `will-quit` 杀全部运行中进程组，运行记录置 interrupted |
| 崩溃恢复 | 启动时把遗留 running 记录置 interrupted；遗留 pid 若仍存活且 `ps` 命令行匹配本任务脚本才杀组（防 pid 复用误杀） |
| 日志 | stdout/stderr 追加写 `logs/run-<id>.log`；`task_logs` 读尾部 N 行 |
| 广播 | `tasks:changed` 推任务列表快照给所有窗口；进度节流 300ms，开始/结束立即推 |

## 命令（UI 与 MCP 共用）

| 命令 | readOnly | 参数 | 说明 |
|---|---|---|---|
| `task_list` | ✅ | — | 任务列表 + 最近一次运行摘要 + running 标记 |
| `task_run` | ❌ | `id` | 触发执行，立即返回 `{ runId, alreadyRunning }`，不阻塞等结果 |
| `task_status` | ✅ | `id?` / `runId?` | 运行详情 + 结构化进度（按任务最近一次或指定 run） |
| `task_stop` | ❌ | `id` | 停止运行中的任务（杀进程组），记录置 cancelled |
| `task_logs` | ✅ | `runId, tail?` | 日志尾部 N 行（默认 200，上限 2000） |
| `task_history` | ✅ | `id, limit?` | 运行历史（默认 20 条） |
| `task_script` | ✅ | `id` | 读任务引用的脚本文件（path/language/content/truncated）；内联命令无脚本时 path=null |
| `task_reveal_script` | ❌ | `id` | 在 Finder 打开脚本所在目录并选中脚本（shell.showItemInFolder）；无独立脚本报错 |
| `task_env_list` | ✅ | — | 读环境变量配置 `{ vars: [{key,value}] }`（含明文值，供设置 UI） |
| `task_env_set` | ❌ | `vars` | 整体替换环境变量配置并持久化；键名须匹配 `[A-Za-z_][A-Za-z0-9_]*` 且不可重复 |
| `task_env_keys` | ✅ | — | 只返回键名 `{ keys }`（不含值），agent 写脚本时引用变量用 |
| `task_script_write` | ❌ | `name, content, overwrite?` | 写脚本到 `~/.holdwell/tasks/scripts/` 白名单目录；返回 `{ path, envKeys }` |
| `task_create` | ❌ | `id, name, command, args?, …` | 注册新任务（id 冲突报错）；返回任务摘要 + `envKeys` |

安全边界：MCP 只能触发注册表内的任务，**不开放任意命令执行**；参数经 zod 校验。

agent 典型闭环：`task_run {id:"<任务id>"}` → 拿 runId → 轮询 `task_status` 看 progressDone/Total → 失败时 `task_logs` 取证。

## UI

数据源二级 sidebar 的「数据任务」分组列出任务（状态点 + 名称）；点击后右侧内容区渲染任务详情（与表详情互斥切换）：

- header：任务名 + id + 运行/停止按钮（不放页签）
- 顶部任务信息卡（固定）：名称 + 类别徽标 + 描述（不展示执行命令行）
- 下方页签：**执行记录 / 任务脚本**
  - 执行记录：最近运行表格（状态/起止/耗时/进度/错误），运行中行内显示 Progress；点击某行钻取该次**执行详情**（返回按钮 + 状态徽标 + 起止/耗时/退出码 + Progress + note + err + 日志 Code Block），可返回列表
  - 任务脚本：Code Block 展示脚本（文件名 + 语言 + 行号 + 复制 + Finder 目录），shiki 语法高亮（shiki/core + JS 正则引擎、按需加载语言，github-light/dark 双主题跟随外观）；无独立脚本时显示内联空态
- 日志与脚本均用 shadcn Code Block（CodeBlockContent 自滚 = 单一滚动区）；列表用 ScrollArea
- 日志不做语法高亮：runner 写入的每行带 ISO 时间戳前缀（`YYYY-MM-DDTHH:mm:ss.sssZ `），展示时时间戳弱化、其后按**行首标记**语义着色（`features/tasks/log-line.tsx` 的 `splitLogTimestamp`）：runner=中性灰、progress=主色、done=success、error/fail=destructive；行内 done=/total= 计数加粗提亮、ISO 日期次级强调。时间戳同时是活动卡的数据源；MCP `task_logs` 返回带前缀的原样行
- **运行中可视化**（`features/tasks/run-viz.tsx`，对全部任务通用）：执行详情对话框顶部**唯一一张活动卡**——60 秒 waffle（3 行 20 列，每格一秒，**锚定 run 起点**：左上角=执行第 1 秒，按阅读序左→右、上→下填充，该秒新增日志行数越多 teal 越深，执行满 60 秒后窗口整体左移、右下角永远最新）+ 右上角「距上次输出 Xs」（运行中不停归零=活着，持续上涨=可能卡住）。数据**从日志时间戳重建**（`deriveLogActivity`：解析 runner 写入的 ISO 前缀，bin=执行秒数，已结束冻结在 finishedAt 视角），历史 run 与秒级快任务均可回放；运行中日志 1s 轮询刷新（活动卡与日志同源）。设计原则：不渲染速率（对稀疏事件求导只会得到 0），渲染事件本身与沉默时长。执行记录表运行行另有迷你分段进度条（确定态逐格点亮+尾格脉动，无 `[progress]` 时三点扫描）。日志容器运行中带呼吸描边（main.css `run-breathe`）、最新行淡入（`log-line-in`）；动效色统一 `--color-teal`，`prefers-reduced-motion` 全部静帧。spawn 注入 `PYTHONUNBUFFERED=1`（python 管道输出默认块缓冲，不注入则活动卡与实时日志全部滞后到进程退出）

设置窗口「功能」分组 → 叶子菜单「数据源」（`features/datasources/settings-panel.tsx`）；页面内用页签承载子配置，当前页签「数据任务」= 环境变量配置表（`features/tasks/env-panel.tsx`：键名 + 掩码值 + 显示/隐藏 + 删除 + 添加 + 保存），键名正则与去重校验、脏态才可保存。页签固定 + 内容单一滚动区。

## 环境变量（main/task-env.ts）

- 持久化 `userData/task-env.json`（`{ vars: [{key,value}] }`，tmp+rename 原子写，明文仅本机）；`initTaskEnv()` 在 whenReady 恢复
- 执行器 spawn 时 `env: { ...process.env, ...getTaskEnvVars() }`，配置值覆盖同名系统变量（如 `TUSHARE_TOKEN`）
- 校验在主进程 `setTaskEnv`：键名 `[A-Za-z_][A-Za-z0-9_]*`、不可重复；UI 侧同步提示
- 命令 `task_env_list` / `task_env_set` 供 UI 与 MCP 共用；MCP 改配置后下次运行即生效（spawn 时读取）
- ashare 密钥桥接：env `TUSHARE_TOKEN` 为单一事实源；`ashare_common.sh` 的 `ashare_cfg` 运行时合并原 yaml + env token 生成 600 临时配置并 export `ASHARE_CFG`，退出即删；未注入则回退原 yaml（原 yaml 不改）

## agent 自助建任务 SOP（环境变量约定）

agent 创建任务脚本时**不需要知道密钥值**，只需要键名与读取约定：

1. `task_env_keys` → `{ keys: ["TUSHARE_TOKEN", …] }`（只给键名，值不下发，避免密钥进 agent 上下文/日志）
2. 写脚本时按约定引用：bash `"$TUSHARE_TOKEN"` / python `os.environ["TUSHARE_TOKEN"]`；缺失键应在脚本里显式报错退出（非零），便于 `task_logs` 取证
3. `task_script_write { name, content }` → 落盘白名单目录 `~/.holdwell/tasks/scripts/`，返回 `{ path, envKeys }`（envKeys 再次提示可用变量）；文件名仅 `[A-Za-z0-9][A-Za-z0-9._-]*`，已存在需 `overwrite=true`
4. `task_create { id, name, command:"/bin/bash", args:[path, …] }` → 注册进库，返回摘要 + `envKeys`
5. `task_run` → `task_status` 轮询进度 → 失败 `task_logs` 取证

执行器 spawn 时 `env: { ...process.env, ...getTaskEnvVars() }`，配置值覆盖同名系统变量；因此脚本无需 source 任何文件、无需硬编码密钥。设置面板（功能→数据源→数据任务）同样写明该约定。

## ashare 预设任务（适配层，只增不改）

原 `ashare-data-pipeline` skill / 脚本 / 两库 / yaml / launchd 均不改动；新增包装脚本 `~/.holdwell/tasks/scripts/ashare_{common,daily,weekly,clean,status}.sh`（引用原脚本原地执行）+ 预设任务：`ashare-daily`（4 阶段）/`ashare-weekly`（7 阶段）/`ashare-clean`/`ashare-status`（只读）/`ashare-expire`（只读 token 剩余时间）。包装层加 mkdir 原子锁（跨任务互斥、pid 清残留）与 `pgrep run_queue.sh` 守卫（exit 4 稍后再试），阶段级 `[progress]`。执行层 SOP 见 sibling skill `ashare-data-tasks`；与 legacy watchdog 共存时序：日更放在当日队列接管完成（`.queue.done_今日` 存在）后跑零冲突。

## 本期范围与后续

本期验证：UI 触发→进度→完成/失败/停止→历史；MCP 按 id 调用与检查；单飞；重启后 interrupted 恢复。

后续（不在本期）：任务配置 CRUD 与计划调度、启动补跑、launchd 互斥协议、ashare 作业注册为预设任务（日更/周更/单作业/清洗重建）、SKILL.md SOP 改写为 MCP 调用。