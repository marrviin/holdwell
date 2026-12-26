import { useState } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@holdwell/ui/components/select";

// 暂只支持简体中文；引入 i18n 时在此追加选项并接入持久化（electron-kit settings）
const LANGUAGE_OPTIONS = [{ label: "简体中文", value: "zh-CN" }];

/** 通用设置：常规分组（语言等） */
function GeneralPanel() {
  const [language, setLanguage] = useState(LANGUAGE_OPTIONS[0]!.value);

  return (
    // 顶部间距由布局的 48px 固定 header 提供，这里不再设置 padding-top
    <div className="flex flex-col gap-2 px-6 pb-6 pl-4">
      {/* 分组标签（对齐连接器面板：与卡片左缘平齐；上 20px 下 8px = mt-3 + 容器 gap-2） */}
      <p className="mt-3 text-sm leading-normal text-foreground/50">常规</p>

      <section className="flex items-center gap-3 rounded-xl bg-card px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium leading-normal">语言</div>
          <div className="mt-0.5 text-sm leading-normal text-foreground/50">
            界面显示语言
          </div>
        </div>
        <Select
          items={LANGUAGE_OPTIONS}
          value={language}
          onValueChange={(value) => setLanguage(value as string)}
        >
          <SelectTrigger className="w-36" aria-label="界面语言">
            <SelectValue />
          </SelectTrigger>
          {/* 关闭"选中项对齐触发器"（默认行为会让弹层叠在触发器上），改为常规的下方弹出 */}
          <SelectContent alignItemWithTrigger={false}>
            {LANGUAGE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </section>
    </div>
  );
}

export default GeneralPanel;
