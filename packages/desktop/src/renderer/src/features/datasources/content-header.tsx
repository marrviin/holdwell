import { createContext, useContext, type ReactNode } from "react";
import { SquarePaddingLeftIcon } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import { useSidebar } from "@holdwell/ui/components/sidebar";

/** 二级 sidebar 开合状态由工作区视图提供，ContentHeader 据此渲染常驻开关按钮 */
const PanelToggleContext = createContext<{
  open: boolean;
  toggle: () => void;
} | null>(null);

export function PanelToggleProvider({
  open,
  toggle,
  children,
}: {
  open: boolean;
  toggle: () => void;
  children: ReactNode;
}) {
  return (
    <PanelToggleContext.Provider value={{ open, toggle }}>
      {children}
    </PanelToggleContext.Provider>
  );
}

/** 内容区各页面共用的独立 header（WorkBuddy 式多列工作区）：
 *  h-14 拖拽带 + 二级 sidebar 开合按钮（有二级 sidebar 时常驻）+ 标题 + 操作。
 *  padding-left 同步过渡（与 sidebar 宽度动画同曲线）：应用 sidebar 收起且
 *  二级面板关闭时标题让位红绿灯，开合动画全程不滑入红绿灯区。 */
function ContentHeader({
  title,
  children,
}: {
  title: ReactNode;
  children?: ReactNode;
}) {
  const panel = useContext(PanelToggleContext);
  const { state } = useSidebar();
  const appCollapsed = state === "collapsed";
  // 应用 sidebar 收起且二级面板关闭时，本列顶到窗口左缘，标题需让位红绿灯
  // （应用 sidebar 的展开按钮由二级 sidebar header 负责，这里只放面板开关）
  const needSafe = appCollapsed && (!panel || !panel.open);
  return (
    <header
      className={`app-drag flex h-14 shrink-0 items-center gap-2 border-b border-border transition-[padding-left] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
        needSafe ? "pl-[calc(var(--mac-safe)+16px)]" : "pl-4"
      } pr-4`}
    >
      {panel ? (
        <Button
          variant="ghost"
          size="icon-sm"
          className="app-no-drag text-muted-foreground"
          aria-label={panel.open ? "收起表面板" : "展开表面板"}
          onClick={panel.toggle}
        >
          <SquarePaddingLeftIcon />
        </Button>
      ) : null}
      <span className="min-w-0 truncate text-sm font-semibold">{title}</span>
      <div className="app-no-drag ml-auto flex shrink-0 items-center gap-2">
        {children}
      </div>
    </header>
  );
}

export default ContentHeader;
