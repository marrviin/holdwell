import { useCallback, useEffect, useState } from "react";

import { dispatch } from "@/lib/dispatch";

export type ThemeMode = "light" | "dark" | "system";

export interface AppearanceState {
  theme: ThemeMode;
  effective: "light" | "dark";
}

function initial(): AppearanceState {
  return (
    window.holdwell?.appearanceInitial() ?? { theme: "system", effective: "light" }
  );
}

/** 两个窗口（主窗口/设置窗口）共用的主题状态：
 * 初始值同步取自 nativeTheme，变化经主进程广播同步，切换走 set_appearance 命令。 */
export function useAppearance() {
  const [state, setState] = useState<AppearanceState>(initial);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", state.effective === "dark");
  }, [state.effective]);

  useEffect(() => {
    return window.holdwell?.onAppearanceChanged((next) => setState(next));
  }, []);

  const setTheme = useCallback((theme: ThemeMode) => {
    void dispatch<AppearanceState>("set_appearance", { theme })
      .then(setState)
      .catch(() => {
        // 命令失败保持原状态；广播机制会兜底同步
      });
  }, []);

  return { ...state, setTheme };
}