import {
  RadioGroup,
  RadioGroupItem,
} from "@holdwell/ui/components/radio-group";

import { useAppearance, type ThemeMode } from "@/hooks/use-appearance";
import { ThemePreview } from "./theme-preview";

const OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
];

/** 外观设置：主题风格三选一（WorkBuddy 式预览卡 + 单选），切换即时生效并持久化 */
function AppearancePanel() {
  const { theme, setTheme } = useAppearance();

  return (
    // 顶部间距由布局的 48px 固定 header 提供，这里不再设置 padding-top
    <div className="flex flex-col gap-2 px-6 pb-6 pl-4">
      {/* 分组标签（对齐通用/连接器面板：与卡片左缘平齐，上 20px 下 8px） */}
      <p className="mt-3 text-sm leading-normal text-foreground/50">主题</p>

      <section className="rounded-xl bg-card px-4 py-4">
        <RadioGroup
          value={theme}
          onValueChange={(value) => setTheme(value as ThemeMode)}
          className="flex gap-3"
          aria-label="主题风格"
        >
          {OPTIONS.map((opt) => {
            const selected = theme === opt.value;
            return (
              <label
                key={opt.value}
                className={`flex min-w-0 flex-1 cursor-pointer flex-col gap-2 rounded-lg border p-2 transition-colors duration-150 ${
                  selected
                    ? "border-foreground/25 bg-accent/40"
                    : "border-transparent hover:bg-accent/30"
                }`}
              >
                <span className="block overflow-hidden rounded-md">
                  <ThemePreview mode={opt.value} />
                </span>
                <span className="flex items-center gap-2 px-1 pb-0.5">
                  <RadioGroupItem value={opt.value} aria-label={opt.label} />
                  <span className="text-sm leading-normal">{opt.label}</span>
                </span>
              </label>
            );
          })}
        </RadioGroup>
      </section>
    </div>
  );
}

export default AppearancePanel;