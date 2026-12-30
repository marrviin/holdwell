import { useEffect, useMemo, useState, type ReactNode } from "react";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@holdwell/ui/components/command";
import { ShortcutKbd } from "./shortcut-kbd";

export interface PaletteAction {
  id: string;
  label: string;
  /** 分组标题（CommandGroup heading，按数组顺序出现） */
  group: string;
  icon?: ReactNode;
  /** 快捷键展示文案（⌘N 等），仅提示用，实际绑定在主进程应用菜单 */
  shortcut?: string;
  /** 额外匹配关键词（cmdk 过滤用） */
  keywords?: string;
  run: () => void;
}

/** 命令面板（⌘K）：shadcn Command 组件（cmdk）——过滤/键盘选择（↑↓）/Enter 执行
 *  全部由 cmdk 内建；分组标题随结果即时过滤。 */
export function CommandPalette({
  open,
  onOpenChange,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: PaletteAction[];
}) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const run = (action: PaletteAction): void => {
    onOpenChange(false);
    // 关闭后再执行，避免动作里打开另一个 Dialog 时被当前关闭动画干扰
    setTimeout(() => action.run(), 0);
  };

  // 按分组渲染（保留 actions 的分组出现顺序）
  const groups = useMemo(() => {
    const out: { name: string; items: PaletteAction[] }[] = [];
    for (const action of actions) {
      let group = out.find((g) => g.name === action.group);
      if (!group) {
        group = { name: action.group, items: [] };
        out.push(group);
      }
      group.items.push(action);
    }
    return out;
  }, [actions]);

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="命令面板"
      description="搜索并执行命令"
      className="sm:max-w-lg"
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="输入命令或搜索…"
      />
      <CommandList className="max-h-80">
        <CommandEmpty>没有匹配的命令</CommandEmpty>
        {groups.map((group) => (
          <CommandGroup
            key={group.name}
            heading={group.name}
            className="mt-1 first:mt-0 [&_[cmdk-group-items]]:grid [&_[cmdk-group-items]]:gap-1"
          >
            {group.items.map((action) => (
              <CommandItem
                key={action.id}
                keywords={[action.group, action.keywords ?? ""]}
                onSelect={() => run(action)}
              >
                {action.icon ? (
                  <span className="shrink-0 text-muted-foreground">
                    {action.icon}
                  </span>
                ) : null}
                <span className="min-w-0 flex-1 truncate">{action.label}</span>
                {action.shortcut ? (
                  <ShortcutKbd accelerator={action.shortcut} className="ml-auto" />
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  );
}
