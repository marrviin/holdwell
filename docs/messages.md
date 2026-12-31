# 消息通知（消息中心）设计

把散落在各功能里的事件通知（任务执行结果、数据同步失败、实验日志写入、后续的各类后台事件）收口到一个**主进程消息模块**，由消息中心页统一展示；侧栏底部铃铛入口显示未读数。目前只有任务执行结果一类来源，但模型按「通用收件箱」设计，新功能只需调一个 `pushMessage()`，不关心 UI。

## 目标与非目标

**目标**

- 一个持久化的消息流（`message` 表），支持未读/已读、按类别筛选、跳转到来源。
- 生产者（tasks / data-sync / lab / 未来的其它后台模块）只负责「产出一条消息」，不各自写 UI。
- 消息中心 UI：列表 + 未读徽标；点击消息标为已读并跳到来源详情（批量已读/清空由 `message_update` 命令提供，UI 不放按钮）。
- 系统通知（Electron `Notification`）与页内消息共用一套产出逻辑，不再各自拼文案。

**非目标**

- 不是聊天/IM，没有回复与对话线程。
- 不做跨设备同步：消息是运行期状态，和 `tasks.db` 一样放本地 SQLite 并进 `.gitignore`（`data-sync.ts` 的 `*.db` 规则已覆盖）。
- 不做 agent 推送式消息（MCP 目前只有「读取/标记」类命令，不提供写入命令；写入只来自主进程内部事件）。

## 数据模型

```ts
// packages/desktop/src/main/messages.ts
export type MessageKind =
  | "task_result"     // 任务执行结束（成功/失败/取消/中断）
  | "task_schedule"   // 定时调度相关（补跑、跳过等；预留）
  | "data_sync"       // 数据目录 git 同步成功 / 失败
  | "lab"             // 实验日志写入/项目目录消失（预留）
  | "system";         // 应用级提示（预留）

export type MessageLevel = "info" | "success" | "warning" | "error";

/** 跳转目标：renderer 内的页面 + 可选实体 id，等价于现有 app:navigate 的泛化 */
export interface MessageLink {
  page: "dashboard" | "datasources" | "lab" | "messages";
  taskId?: string;   // page=datasources 时定位任务详情
  db?: string;
  table?: string;
  labPath?: string;
}

export interface MessageInfo {
  id: number;                 // 自增，倒序即时间序
  kind: MessageKind;
  level: MessageLevel;
  title: string;              // 一行标题，如「任务执行失败」
  body: string;               // 说明，如「chema-data 采集失败：timeout」
  link: MessageLink | null;
  /** 来源去重键：同 key 未读期间重复事件合并（如连续调度失败） */
  dedupeKey: string | null;
  createdAt: string;          // ISO
  readAt: string | null;      // null = 未读
}

export interface PushMessageInput {
  kind: MessageKind;
  level: MessageLevel;
  title: string;
  body?: string;
  link?: MessageLink;
  dedupeKey?: string;
}
```

### 存储

`~/.holdwell/messages/messages.db`（`node:sqlite`，主进程同步读写，`timeout: 5000`，不进 db-worker 池——数据量极小，与 `tasks.db` 同理由）：

```sql
CREATE TABLE message(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  level TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT,                 -- JSON，nullable
  dedupe_key TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX idx_message_created ON message(id DESC);
CREATE INDEX idx_message_unread ON message(read_at) WHERE read_at IS NULL;
```

**保留策略**：单表上限 1000 条，每次写入后按 `id` 裁掉最旧的已读记录（未读不自动删，避免用户没看到就消失）。

**去重/合并**：`dedupeKey` 命中且该条仍**未读**时，不新增行，而是原地更新 `title/body/created_at` 并 `id` 不变（列表里表现为置顶刷新）；已读之后同 key 再发生则新增一条。任务结果的 key 示例：`task_result:<taskId>:fail`（连续失败合并），成功则每次新增（key 留空）。

## 主进程模块 `messages.ts`

```ts
export function initMessages(): void                      // 建库 + 启动裁剪（应用启动调用）
export function pushMessage(input: PushMessageInput): MessageInfo  // 写库 + 广播 messages:changed
export function listMessages(opts?: {
  kind?: MessageKind;
  unreadOnly?: boolean;
  limit?: number;         // 默认 50，上限 200
  beforeId?: number;      // 翻页游标
}): { items: MessageInfo[]; unreadCount: number }
export function markRead(ids: number[] | "all"): { unreadCount: number }
export function deleteMessage(id: number): { unreadCount: number }
export function clearMessages(opts: { readOnly?: boolean }): { removed: number }
export function unreadCount(): number
```

- 写操作一律 `broadcastMessagesChanged()` → 向所有窗口 `webContents.send("messages:changed", { unreadCount })`（只推未读数，列表由页面按需拉取；设置窗口/多窗口都能同步徽标）。
- 不直接依赖 Electron `Notification`；系统通知由 `index.ts` 的消费端决定（见下）。

## 生产者接入

### 1. 任务执行结果（首个来源）

在 `initTaskNotifications()`（`index.ts`）里，统一处理 `setRunFinishedListener` 事件：

```ts
setRunFinishedListener((event) => {
  if (event.status !== "ok" && event.status !== "fail" && event.status !== "cancelled") return;
  const msg = pushMessage({
    kind: "task_result",
    level: event.status === "ok" ? "success" : event.status === "cancelled" ? "info" : "error",
    title: event.status === "ok" ? "任务执行成功" : event.status === "fail" ? "任务执行失败" : "任务已取消",
    body: ...,                       // 复用现有「任务名 + 首行错误」文案
    link: { page: "datasources", taskId: event.taskId },
    dedupeKey: event.status === "fail" ? `task_result:${event.taskId}:fail` : undefined,
  });
  // 始终弹系统通知（macOS 屏幕右上角）；点按 → 标已读 + 跳转
  if (Notification.isSupported()) showSystemNotification(msg);
});
```

- **页内消息一律记录**（不管窗口是否聚焦），**系统通知也始终弹**（不再因主窗口聚焦而跳过）。
- **Dock 数字角标**：`onMessagesChanged`（主进程内部监听）按未读数同步 `app.dock.setBadge(unreadCount > 0 ? String(unreadCount) : "")`（>99 显示 `99+`）；全部读完/清空自动消失。
- **macOS 系统通知要求 app 已签名并封装 Info.plist**：electron npm 包自带的 `Electron.app` 是 linker-signed（`Info.plist=not bound`），系统通知会静默失败（`UNErrorDomain Code=1`，`Notification.show()` 触发 `failed`）。`packages/desktop/scripts/sign-electron.mjs` 在 `postinstall` / `predev` 里对本地 `Electron.app` 做 `codesign --force --deep --sign -` ad-hoc 重签，dev 下通知来源显示为 Electron；打包分发仍需正式签名（否则打包版同样不发通知）。
- 系统通知 `click` → `markRead([msg.id])` + `showMainWindow()` + 发跳转事件（见「导航」）；Notification 实例在 `click/close/failed` 前保持引用，避免 macOS 上被 GC 后点击无效。

### 2. 后续来源（预留，不预先实现）

| 来源 | kind | level | link |
| --- | --- | --- | --- |
| 数据目录 git 同步成功 / 失败 | `data_sync` | `success` / `error` | — |
| 实验日志被 agent 写入 | `lab` | `info` | `{ page: "lab", labPath }`（可扩展 lab log id） |
| 定时任务错过补跑 / 被跳过 | `task_schedule` | `warning` | `{ page: "datasources", taskId }` |
| 数据库文件缺失/损坏 | `system` | `error` | — |

新增来源只改生产者一处，消息中心与徽标自动生效。

## 命令层与 MCP

遵守「命令即 MCP tool、总数尽量少」的约束，**只注册 2 个命令**，页面所需的能力都覆盖：

| 命令 | readOnly | 入参（zod） | 返回 |
| --- | --- | --- | --- |
| `message_list` | ✅ | `{ kind?, unreadOnly?, limit?, beforeId? }` | `{ items, unreadCount }` |
| `message_update` | ❌ | `{ action: "mark_read" \| "mark_all_read" \| "delete" \| "clear_read", ids?, id? }` | `{ unreadCount }` |

- 渲染层用 `dispatch("message_list", …)` / `dispatch("message_update", …)`；外部 agent 可通过 MCP 读取消息、标记已读，**不能伪造消息**（没有 message_create）。
- 写入只走主进程内部 `pushMessage()`。

## 渲染层：消息中心页（`features/messages/`）

```
features/messages/
  messages-view.tsx        # 页面：列表 + 空状态
  message-item.tsx         # 单条消息行（图标/级别色点 + 标题 + 时间 + 未读点）
  use-messages.ts          # 拉取/分页/订阅 messages:changed
  types.ts                 # MessageInfo 等类型（与主进程共用结构）
```

**布局**

- 顶部 header（`HeaderActions`）：左槽标题「消息中心」；不放筛选与批量已读按钮（精简为纯列表，已读状态由点击条目驱动）。
- 内容区：单一滚动容器（`ScrollArea`），按日期分组（今天 / 昨天 / 更早）；每条 = **类别图标**（按 `kind`：task_result=终端、task_schedule=时钟、data_sync=刷新、lab=烧瓶、system=铃铛；统一灰色 `text-muted-foreground`、`size-5`、垂直居中）+ 标题（未读加粗）+ `body` + 相对时间；未读行左侧 / 标题前有小圆点。
- 点击条目：`message_update mark_read` → 若 `link` 存在则跳转（详见下）；无 link 只标已读。当前编辑器的读/清空能力仍保留在 `message_update` 命令，供 agent / MCP 调用。
- 空状态：复用 shadcn `Empty`，「暂无消息」。

**侧栏入口**

- 未读数 > 0 时图标右上角显示小圆点徽标（与 MCP 连接点同款 `size-1.5` 圆点，`bg-destructive`，不显示数字），0 不显示；`aria-label` 带未读数。
- 铃铛**不随页面切换保持高亮**（和现在的连接器按钮一致）。

**导航**

- 泛化现有 `app:navigate`：payload 从 `{ taskId }` 改为 `{ link: MessageLink }`；`app.tsx` 处理：`page=datasources` + `taskId` → 切数据源并 `setFocusTaskId`，`page=lab` → 切实验室等。系统通知点击与消息中心条目点击共用同一个跳转函数。
- 进入消息中心**不**自动全部标已读（只在点开条目时标），避免未读列表一扫全消失。

## 数据流

```
任务结束 / 后台事件
      │  pushMessage()（去重、裁剪、落库）
      ▼
 messages.db ── broadcast messages:changed {unreadCount}
      │                     │
      │                     ├─▶ 铃铛徽标（useMessages / 全局 hook）
      │                     ├─▶ Dock 圆点角标（app.dock.setBadge）
      │                     └─▶ 消息中心页刷新列表
      │
      └─▶ Electron Notification（屏幕右上角）click → markRead + navigate
```

## 实现拆分（建议顺序）

1. **主进程**：`messages.ts`（schema、push/list/mark/delete/clear、广播、裁剪与去重）；`index.ts` 启动调用 `initMessages()`，任务结束回调改为先 `pushMessage` 再决定系统通知；`app:navigate` 泛化。
2. **命令层**：注册 `message_list` / `message_update`。
3. **preload**：`onMessagesChanged(cb)`。
4. **渲染层**：`useMessages` + 铃铛未读徽标；消息中心页列表、点击跳转。
5. **文档**：`docs/MCP.md` 补两条命令说明；`docs/design.md` 补消息中心页面约定。

## 待定/可选

- 消息中心是否需要按 `kind` 分 Tab（任务 / 系统…）：目前来源单一，先不做，lint 模型里保留 `kind` 即可。
- 是否要「仅系统通知、不落页内」的静默类别或按类别开关：等来源变多再加设置页入口。
- 系统通知文案是否用 `title/body` 原样：是，保证页内与系统通知一致。
