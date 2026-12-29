import { useEffect, useState } from "react";

import { Button } from "@holdwell/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@holdwell/ui/components/dialog";
import { Input } from "@holdwell/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@holdwell/ui/components/select";
import { Switch } from "@holdwell/ui/components/switch";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@holdwell/ui/components/toggle-group";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import {
  DAY_SHORT,
  SCHEDULE_TYPE_OPTIONS,
  type TaskInfo,
  type TaskSchedule,
} from "./types";

/** 表单草稿态：统一三个形态的字段，保存时按 type 裁剪 */
interface ScheduleDraft {
  type: "interval" | "daily" | "weekly";
  everyMinutes: string;
  at: string;
  days: number[];
}

/** 时/分下拉选项（00–23 / 00–59），items 供 SelectValue 的值→文字映射 */
const TIME_RE_SRC = /^([01]\d|2[0-3]):[0-5]\d$/;
const pad2 = (n: number) => String(n).padStart(2, "0");
const HOUR_ITEMS = Array.from({ length: 24 }, (_, i) => ({
  value: pad2(i),
  label: pad2(i),
}));
const MINUTE_ITEMS = Array.from({ length: 60 }, (_, i) => ({
  value: pad2(i),
  label: pad2(i),
}));

function scheduleToDraft(s: TaskSchedule): ScheduleDraft {
  const safeAt = (at: string) => (TIME_RE_SRC.test(at) ? at : "09:00");
  if (s.type === "interval") {
    return {
      type: "interval",
      everyMinutes: String(s.everyMinutes),
      at: "09:00",
      days: [1, 2, 3, 4, 5],
    };
  }
  if (s.type === "daily") {
    return {
      type: "daily",
      everyMinutes: "30",
      at: safeAt(s.at),
      days: [1, 2, 3, 4, 5],
    };
  }
  return {
    type: "weekly",
    everyMinutes: "30",
    at: safeAt(s.at),
    days: [...s.days].sort((a, b) => a - b),
  };
}

function draftToSchedule(d: ScheduleDraft): TaskSchedule | null {
  const at = /^([01]\d|2[0-3]):[0-5]\d$/.test(d.at) ? d.at : null;
  const every = Number(d.everyMinutes);
  if (d.type === "interval") {
    if (!Number.isInteger(every) || every < 1) return null;
    return { type: "interval", everyMinutes: every };
  }
  if (!at) return null;
  if (d.type === "daily") return { type: "daily", at };
  if (d.days.length === 0) return null;
  return { type: "weekly", days: [...d.days].sort((a, b) => a - b), at };
}

/** 草稿不完整时的保存拦截提示（保存按钮 disabled title） */
const DRAFT_INCOMPLETE_HINT =
  "配置不完整：间隔至少 1 分钟，时间为 HH:mm，每周至少选一天";

/** 定时任务配置对话框：调度类型/参数编辑 + 启停开关 + 保存 */
export function TaskScheduleDialog({
  task,
  open,
  onOpenChange,
}: {
  task: TaskInfo;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [draft, setDraft] = useState<ScheduleDraft>(() =>
    scheduleToDraft(task.schedule ?? { type: "daily", at: "08:30" }),
  );
  const [enabled, setEnabled] = useState(task.scheduleEnabled ?? true);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scheduleJson = task.schedule ? JSON.stringify(task.schedule) : null;
  // 广播快照同步：仅当配置真实变化时重置草稿（deps 为稳定值，编辑中不丢草稿）
  useEffect(() => {
    if (task.schedule) setDraft(scheduleToDraft(task.schedule));
    setEnabled(task.scheduleEnabled ?? true);
    setDirty(false);
    setError(null);
  }, [task.id, scheduleJson]);

  const patch = (p: Partial<ScheduleDraft>) => {
    setDraft((d) => ({ ...d, ...p }));
    setDirty(true);
  };

  const save = async () => {
    const schedule = draftToSchedule(draft);
    if (!schedule) return;
    setSaving(true);
    setError(null);
    try {
      await dispatch("task_schedule_set", {
        id: task.id,
        schedule,
        enabled,
      });
      setDirty(false);
      onOpenChange(false);
    } catch (e) {
      setError(cleanDispatchError(e));
    } finally {
      setSaving(false);
    }
  };

  // 保存前拦截：草稿不完整时禁用按钮（title 说明原因），不走报错文案
  const draftSchedule = draftToSchedule(draft);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-sm font-medium">
            定时任务配置
          </DialogTitle>
        </DialogHeader>

        {/* 配置区：标签左、控件右的两行结构，间距统一 */}
        <div className="flex flex-col gap-4 py-1">
          <div className="flex items-center gap-3">
            <span className="w-16 shrink-0 text-sm text-muted-foreground">
              调度类型
            </span>
            <Select
              items={SCHEDULE_TYPE_OPTIONS}
              value={draft.type}
              onValueChange={(v) => patch({ type: v as ScheduleDraft["type"] })}
            >
              <SelectTrigger className="w-32" aria-label="调度类型">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {SCHEDULE_TYPE_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {draft.type === "weekly" ? (
            <div className="flex items-center gap-3">
              <span className="w-16 shrink-0 text-sm text-muted-foreground">
                执行日
              </span>
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={2}
                value={draft.days.map(String)}
                onValueChange={(v) =>
                  patch({
                    days: (v as string[]).map(Number).sort((a, b) => a - b),
                  })
                }
                aria-label="每周执行日"
              >
                {DAY_SHORT.map((d, i) => (
                  <ToggleGroupItem
                    key={i}
                    value={String(i)}
                    aria-label={`周${d}`}
                    className="w-9 px-0"
                  >
                    {d}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : null}

          {draft.type === "interval" ? (
            <div className="flex items-center gap-3">
              <span className="w-16 shrink-0 text-sm text-muted-foreground">
                执行间隔
              </span>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  value={draft.everyMinutes}
                  onChange={(e) => patch({ everyMinutes: e.target.value })}
                  className="w-24"
                  aria-label="执行间隔（分钟）"
                />
                <span className="text-sm text-muted-foreground">分钟</span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <span className="w-16 shrink-0 text-sm text-muted-foreground">
                执行时间
              </span>
              <div className="flex items-center gap-1.5">
                <Select
                  items={HOUR_ITEMS}
                  value={draft.at.slice(0, 2)}
                  onValueChange={(h) =>
                    patch({ at: `${h}:${draft.at.slice(3, 5)}` })
                  }
                >
                  <SelectTrigger className="w-[4.5rem]" aria-label="小时">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {HOUR_ITEMS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-sm text-muted-foreground">:</span>
                <Select
                  items={MINUTE_ITEMS}
                  value={draft.at.slice(3, 5)}
                  onValueChange={(m) =>
                    patch({ at: `${draft.at.slice(0, 2)}:${m}` })
                  }
                >
                  <SelectTrigger className="w-[4.5rem]" aria-label="分钟">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {MINUTE_ITEMS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          <div className="flex items-center gap-3">
            <span className="w-16 shrink-0 text-sm text-muted-foreground">
              启用
            </span>
            <Switch
              checked={enabled}
              onCheckedChange={(v) => {
                setEnabled(v);
                setDirty(true);
              }}
              aria-label="启用定时执行"
            />
          </div>
        </div>

        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            size="sm"
            disabled={!draftSchedule || !dirty || saving}
            title={!draftSchedule ? DRAFT_INCOMPLETE_HINT : undefined}
            onClick={() => void save()}
          >
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
