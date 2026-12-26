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
import { PAGE_SIZE, type TableDetail, type TablePage } from "./types";
import ContentHeader from "./content-header";
import TableGrid from "./table-grid";

/** 表详情：内容 header（表名 + 数据/结构切换）+ 数据网格 + 状态栏 */
function DatasourceDetail({ db, table }: { db: string; table: string }) {
  const [tab, setTab] = useState<"data" | "schema">("data");
  const [offset, setOffset] = useState(0);
  const [orderBy, setOrderBy] = useState<string | null>(null);
  const [orderDir, setOrderDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState<TablePage | null>(null);
  const [detail, setDetail] = useState<TableDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // 按当前 tab 拉数据页或表结构
  useEffect(() => {
    setLoading(true);
    if (tab === "data") {
      dispatch<TablePage>("query_table", {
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
      dispatch<TableDetail>("describe_table", { database: db, table })
        .then((d) => {
          setDetail(d);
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
          <span className="flex items-baseline gap-2">
            {table}
            <span className="text-xs font-normal text-muted-foreground">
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
            <CardContent className="grid grid-cols-[1fr_auto_auto] gap-x-6 gap-y-1 text-sm">
              <span className="text-xs text-muted-foreground">名称</span>
              <span className="text-xs text-muted-foreground">类型</span>
              <span className="text-xs text-muted-foreground">约束</span>
              {detail?.columns.map((c) => (
                <div key={c.name} className="contents">
                  <span className="truncate font-mono text-foreground/80">
                    {c.name}
                  </span>
                  <span className="text-foreground/50">{c.type || "—"}</span>
                  <span className="text-foreground/50">
                    {[c.pk ? "主键" : null, c.notnull ? "NOT NULL" : null]
                      .filter(Boolean)
                      .join(" · ") || "—"}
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
