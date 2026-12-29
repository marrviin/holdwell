import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type { LabFullState, LabProjectInfo } from "./types";

/**
 * 实验室共享状态：项目列表 + 激活项目。侧边栏二级菜单（app.tsx）与
 * 实验室视图（lab-view）共用同一份状态，切换/添加立即生效。
 */
interface LabStore {
  /** 完整状态；null = 尚未从主进程取回 */
  state: LabFullState | null;
  /** 当前激活项目（activeId 失效时回退第一个）；无项目时为 null */
  active: LabProjectInfo | null;
  /** 弹系统目录选择对话框添加新项目（选中即激活） */
  addProject: () => void;
  /** 切换激活项目 */
  setActive: (id: string) => void;
}

const LabStoreContext = createContext<LabStore | null>(null);

export function LabStoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LabFullState | null>(null);

  useEffect(() => {
    void window.holdwell
      ?.dispatch("lab_get_dir")
      .then((s) => setState(s as LabFullState));
  }, []);

  // 有项目但无激活项（首次迁移/激活项目被移除）：回退到第一个
  useEffect(() => {
    if (state !== null && state.activeId === null && state.projects.length > 0) {
      void window.holdwell
        ?.dispatch("lab_set_active", { id: state.projects[0].id })
        .then((s) => setState(s as LabFullState));
    }
  }, [state]);

  const addProject = useCallback(() => {
    void window.holdwell
      ?.dispatch("lab_pick_dir")
      .then((s) => setState(s as LabFullState));
  }, []);

  const setActive = useCallback((id: string) => {
    // 乐观更新（菜单即时高亮），主进程回包后以落盘状态为准
    setState((prev) => (prev ? { ...prev, activeId: id } : prev));
    void window.holdwell
      ?.dispatch("lab_set_active", { id })
      .then((s) => setState(s as LabFullState));
  }, []);

  const value = useMemo<LabStore>(() => {
    const active = state
      ? (state.projects.find((p) => p.id === state.activeId) ??
        state.projects[0] ??
        null)
      : null;
    return { state, active, addProject, setActive };
  }, [state, addProject, setActive]);

  return (
    <LabStoreContext.Provider value={value}>{children}</LabStoreContext.Provider>
  );
}

export function useLabStore(): LabStore {
  const store = useContext(LabStoreContext);
  if (store === null) {
    throw new Error("useLabStore 必须在 LabStoreProvider 内使用");
  }
  return store;
}
