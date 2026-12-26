import { useCallback, useEffect, useState } from "react";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import { PanelToggleProvider } from "./content-header";
import type { DbInfo, TableLite } from "./types";
import DatasourcesSidebar from "./datasources-sidebar";
import DatasourcesPanel from "./datasources-panel";
import DatasourceDetail from "./datasource-detail";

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

  const refresh = useCallback(() => {
    dispatch<DbInfo[]>("list_databases")
      .then(async (list) => {
        setDbs(list);
        const entries = await Promise.all(
          list.map(async (db) => {
            const tables = await dispatch<TableLite[]>("list_tables", {
              database: db.name,
            }).catch(() => [] as TableLite[]);
            return [db.name, tables] as const;
          }),
        );
        setTablesByDb(Object.fromEntries(entries));
      })
      .catch((e) => setLoadError(cleanDispatchError(e)));
  }, []);
  useEffect(refresh, [refresh]);

  // 数据库被删除后，落选中的表自动回到总览
  useEffect(() => {
    if (selected && dbs && !dbs.some((d) => d.name === selected.db)) {
      setSelected(null);
    }
  }, [dbs, selected]);

  /** 点数据库卡片：展开到该库的第一张表 */
  const openDb = (name: string) => {
    const tables = tablesByDb[name];
    if (tables?.length) setSelected({ db: name, table: tables[0].name });
  };

  return (
    <div className="flex h-full min-h-0">
      <DatasourcesSidebar
        dbs={dbs}
        tablesByDb={tablesByDb}
        selected={selected}
        onSelect={setSelected}
        open={panelOpen}
      />
      <section className="flex min-w-0 flex-1 flex-col">
        <PanelToggleProvider
          open={panelOpen}
          toggle={() => setPanelOpen((o) => !o)}
        >
          {loadError ? (
            <p className="p-4 text-sm text-destructive">{loadError}</p>
          ) : null}
          {selected ? (
            <DatasourceDetail
              key={`${selected.db}/${selected.table}`}
              db={selected.db}
              table={selected.table}
            />
          ) : (
            <DatasourcesPanel dbs={dbs} onOpen={openDb} onChanged={refresh} />
          )}
        </PanelToggleProvider>
      </section>
    </div>
  );
}

export default DatasourcesView;
