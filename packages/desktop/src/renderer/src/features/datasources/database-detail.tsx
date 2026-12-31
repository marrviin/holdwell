import { useEffect, useMemo, useState } from "react";
import { ArrowUpRightIcon, DatabaseIcon } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import {
  Canvas,
  CanvasControls,
  CanvasEdge,
  CanvasNode,
  CanvasNodeAction,
  CanvasNodeContent,
  CanvasNodeDescription,
  CanvasNodeHeader,
  CanvasNodeTitle,
} from "@holdwell/ui/components/canvas";
import { Card, CardContent } from "@holdwell/ui/components/card";

import { dispatch } from "@/lib/dispatch";
import ContentHeader from "./content-header";
import {
  formatSize,
  type DbInfo,
  type TableDetail,
  type TableLite,
} from "./types";

/** 表间关联：source.from 引用 target.to */
interface Relation {
  source: string;
  target: string;
  from: string;
  to: string;
}

const NODE_W = 240;

/** 数据库详情页：数据库信息 + 表关系画布（节点为各表字段，边为外键/命名推断的关联） */
function DatabaseDetail({
  db,
  tables,
  onOpenTable,
}: {
  db: DbInfo;
  /** undefined = 表列表还在加载 */
  tables: TableLite[] | undefined;
  onOpenTable: (table: string) => void;
}) {
  const [details, setDetails] = useState<Record<string, TableDetail>>({});

  // 逐表拉轻量结构（metaOnly 跳过大表 COUNT），供画布节点展示字段与推断关联
  const tableKey = tables?.map((t) => t.name).join(",") ?? "";
  useEffect(() => {
    setDetails({});
    if (!tables?.length) return;
    let cancelled = false;
    for (const t of tables) {
      void dispatch<TableDetail>("db_describe_table", {
        database: db.name,
        table: t.name,
        metaOnly: true,
      })
        .then((d) => {
          if (cancelled) return;
          setDetails((prev) => ({ ...prev, [t.name]: d }));
        })
        .catch(() => {
          if (cancelled) return;
          // 单表结构读取失败不应让画布永远停在加载态
          setDetails((prev) => ({
            ...prev,
            [t.name]: {
              columns: [],
              indexes: [],
              foreignKeys: [],
              ddl: "",
              rowCount: -1,
            },
          }));
        });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db.name, tableKey]);

  const relations = useMemo<Relation[]>(() => {
    if (!tables) return [];
    const names = new Set(tables.map((t) => t.name));
    const out = new Map<string, Relation>();
    const add = (source: string, target: string, from: string, to: string) => {
      if (source === target || !names.has(target)) return;
      const key = `${source}->${target}`;
      if (!out.has(key)) out.set(key, { source, target, from, to });
    };
    for (const t of tables) {
      const d = details[t.name];
      if (!d) continue;
      // 显式外键约束优先
      for (const fk of d.foreignKeys ?? []) {
        add(t.name, fk.table, fk.from, fk.to || "id");
      }
      // 启发式：列名形如 <其它表名>_id / <单数>_id，且目标表存在
      for (const c of d.columns) {
        const lower = c.name.toLowerCase();
        if (!lower.endsWith("_id")) continue;
        const prefix = lower.slice(0, -3);
        for (const other of tables) {
          if (other.name === t.name) continue;
          const n = other.name.toLowerCase();
          const candidates = [
            n,
            n.replace(/s$/, ""),
            /s$/.test(n) ? n : `${n}s`,
          ];
          if (candidates.includes(prefix)) {
            add(t.name, other.name, c.name, "id");
            break;
          }
        }
      }
    }
    return [...out.values()];
  }, [tables, details]);

  /** 每张表作为 source 时被引用的列（节点内标 FK） */
  const fkColsByTable = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    for (const r of relations) {
      (map[r.source] ??= new Set()).add(r.from);
    }
    return map;
  }, [relations]);

  // 画布节点坐标：无关联时网格排布；有关联时按有向层次（引用方在左、被引用方在右）
  const positions = useMemo(() => {
    const names = (tables ?? []).map((t) => t.name);
    const pos: Record<string, { x: number; y: number }> = {};
    if (names.length === 0) return pos;
    const heightOf = (name: string) =>
      88 + (details[name]?.columns.length ?? 4) * 22;

    if (relations.length === 0) {
      const cols = Math.min(3, names.length);
      let y = 0;
      for (let i = 0; i < names.length; i += cols) {
        const row = names.slice(i, i + cols);
        const rowH = Math.max(...row.map(heightOf));
        row.forEach((name, j) => {
          pos[name] = { x: j * (NODE_W + 80), y };
        });
        y += rowH + 56;
      }
      return pos;
    }

    const depth: Record<string, number> = Object.fromEntries(
      names.map((n) => [n, 0]),
    );
    for (let iter = 0; iter < names.length; iter++) {
      let changed = false;
      for (const r of relations) {
        if (depth[r.target] < depth[r.source] + 1) {
          depth[r.target] = depth[r.source] + 1;
          changed = true;
        }
      }
      if (!changed) break;
    }
    const minDepth = Math.min(...names.map((n) => depth[n]));
    const byDepth = new Map<number, string[]>();
    for (const n of names) {
      const d = depth[n] - minDepth;
      (byDepth.get(d) ?? byDepth.set(d, []).get(d)!).push(n);
    }
    for (const [d, list] of byDepth) {
      let y = 0;
      for (const name of list) {
        pos[name] = { x: d * (NODE_W + 120), y };
        y += heightOf(name) + 48;
      }
    }
    return pos;
  }, [tables, details, relations]);

  const allDetailsLoaded =
    tables !== undefined && tables.every((t) => details[t.name] !== undefined);

  return (
    <>
      <ContentHeader
        title={
          <>
            {db.title ?? db.name}
            {db.title ? (
              <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">
                {db.name}
              </span>
            ) : null}
          </>
        }
      />

      {/* 纵向 flex：信息卡/标题定高，画布占满剩余高度并随窗口自适应 */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4 overflow-hidden">
        {/* 数据库信息 */}
        <Card className="shrink-0 gap-1 py-3">
          <CardContent className="flex items-center gap-4">
            {/* 左：图标 + 标题（标识在标题右侧）/ 描述 */}
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent">
              <DatabaseIcon className="size-5 text-foreground" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="truncate text-sm font-medium">
                  {db.title ?? db.name}
                </span>
                {db.title ? (
                  <span className="truncate font-mono text-xs font-normal text-muted-foreground">
                    {db.name}
                  </span>
                ) : null}
              </div>
              {db.description ? (
                <p className="truncate text-xs text-muted-foreground">
                  {db.description}
                </p>
              ) : null}
            </div>
            {/* 右：表数量 / 大小 横向指标（数值大、单位小号灰） */}
            <div className="flex shrink-0 items-center gap-5">
              <span className="flex items-baseline gap-1 tabular-nums">
                <span className="text-lg font-semibold leading-none">
                  {db.tableCount < 0 ? "?" : db.tableCount}
                </span>
                <span className="text-xs leading-none text-muted-foreground">
                  张表
                </span>
              </span>
              <span className="flex items-baseline gap-1 tabular-nums">
                <span className="text-lg font-semibold leading-none">
                  {formatSize(db.sizeBytes).split(" ")[0]}
                </span>
                <span className="text-xs leading-none text-muted-foreground">
                  {formatSize(db.sizeBytes).split(" ")[1]}
                </span>
              </span>
            </div>
          </CardContent>
        </Card>

        {/* 各表与表关系（流程图画布） */}
        <div className="flex shrink-0 items-center justify-between gap-2">
          <p className="text-sm leading-normal text-foreground/50">
            数据表与关系
          </p>
        </div>

        {tables === undefined ? (
          <p className="text-sm leading-normal text-foreground/50">表加载中…</p>
        ) : tables.length === 0 ? (
          <p className="text-sm leading-normal text-foreground/50">
            空数据库，还没有数据表
          </p>
        ) : !allDetailsLoaded ? (
          // 等所有表结构就绪再挂画布：节点高度稳定后 fitView 一次居中，避免异步撑高被裁切
          <p className="text-sm leading-normal text-foreground/50">
            表结构加载中…
          </p>
        ) : (
          <div className="min-h-0 flex-1">
            <Canvas fitView fitViewOnResize>
              {relations.map((r) => (
                <CanvasEdge
                  key={`${r.source}->${r.target}`}
                  source={r.source}
                  target={r.target}
                  type="animated"
                />
              ))}
              {tables.map((t) => {
                const detail = details[t.name];
                const fkCols = fkColsByTable[t.name];
                const pos = positions[t.name] ?? { x: 0, y: 0 };
                return (
                  <CanvasNode
                    key={t.name}
                    id={t.name}
                    x={pos.x}
                    y={pos.y}
                    className="w-60"
                  >
                    <CanvasNodeHeader>
                      <CanvasNodeTitle>{t.title ?? t.name}</CanvasNodeTitle>
                      <CanvasNodeDescription className="font-mono">
                        {t.name} ·{" "}
                        {t.rowCount < 0 ? "?" : t.rowCount.toLocaleString()} 行
                      </CanvasNodeDescription>
                      <CanvasNodeAction>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`打开表 ${t.name}`}
                          title="打开表"
                          onClick={() => onOpenTable(t.name)}
                        >
                          <ArrowUpRightIcon />
                        </Button>
                      </CanvasNodeAction>
                    </CanvasNodeHeader>
                    <CanvasNodeContent className="px-3 py-2">
                      {detail ? (
                        <ul className="flex flex-col gap-1">
                          {detail.columns.map((c) => (
                            <li
                              key={c.name}
                              className="flex items-center gap-1.5 text-xs leading-normal"
                              title={c.description || undefined}
                            >
                              <span
                                className={`min-w-0 truncate ${
                                  c.pk
                                    ? "font-medium text-foreground"
                                    : "text-foreground/80"
                                }`}
                              >
                                {c.title ?? c.name}
                              </span>
                              {c.title ? (
                                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                  {c.name}
                                </span>
                              ) : null}
                              {c.pk ? (
                                <span className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">
                                  PK
                                </span>
                              ) : null}
                              {fkCols?.has(c.name) ? (
                                <span className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">
                                  FK
                                </span>
                              ) : null}
                              <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
                                {c.type}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-xs leading-normal text-muted-foreground">
                          字段加载中…
                        </span>
                      )}
                    </CanvasNodeContent>
                  </CanvasNode>
                );
              })}
              <CanvasControls />
            </Canvas>
          </div>
        )}
      </div>
    </>
  );
}

export default DatabaseDetail;
