import { useEffect, useState } from "react";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@holdwell/ui/components/card";
import { Alert, AlertTitle } from "@holdwell/ui/components/alert";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@holdwell/ui/components/pagination";
import { Tabs, TabsList, TabsTrigger } from "@holdwell/ui/components/tabs";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import {
  PAGE_SIZE,
  type TableDetail,
  type TableMeta,
  type TablePage,
} from "./types";
import ContentHeader from "./content-header";
import TableGrid from "./table-grid";

/** 表详情：内容 header（中文名 + 表名 + 数据/结构切换）+ 描述 + 数据网格/结构 */
function DatasourceDetail({
  db,
  table,
  meta,
}: {
  db: string;
  table: string;
  meta?: TableMeta;
}) {
  const [tab, setTab] = useState<"data" | "schema">("data");
  const [offset, setOffset] = useState(0);
  const [orderBy, setOrderBy] = useState<string | null>(null);
  const [orderDir, setOrderDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState<TablePage | null>(null);
  const [detail, setDetail] = useState<TableDetail | null>(null);
  /** 列中文名/说明（数据页表头用；metaOnly 拉取，不触发大表 COUNT） */
  const [columnMeta, setColumnMeta] = useState<
    Record<string, { title?: string; description?: string }> | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const toColumnMeta = (d: TableDetail) =>
    Object.fromEntries(
      d.columns.map((c) => [
        c.name,
        { title: c.title, description: c.description },
      ]),
    );

  // 切表时拉轻量列元数据（metaOnly 跳过大表 COUNT），数据页表头即用
  useEffect(() => {
    setColumnMeta(null);
    dispatch<TableDetail>("db_describe_table", {
      database: db,
      table,
      metaOnly: true,
    })
      .then((d) => setColumnMeta(toColumnMeta(d)))
      .catch(() => setColumnMeta(null));
  }, [db, table]);

  // 按当前 tab 拉数据页或表结构
  useEffect(() => {
    setLoading(true);
    if (tab === "data") {
      dispatch<TablePage>("db_query_table", {
        database: db,
        table,
        offset,
        limit: PAGE_SIZE,
        orderBy: orderBy ?? undefined,
        orderDir,
      })
        .then((p) => {
          setPage(p);
          setError(null);
        })
        .catch((e) => setError(cleanDispatchError(e)))
        .finally(() => setLoading(false));
    } else {
      dispatch<TableDetail>("db_describe_table", { database: db, table })
        .then((d) => {
          setDetail(d);
          setColumnMeta(toColumnMeta(d));
          setError(null);
        })
        .catch((e) => setError(cleanDispatchError(e)))
        .finally(() => setLoading(false));
    }
  }, [db, table, tab, offset, orderBy, orderDir]);

  const sort = (column: string) => {
    if (orderBy === column) {
      setOrderDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setOrderBy(column);
      setOrderDir("asc");
    }
    setOffset(0);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 内容 header：表名 + 所属库 + 数据/结构切换 */}
      <ContentHeader
        title={
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate">{meta?.title ?? table}</span>
            {meta?.title ? (
              <span className="truncate font-mono text-xs font-normal text-muted-foreground">
                {table}
              </span>
            ) : null}
            <span className="shrink-0 text-xs font-normal text-muted-foreground">
              {db}
            </span>
          </span>
        }
      >
        <Tabs value={tab} onValueChange={(v) => setTab(v as "data" | "schema")}>
          <TabsList>
            <TabsTrigger value="data">数据</TabsTrigger>
            <TabsTrigger value="schema">结构</TabsTrigger>
          </TabsList>
        </Tabs>
      </ContentHeader>

      {meta?.description ? (
        <p className="shrink-0 border-b border-border px-4 py-2 text-xs leading-5 text-muted-foreground">
          {meta.description}
        </p>
      ) : null}

      {error ? (
        <Alert variant="destructive" className="mx-4 mt-2">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}

      {tab === "data" ? (
        <>
          <TableGrid
            columns={page?.columns ?? []}
            types={page?.types ?? []}
            rows={page?.rows ?? []}
            columnMeta={columnMeta ?? undefined}
            offset={offset}
            orderBy={orderBy}
            orderDir={orderDir}
            onSort={sort}
          />
          {/* 状态栏 */}
          <div className="flex h-9 shrink-0 items-center gap-3 border-t border-border px-3 text-xs text-muted-foreground">
            <span>
              显示第{" "}
              {page && page.rows.length > 0
                ? `${offset + 1}–${offset + page.rows.length}`
                : 0}
              行 / 共 {(page?.total ?? 0).toLocaleString()} 行
              {loading ? " · 加载中…" : ""}
            </span>
            <Pagination className="mr-0 ml-auto w-auto justify-start">
              <PaginationContent>
                <PaginationItem>
                  <PaginationPrevious
                    text="上一页"
                    size="sm"
                    onClick={(e) => {
                      e.preventDefault();
                      if (offset > 0 && !loading)
                        setOffset(Math.max(0, offset - PAGE_SIZE));
                    }}
                    className={`h-7 px-2 text-xs ${
                      offset <= 0 || loading
                        ? "pointer-events-none opacity-50"
                        : undefined
                    }`}
                  />
                </PaginationItem>
                <PaginationItem>
                  <PaginationNext
                    text="下一页"
                    size="sm"
                    onClick={(e) => {
                      e.preventDefault();
                      if (
                        page &&
                        offset + page.limit < page.total &&
                        !loading
                      )
                        setOffset(offset + PAGE_SIZE);
                    }}
                    className={`h-7 px-2 text-xs ${
                      !page || offset + page.limit >= page.total || loading
                        ? "pointer-events-none opacity-50"
                        : undefined
                    }`}
                  />
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          </div>
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
          {/* 列 */}
          <Card className="gap-2 py-4">
            <CardHeader>
              <CardTitle className="text-sm">列</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-[minmax(10rem,auto)_auto_auto_1fr] gap-x-6 gap-y-1 text-sm">
              <span className="text-xs text-muted-foreground">名称</span>
              <span className="text-xs text-muted-foreground">类型</span>
              <span className="text-xs text-muted-foreground">约束</span>
              <span className="text-xs text-muted-foreground">说明</span>
              {detail?.columns.map((c) => (
                <div key={c.name} className="contents">
                  <span className="flex min-w-0 flex-col justify-center">
                    {c.title ? (
                      <>
                        <span className="truncate">{c.title}</span>
                        <span className="truncate font-mono text-[10px] leading-4 text-muted-foreground">
                          {c.name}
                        </span>
                      </>
                    ) : (
                      <span className="truncate font-mono text-foreground/80">
                        {c.name}
                      </span>
                    )}
                  </span>
                  <span className="text-foreground/50">{c.type || "—"}</span>
                  <span className="text-foreground/50">
                    {[c.pk ? "主键" : null, c.notnull ? "NOT NULL" : null]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </span>
                  <span className="min-w-0 text-foreground/50">
                    {c.description ?? "—"}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
          {/* 索引 */}
          {detail && detail.indexes.length > 0 ? (
            <Card className="gap-2 py-4">
              <CardHeader>
                <CardTitle className="text-sm">索引</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1 text-sm text-foreground/70">
                {detail.indexes.map((idx) => (
                  <div key={idx.name} className="flex items-center gap-2">
                    <span className="font-mono text-xs">{idx.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {idx.unique ? "唯一" : "普通"} · {idx.columns.join(", ")}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
          {/* DDL */}
          {detail?.ddl ? (
            <Card className="gap-2 py-4">
              <CardHeader>
                <CardTitle className="text-sm">建表语句</CardTitle>
              </CardHeader>
              <CardContent>
                <pre className="overflow-auto whitespace-pre-wrap font-mono text-xs leading-5 text-foreground/70">
                  {detail.ddl}
                </pre>
              </CardContent>
            </Card>
          ) : null}
          {detail ? (
            <p className="text-sm text-foreground/50">共 {detail.rowCount} 行</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default DatasourceDetail;
