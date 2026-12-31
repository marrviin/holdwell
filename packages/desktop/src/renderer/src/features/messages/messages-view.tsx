import { useEffect, useState } from "react";
import {
  BellIcon,
  ClockIcon,
  FlaskConicalIcon,
  RefreshCwIcon,
  SquareTerminalIcon,
  type LucideIcon,
} from "lucide-react";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@holdwell/ui/components/empty";
import { ScrollArea } from "@holdwell/ui/components/scroll-area";

import { HeaderActions } from "../../layouts/main-layout";
import { dispatch } from "@/lib/dispatch";
import { type TaskInfo, TASK_CATEGORY_ICON } from "../tasks/types";
import type { MessageInfo, MessageKind, MessageLink } from "./types";
import { useMessages } from "./use-messages";

/** 消息图标按类别（kind）区分；统一灰色 */
const KIND_ICON: Record<MessageKind, typeof BellIcon> = {
  task_result: SquareTerminalIcon,
  task_schedule: ClockIcon,
  data_sync: RefreshCwIcon,
  lab: FlaskConicalIcon,
  system: BellIcon,
};

/** 任务类消息按任务类别取图标（与侧栏任务行一致），取不到回退终端图标 */
function messageIcon(
  item: MessageInfo,
  taskCategoryById: Record<string, string>,
): LucideIcon {
  if (item.kind === "task_result" || item.kind === "task_schedule") {
    const taskId = item.link?.taskId;
    const category = taskId ? taskCategoryById[taskId] : undefined;
    if (category) return TASK_CATEGORY_ICON[category] ?? SquareTerminalIcon;
    return SquareTerminalIcon;
  }
  return KIND_ICON[item.kind] ?? BellIcon;
}

/** ISO → 本地 今天=HH:mm，其余=MM-DD HH:mm */
function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number): string => String(n).padStart(2, "0");
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  return sameDay ? hm : `${p(d.getMonth() + 1)}-${p(d.getDate())} ${hm}`;
}

/** 日期分组标题：今天 / 昨天 / 更早 */
function dayKey(iso: string): "today" | "yesterday" | "earlier" {
  const d = new Date(iso);
  const today = new Date();
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(today) - startOf(d)) / 86400000);
  if (diff <= 0) return "today";
  if (diff === 1) return "yesterday";
  return "earlier";
}

const DAY_LABEL: Record<"today" | "yesterday" | "earlier", string> = {
  today: "今天",
  yesterday: "昨天",
  earlier: "更早",
};

/** 消息中心：聚合各功能通知（任务执行结果等），点击跳转来源并标为已读 */
export function MessagesView({
  onNavigate,
}: {
  /** 点击带 link 的消息：切到对应页面（由 App 统一处理） */
  onNavigate: (link: MessageLink) => void;
}) {
  const { items, error } = useMessages();
  const [taskCategoryById, setTaskCategoryById] = useState<
    Record<string, string>
  >({});

  // 任务类别映射：只用于给任务类消息挑图标，拉取失败不阻塞消息列表
  useEffect(() => {
    const apply = (list: TaskInfo[]): void => {
      setTaskCategoryById(
        Object.fromEntries(list.map((t) => [t.id, t.category])),
      );
    };
    void dispatch<TaskInfo[]>("task_list")
      .then(apply)
      .catch(() => {});
    return window.holdwell?.onTasksChanged?.((list) =>
      apply(list as unknown as TaskInfo[]),
    );
  }, []);

  const openMessage = (item: MessageInfo): void => {
    if (!item.readAt) {
      void dispatch("message_update", {
        action: "mark_read",
        ids: [item.id],
      }).catch(() => {});
    }
    if (item.link && item.link.page !== "messages") onNavigate(item.link);
  };

  // 按日期分组（items 已按时间倒序）
  const groups: {
    key: "today" | "yesterday" | "earlier";
    items: MessageInfo[];
  }[] = [];
  for (const item of items ?? []) {
    const key = dayKey(item.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, items: [item] });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <HeaderActions side="left">
        <span className="ml-2 text-sm font-bold leading-5 text-foreground/90">
          消息中心
        </span>
      </HeaderActions>
      <div className="min-h-0 flex-1 overflow-hidden">
        {error ? (
          <p className="p-4 text-sm text-destructive">{error}</p>
        ) : items === null ? null : items.length === 0 ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BellIcon />
              </EmptyMedia>
              <EmptyTitle>还没有消息</EmptyTitle>
              <EmptyDescription>应用内的通知会展示在这</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ScrollArea className="h-full">
            <div className="mx-auto px-12 py-6">
              {groups.map((g) => (
                <section key={g.key} className="mb-4 last:mb-0">
                  <div className="mb-1.5 px-2 text-xs font-medium text-muted-foreground">
                    {DAY_LABEL[g.key]}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {g.items.map((item) => (
                      <MessageRow
                        key={item.id}
                        item={item}
                        taskCategoryById={taskCategoryById}
                        onOpen={() => openMessage(item)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </ScrollArea>
        )}
      </div>
    </div>
  );
}

function MessageRow({
  item,
  taskCategoryById,
  onOpen,
}: {
  item: MessageInfo;
  taskCategoryById: Record<string, string>;
  onOpen: () => void;
}) {
  const Icon = messageIcon(item, taskCategoryById);
  const unread = item.readAt === null;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-unread={unread ? "true" : "false"}
      className={`flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-sidebar-accent ${
        unread ? "bg-sidebar-accent/40" : ""
      }`}
    >
      <Icon className="size-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span
            className={`min-w-0 truncate text-sm ${
              unread
                ? "font-semibold text-foreground"
                : "font-normal text-foreground/80"
            }`}
          >
            {item.title}
          </span>
          {unread ? (
            <span
              aria-hidden
              className="size-1.5 shrink-0 rounded-full bg-primary"
            />
          ) : null}
          <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
            {formatTime(item.createdAt)}
          </span>
        </span>
        {item.body ? (
          <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
            {item.body}
          </span>
        ) : null}
      </span>
    </button>
  );
}
