/**
 * 消息通知收件箱：各功能的页内通知统一落库（~/.holdwell/messages/messages.db），
 * 消息中心页与侧栏铃铛未读徽标消费同一份数据。设计见 docs/messages.md。
 *
 * 运行期状态，不进 git 同步（data-sync 的 *.db 规则已覆盖）；库很小，
 * 主进程 node:sqlite 同步读写即可（与 tasks.db 同理由）。
 */
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BrowserWindow } from "electron";

const MESSAGES_DIR = join(homedir(), ".holdwell", "messages");
const DB_PATH = join(MESSAGES_DIR, "messages.db");
/** 单表上限：超出时按最旧已读裁剪（未读不自动删） */
const MAX_MESSAGES = 1000;

export type MessageKind =
  | "task_result"
  | "task_schedule"
  | "data_sync"
  | "lab"
  | "system";

export type MessageLevel = "info" | "success" | "warning" | "error";

/** 跳转目标：renderer 内的页面 + 可选实体 id（app:navigate 的载荷） */
export interface MessageLink {
  page: "dashboard" | "datasources" | "lab" | "messages";
  taskId?: string;
  db?: string;
  table?: string;
  labPath?: string;
}

export interface MessageInfo {
  id: number;
  kind: MessageKind;
  level: MessageLevel;
  title: string;
  body: string;
  link: MessageLink | null;
  dedupeKey: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface PushMessageInput {
  kind: MessageKind;
  level: MessageLevel;
  title: string;
  body?: string;
  link?: MessageLink | null;
  /** 未读期间同 key 合并为一条（置顶刷新）；已读后同 key 再发生则新增 */
  dedupeKey?: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS message(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  level TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT,
  dedupe_key TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_message_created ON message(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_message_unread ON message(read_at) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_message_dedupe ON message(dedupe_key) WHERE dedupe_key IS NOT NULL;
`;

let db: DatabaseSync | null = null;

const nowIso = (): string => new Date().toISOString();

function getDb(): DatabaseSync {
  if (!db) throw new Error("消息系统未初始化");
  return db;
}

interface MessageRow {
  id: number;
  kind: string;
  level: string;
  title: string;
  body: string;
  link: string | null;
  dedupe_key: string | null;
  created_at: string;
  read_at: string | null;
}

function rowToMessage(row: MessageRow): MessageInfo {
  let link: MessageLink | null = null;
  if (row.link) {
    try {
      link = JSON.parse(row.link) as MessageLink;
    } catch {
      link = null;
    }
  }
  return {
    id: row.id,
    kind: row.kind as MessageKind,
    level: row.level as MessageLevel,
    title: row.title,
    body: row.body,
    link,
    dedupeKey: row.dedupe_key,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

export function initMessages(): void {
  if (db) return;
  mkdirSync(MESSAGES_DIR, { recursive: true });
  db = new DatabaseSync(DB_PATH, { timeout: 5000 });
  db.exec("PRAGMA journal_mode=WAL;");
  db.exec(SCHEMA);
  // 启动先裁一次（上限可能在版本间收紧）
  prune();
}

export function unreadCount(): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS n FROM message WHERE read_at IS NULL")
    .get() as { n: number };
  return row.n;
}

let changedListener: ((payload: { unreadCount: number }) => void) | null = null;

/** 主进程内部消费消息变化（如 Dock 角标同步）；注册时立即回调一次当前未读数 */
export function onMessagesChanged(
  callback: (payload: { unreadCount: number }) => void,
): void {
  changedListener = callback
  callback({ unreadCount: unreadCount() })
}

function broadcastMessagesChanged(): void {
  const payload = { unreadCount: unreadCount() };
  changedListener?.(payload);
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("messages:changed", payload);
  }
}

/** 裁剪：总条数超上限时从最旧的已读记录开始删，未读不动 */
function prune(): void {
  const d = getDb();
  const total = (d.prepare("SELECT COUNT(*) AS n FROM message").get() as { n: number }).n;
  if (total <= MAX_MESSAGES) return;
  d.prepare(
    `DELETE FROM message WHERE id IN (
       SELECT id FROM message WHERE read_at IS NOT NULL
       ORDER BY id ASC LIMIT ?
     )`,
  ).run(total - MAX_MESSAGES);
}

/** 产出一条消息：去重合并 / 落库 / 裁剪 / 广播；返回最终记录 */
export function pushMessage(input: PushMessageInput): MessageInfo {
  const d = getDb();
  const createdAt = nowIso();
  const linkJson = input.link ? JSON.stringify(input.link) : null;
  const body = input.body ?? "";

  if (input.dedupeKey) {
    const existing = d
      .prepare(
        `SELECT * FROM message
         WHERE dedupe_key=? AND read_at IS NULL
         ORDER BY created_at DESC, id DESC LIMIT 1`,
      )
      .get(input.dedupeKey) as MessageRow | undefined;
    if (existing) {
      d.prepare(
        `UPDATE message SET kind=?, level=?, title=?, body=?, link=?, created_at=? WHERE id=?`,
      ).run(input.kind, input.level, input.title, body, linkJson, createdAt, existing.id);
      prune();
      broadcastMessagesChanged();
      const row = d
        .prepare("SELECT * FROM message WHERE id=?")
        .get(existing.id) as unknown as MessageRow;
      return rowToMessage(row);
    }
  }

  const res = d
    .prepare(
      `INSERT INTO message (kind, level, title, body, link, dedupe_key, created_at)
       VALUES (?,?,?,?,?,?,?)`,
    )
    .run(input.kind, input.level, input.title, body, linkJson, input.dedupeKey ?? null, createdAt);
  const id = Number(res.lastInsertRowid);
  prune();
  broadcastMessagesChanged();
  const row = d
    .prepare("SELECT * FROM message WHERE id=?")
    .get(id) as unknown as MessageRow;
  return rowToMessage(row);
}

export interface ListMessagesOptions {
  kind?: MessageKind;
  unreadOnly?: boolean;
  limit?: number;
  /** 翻页游标：只取 id 小于它的（更早的）消息 */
  beforeId?: number;
}

export function listMessages(opts: ListMessagesOptions = {}): {
  items: MessageInfo[];
  unreadCount: number;
} {
  const d = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (opts.kind) {
    where.push("kind=?");
    params.push(opts.kind);
  }
  if (opts.unreadOnly) where.push("read_at IS NULL");
  if (opts.beforeId != null) {
    where.push("id<?");
    params.push(opts.beforeId);
  }
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50), 1), 200);
  const sql = `SELECT * FROM message ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY created_at DESC, id DESC LIMIT ?`;
  params.push(limit);
  const rows = d.prepare(sql).all(...params) as unknown as MessageRow[];
  return { items: rows.map(rowToMessage), unreadCount: unreadCount() };
}

export function markRead(ids: number[] | "all"): { unreadCount: number } {
  const d = getDb();
  const now = nowIso();
  if (ids === "all") {
    d.prepare("UPDATE message SET read_at=? WHERE read_at IS NULL").run(now);
  } else if (ids.length > 0) {
    const stmt = d.prepare("UPDATE message SET read_at=? WHERE id=? AND read_at IS NULL");
    for (const id of ids) stmt.run(now, id);
  }
  broadcastMessagesChanged();
  return { unreadCount: unreadCount() };
}

export function deleteMessage(id: number): { unreadCount: number } {
  getDb().prepare("DELETE FROM message WHERE id=?").run(id);
  broadcastMessagesChanged();
  return { unreadCount: unreadCount() };
}

export function clearMessages(opts: { readOnly?: boolean } = {}): {
  removed: number;
  unreadCount: number;
} {
  const d = getDb();
  const res = opts.readOnly
    ? d.prepare("DELETE FROM message WHERE read_at IS NOT NULL").run()
    : d.prepare("DELETE FROM message").run();
  broadcastMessagesChanged();
  return { removed: Number(res.changes), unreadCount: unreadCount() };
}

/** 获取单条（系统通知点击时标已读 + 跳转用） */
export function getMessage(id: number): MessageInfo | null {
  const row = getDb().prepare("SELECT * FROM message WHERE id=?").get(id) as
    | MessageRow
    | undefined;
  return row ? rowToMessage(row) : null;
}
