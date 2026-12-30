import { useCallback, useEffect, useState } from "react";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import type { MessageInfo, MessageListResult } from "./types";

/** 侧栏铃铛徽标用：初始拉一次 + 订阅主进程 messages:changed 推送 */
export function useUnreadCount(): number {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    void dispatch<MessageListResult>("message_list", { limit: 1 })
      .then((r) => setUnread(r.unreadCount))
      .catch(() => {});
    return window.holdwell?.onMessagesChanged?.(({ unreadCount }) =>
      setUnread(unreadCount),
    );
  }, []);
  return unread;
}

/** 消息中心列表：初始拉取，并在写入/已读/删除广播后刷新 */
export function useMessages() {
  const [items, setItems] = useState<MessageInfo[] | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback((opts: { silent?: boolean } = {}) => {
    if (!opts.silent) setItems(null);
    dispatch<MessageListResult>("message_list", { limit: 100 })
      .then((r) => {
        setItems(r.items);
        setUnreadCount(r.unreadCount);
        setError(null);
      })
      .catch((e) => setError(cleanDispatchError(e)));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(
    () => window.holdwell?.onMessagesChanged?.(() => refresh({ silent: true })),
    [refresh],
  );

  return { items, unreadCount, error, refresh };
}
