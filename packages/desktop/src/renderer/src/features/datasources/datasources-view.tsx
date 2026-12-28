import { useCallback, useEffect, useState } from "react";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import { PanelToggleProvider } from "./content-header";
import type { DbInfo, TableLite } from "./types";
import type { TaskInfo } from "../tasks/types";
import DatasourcesSidebar, {
  NEW_DB_PROMPT,
  type PromptDialog,
} from "./datasources-sidebar";
import DatasourcesPanel from "./datasources-panel";
import DatasourceDetail from "./datasource-detail";
import TaskDetail from "../tasks/task-detail";
import { ErrorBoundary } from "@/components/error-boundary";

export interface SelectedTable {
  db: string;
  table: string;
}

/** 数据源工作区：二级 sidebar（库分组 + 表列表）+ 右侧内容（总览 ↔ 表详情） */
function DatasourcesView() {
  const [dbs, setDbs] = useState<DbInfo[] | null>(null);
  const [tablesByDb, setTablesByDb] = useState<Record<string, TableLite[]>>({});
  const [selected, setSelected] = useState<SelectedTable | null>(null);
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

  // 数据库被删除后，落选中的表自动回到总览
  useEffect(() => {
    if (selected && dbs && !dbs.some((d) => d.name === selected.db)) {
      setSelected(null);
    }
  }, [dbs, selected]);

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

  /** 表与任务互斥选择：选其一清另一个 */
  const selectTable = (sel: SelectedTable) => {
    setSelected(sel);
    setSelectedTask(null);
  };
  const selectTask = (id: string) => {
    setSelectedTask(id);
    setSelected(null);
  };

  /** 点数据库卡片：展开到该库的第一张表 */
  const openDb = (name: string) => {
    const tables = tablesByDb[name];
    if (tables?.length) setSelected({ db: name, table: tables[0].name });
  };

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
              onOpen={openDb}
              onChanged={refresh}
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
