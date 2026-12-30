/** 消息中心类型（与主进程 main/messages.ts 结构对应；renderer 不直接 import main 代码） */

export type MessageKind =
  | "task_result"
  | "task_schedule"
  | "data_sync"
  | "lab"
  | "system";

export type MessageLevel = "info" | "success" | "warning" | "error";

/** 跳转目标：页内导航页面 + 可选实体 id */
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

export interface MessageListResult {
  items: MessageInfo[];
  unreadCount: number;
}
