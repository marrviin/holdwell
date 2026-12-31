import { useCallback, useEffect, useState } from "react";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import { PanelToggleProvider } from "./content-header";
import type { DbInfo, TableLite } from "./types";
import type { TaskInfo } from "../tasks/types";
import DatasourcesSidebar, {
  NEW_DB_PROMPT,
  NEW_TASK_PROMPT,
  type PromptDialog,
} from "./datasources-sidebar";
import DatasourcesPanel from "./datasources-panel";
import DatasourceDetail from "./datasource-detail";
import DatabaseDetail from "./database-detail";
import TaskDetail from "../tasks/task-detail";
import { ErrorBoundary } from "@/components/error-boundary";

export interface SelectedTable {
  db: string;
  table: string;
}

/** 新建入口请求信号（AppShell：⌘N/命令面板/通知入口触发）；nonce 变化即打开对应对话框 */
export type NewPromptRequest = { kind: "task" | "db"; nonce: number } | null;

/** 数据源工作区：二级 sidebar（库分组 + 表列表）+ 右侧内容（总览 ↔ 表详情） */
function DatasourcesView({
  newPrompt = null,
  focusTaskId = null,
  onFocusTaskHandled,
}: {
  /** 全局入口（⌘N/命令面板）请求打开新建对话框 */
  newPrompt?: NewPromptRequest;
  /** 通知点击等回跳：选中并打开该任务 */
  focusTaskId?: string | null;
  onFocusTaskHandled?: () => void;
} = {}) {
  const [dbs, setDbs] = useState<DbInfo[] | null>(null);
  const [tablesByDb, setTablesByDb] = useState<Record<string, TableLite[]>>({});
  const [selected, setSelected] = useState<SelectedTable | null>(null);
  // 数据库详情页当前打开的库（与表/任务选择互斥，共用右侧内容区）
  const [selectedDb, setSelectedDb] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  // 数据任务：列表 + 选中态（与表选择互斥，共用右侧内容区）
  const [tasks, setTasks] = useState<TaskInfo[] | null>(null);
  const [selectedTask, setSelectedTask] = useState<string | null>(null);
  // 新建入口对话框（提示词复制）：二级 sidebar 与总览 Empty 按钮共用
  const [promptDialog, setPromptDialog] = useState<PromptDialog>(null);

  const refresh = useCallback(() => {
    dispatch<DbInfo[]>("db_list_databases")
      .then((list) => {
        setDbs(list);
        // 逐库渐进填充：大库数行数（千万行级 COUNT(*)）可能要十几秒，
        // 小库先显示，不等最慢的库
        for (const db of list) {
          dispatch<TableLite[]>("db_list_tables", { database: db.name })
            .catch(() => [] as TableLite[])
            .then((tables) => {
              setTablesByDb((prev) => ({ ...prev, [db.name]: tables }));
            });
        }
      })
      .catch((e) => setLoadError(cleanDispatchError(e)));
  }, []);
  useEffect(refresh, [refresh]);

  // 缓存先回旧行数，后台重数完成后主进程推送新值
  useEffect(() => {
    if (!window.holdwell?.onDatasourcesTablesUpdated) return;
    return window.holdwell.onDatasourcesTablesUpdated(({ database, tables }) => {
      setTablesByDb((prev) => ({ ...prev, [database]: tables }));
    });
  }, []);

  // 数据库被删除后，落选中的表 / 数据库页自动回到总览
  useEffect(() => {
    if (!dbs) return;
    if (selected && !dbs.some((d) => d.name === selected.db)) {
      setSelected(null);
    }
    if (selectedDb && !dbs.some((d) => d.name === selectedDb)) {
      setSelectedDb(null);
    }
  }, [dbs, selected, selectedDb]);

  // 任务列表：初始拉取 + 主进程广播（运行开始/进度/结束/停止）实时刷新
  useEffect(() => {
    dispatch<TaskInfo[]>("task_list")
      .then(setTasks)
      .catch(() => setTasks([]));
    if (!window.holdwell?.onTasksChanged) return;
    return window.holdwell.onTasksChanged((list) =>
      setTasks(list as unknown as TaskInfo[]),
    );
  }, []);

  // 全局入口（⌘N/命令面板）请求新建对话框
  useEffect(() => {
    if (!newPrompt) return;
    setPromptDialog({
      title: newPrompt.kind === "task" ? "新建数据任务" : "新建数据库",
      text: newPrompt.kind === "task" ? NEW_TASK_PROMPT : NEW_DB_PROMPT,
    });
  }, [newPrompt]);

  // 通知点击等回跳：任务列表就绪后选中目标任务，并通知上层已消费
  useEffect(() => {
    if (!focusTaskId || !tasks) return;
    if (tasks.some((t) => t.id === focusTaskId)) {
      setSelectedTask(focusTaskId);
      setSelected(null);
    }
    onFocusTaskHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTaskId, tasks]);

  /** 表与任务互斥选择：选其一清另一个 */
  const selectTable = (sel: SelectedTable) => {
    setSelected(sel);
    setSelectedTask(null);
    setSelectedDb(null);
  };
  const selectTask = (id: string) => {
    setSelectedTask(id);
    setSelected(null);
    setSelectedDb(null);
  };
  /** 打开数据库页面（二级 sidebar 库行右侧动作） */
  const openDbPage = (name: string) => {
    setSelectedDb(name);
    setSelected(null);
    setSelectedTask(null);
  };

  /** 点数据库卡片：打开该数据库的概览页 */

  const selectedMeta = selected
    ? tablesByDb[selected.db]?.find((t) => t.name === selected.table)
    : undefined;

  return (
    <div className="flex h-full min-h-0">
      <DatasourcesSidebar
        dbs={dbs}
        tablesByDb={tablesByDb}
        selected={selected}
        onSelect={selectTable}
        selectedDb={selectedDb}
        onOpenDbPage={openDbPage}
        tasks={tasks}
        selectedTaskId={selectedTask}
        onSelectTask={selectTask}
        open={panelOpen}
        promptDialog={promptDialog}
        onPromptDialogChange={setPromptDialog}
      />
      <section className="flex min-w-0 flex-1 flex-col">
        <PanelToggleProvider
          open={panelOpen}
          toggle={() => setPanelOpen((o) => !o)}
        >
          {loadError ? (
            <p className="p-4 text-sm text-destructive">{loadError}</p>
          ) : null}
          {selectedTask && tasks?.some((t) => t.id === selectedTask) ? (
            <ErrorBoundary key={selectedTask}>
              <TaskDetail
                key={selectedTask}
                task={tasks.find((t) => t.id === selectedTask)!}
              />
            </ErrorBoundary>
          ) : selectedDb && dbs?.some((d) => d.name === selectedDb) ? (
            <DatabaseDetail
              key={`db:${selectedDb}`}
              db={dbs.find((d) => d.name === selectedDb)!}
              tables={tablesByDb[selectedDb]}
              onOpenTable={(table) => selectTable({ db: selectedDb, table })}
            />
          ) : selected ? (
            <DatasourceDetail
              key={`${selected.db}/${selected.table}`}
              db={selected.db}
              table={selected.table}
              meta={selectedMeta}
            />
          ) : (
            <DatasourcesPanel
              dbs={dbs}
              onOpen={openDbPage}
              onNewDatabase={() =>
                setPromptDialog({ title: "新建数据库", text: NEW_DB_PROMPT })
              }
            />
          )}
        </PanelToggleProvider>
      </section>
    </div>
  );
}

export default DatasourcesView;
