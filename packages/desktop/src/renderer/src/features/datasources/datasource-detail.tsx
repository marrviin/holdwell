import { useEffect, useMemo, useState } from "react";

import { Table2Icon } from "lucide-react";
import { Bar, CartesianGrid, ComposedChart, Line, XAxis } from "recharts";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@holdwell/ui/components/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@holdwell/ui/components/chart";
import { Alert, AlertTitle } from "@holdwell/ui/components/alert";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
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

/** 页码序列：首末页及其邻页 + 当前页 ±1，间隙超过 1 页用省略号（大表页数可能上千） */
function pageItems(current: number, total: number): (number | "ellipsis")[] {
  const want = [
    1,
    2,
    current - 1,
    current,
    current + 1,
    total - 1,
    total,
  ].filter((p) => p >= 1 && p <= total);
  const out: (number | "ellipsis")[] = [];
  let prev = 0;
  for (const p of [...new Set(want)].sort((a, b) => a - b)) {
    if (p - prev > 1) out.push("ellipsis");
    out.push(p);
    prev = p;
  }
  return out;
}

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
  const [columnMeta, setColumnMeta] = useState<Record<
    string,
    { title?: string; description?: string }
  > | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** 记录数趋势（结构页底部图）：按 created_at 日期的新增数 + 截至当日累计总数；
      表无 created_at 列则不展示 */
  const [trendData, setTrendData] = useState<
    { date: string; added: number; total: number }[] | null
  >(null);

  const toColumnMeta = (d: TableDetail) =>
    Object.fromEntries(
      d.columns.map((c) => [
        c.name,
        { title: c.title, description: c.description },
      ]),
    );

  const totalPages = page ? Math.max(1, Math.ceil(page.total / PAGE_SIZE)) : 1;
  /** 页码从 1 起；数据被删导致 offset 越界时夹到最后一页 */
  const currentPage = Math.min(Math.floor(offset / PAGE_SIZE) + 1, totalPages);
  const goToPage = (n: number) => setOffset((n - 1) * PAGE_SIZE);

  /** 单列唯一索引覆盖的列名（约束列展示"唯一"用） */
  const uniqueCols = useMemo(
    () =>
      new Set(
        (detail?.indexes ?? [])
          .filter((idx) => idx.unique && idx.columns.length === 1)
          .map((idx) => idx.columns[0]),
      ),
    [detail],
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
          // 行被删导致当前页越界时，回落到最后一页
          if (p.total > 0 && p.offset >= p.total) {
            setOffset(Math.floor((p.total - 1) / PAGE_SIZE) * PAGE_SIZE);
          }
          setPage(p);
          setError(null);
        })
        .catch((e: any) => setError(cleanDispatchError(e)))
        .finally(() => setLoading(false));
    } else {
      dispatch<TableDetail>("db_describe_table", { database: db, table })
        .then((d: any) => {
          setDetail(d);
          setColumnMeta(toColumnMeta(d));
          setError(null);
        })
        .catch((e: any) => setError(cleanDispatchError(e)))
        .finally(() => setLoading(false));
    }
  }, [db, table, tab, offset, orderBy, orderDir]);

  // 结构页：按 created_at 日期聚合新增数，累计得总记录数趋势（只读 SQL；
  // 表无 created_at 或查询失败则不展示）。每次进入结构页/切表时拉取一次
  useEffect(() => {
    if (tab !== "schema") return;
    if (!detail?.columns.some((c) => c.name === "created_at")) {
      setTrendData(null);
      return;
    }
    let cancelled = false;
    const ident = `"${table.replace(/"/g, '""')}"`;
    dispatch<{ rows: Record<string, unknown>[] }>("db_execute_sql", {
      database: db,
      sql: `SELECT substr(created_at, 1, 10) AS d, COUNT(*) AS n FROM ${ident} GROUP BY d ORDER BY d`,
      limit: 1000,
    })
      .then((r: any) => {
        if (cancelled) return;
        const byDate = new Map<string, number>();
        for (const row of r.rows) {
          byDate.set(String(row["d"]), Number(row["n"]));
        }
        // 展示窗口：最近一次入库日期往前 30 天，无新增日期补 0；
        // total 为截至当日的历史累计（窗口之前的日期为 0 或此前已有记录的累计）
        const dates = [...byDate.keys()].sort();
        const out: { date: string; added: number; total: number }[] = [];
        if (dates.length > 0) {
          let cum = 0;
          const end = new Date(dates[dates.length - 1]);
          for (let i = 29; i >= 0; i--) {
            const day = new Date(end);
            day.setDate(end.getDate() - i);
            const key = day.toISOString().slice(0, 10);
            const added = byDate.get(key) ?? 0;
            cum += added;
            out.push({ date: key, added, total: cum });
          }
        }
        setTrendData((prev) =>
          JSON.stringify(prev) === JSON.stringify(out) ? prev : out,
        );
      })
      .catch(() => {
        if (!cancelled) setTrendData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [db, table, tab, detail]);

  const trendChartConfig = {
    added: { label: "新增记录数", color: "var(--chart-1)" },
    total: { label: "总记录数", color: "var(--chart-2)" },
  } satisfies ChartConfig;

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
            {/* <span className="shrink-0 text-xs font-normal text-muted-foreground">
              {db}
            </span> */}
            {meta?.title ? (
              <div className="flex gap-0.5 truncate font-mono text-xs font-normal text-muted-foreground">
                <span>{db}</span>
                <span>·</span>
                <span>{table}</span>
              </div>
            ) : null}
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

      {/* 顶部表信息卡（仅结构标签页）：图标 + 标题/标识/描述 + 右侧行数与列数指标 */}
      {tab === "schema" ? (
        <div className="shrink-0 px-4 pt-3">
          <Card className="gap-1 py-3">
            <CardContent className="flex items-center gap-4">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent">
                <Table2Icon className="size-5 text-foreground" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate text-sm font-medium">
                    {meta?.title ?? table}
                  </span>
                  <span className="truncate font-mono text-xs font-normal text-muted-foreground">
                    {db} · {table}
                  </span>
                </div>
                {meta?.description ? (
                  <p className="truncate text-xs text-muted-foreground">
                    {meta.description}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-5">
                <span className="flex items-baseline gap-1 tabular-nums">
                  <span className="text-lg font-semibold leading-none">
                    {page ? page.total.toLocaleString() : "—"}
                  </span>
                  <span className="text-xs leading-none text-muted-foreground">
                    行
                  </span>
                </span>
                <span className="flex items-baseline gap-1 tabular-nums">
                  <span className="text-lg font-semibold leading-none">
                    {detail ? detail.columns.length : "—"}
                  </span>
                  <span className="text-xs leading-none text-muted-foreground">
                    列
                  </span>
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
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
                : 0}{" "}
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
                      if (currentPage > 1 && !loading)
                        goToPage(currentPage - 1);
                    }}
                    className={`h-7 px-2 text-xs ${
                      currentPage <= 1 || loading
                        ? "pointer-events-none opacity-50"
                        : undefined
                    }`}
                  />
                </PaginationItem>
                {pageItems(currentPage, totalPages).map((it, i) =>
                  it === "ellipsis" ? (
                    <PaginationItem key={`gap-${i}`}>
                      <PaginationEllipsis className="size-7" />
                    </PaginationItem>
                  ) : (
                    <PaginationItem key={it}>
                      <PaginationLink
                        href="#"
                        size="icon-sm"
                        isActive={it === currentPage}
                        onClick={(e) => {
                          e.preventDefault();
                          if (it !== currentPage && !loading) goToPage(it);
                        }}
                        className={`h-7 min-w-7 px-1 text-xs ${
                          it !== currentPage && loading
                            ? "pointer-events-none opacity-50"
                            : undefined
                        }`}
                      >
                        {it}
                      </PaginationLink>
                    </PaginationItem>
                  ),
                )}
                <PaginationItem>
                  <PaginationNext
                    text="下一页"
                    size="sm"
                    onClick={(e) => {
                      e.preventDefault();
                      if (currentPage < totalPages && !loading)
                        goToPage(currentPage + 1);
                    }}
                    className={`h-7 px-2 text-xs ${
                      currentPage >= totalPages || loading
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
          {/* 列：shrink-0 保证卡片高度由内容决定，超出走容器滚动。
              名称/编码/默认各自独立一列，约束列只放 主键/NOT NULL/唯一；
              min-w-max 保证窄容器下不压缩列，卡片内横向滚动 */}
          <Card className="shrink-0 gap-2 overflow-x-auto py-4">
            <CardHeader>
              <CardTitle className="text-sm">表结构</CardTitle>
            </CardHeader>
            <CardContent className="grid w-full min-w-max grid-cols-[minmax(6rem,auto)_auto_auto_auto_auto_minmax(12rem,1fr)] items-center gap-x-6 gap-y-1 text-sm">
              <span className="text-xs text-muted-foreground">名称</span>
              <span className="text-xs text-muted-foreground">编码</span>
              <span className="text-xs text-muted-foreground">类型</span>
              <span className="text-xs text-muted-foreground">约束</span>
              <span className="text-xs text-muted-foreground">默认</span>
              <span className="text-xs text-muted-foreground">说明</span>
              {detail?.columns.map((c) => (
                <div key={c.name} className="contents">
                  <span className="min-w-0 truncate">{c.title ?? "—"}</span>
                  <span className="min-w-0 truncate font-mono text-[13px] text-foreground/80">
                    {c.name}
                  </span>
                  <span className="text-foreground/50">{c.type || "—"}</span>
                  <span className="text-foreground/50">
                    {[
                      c.pk ? "主键" : null,
                      c.notnull ? "NOT NULL" : null,
                      uniqueCols.has(c.name) ? "唯一" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </span>
                  <span className="font-mono text-xs text-foreground/50">
                    {c.dflt ?? "—"}
                  </span>
                  <span className="min-w-0 text-foreground/50">
                    {c.description ?? "—"}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
          {/* 记录数趋势：柱 = 按日期新增，线 = 累计总记录数；最近 30 天 */}
          {trendData && trendData.some((d) => d.added > 0 || d.total > 0) ? (
            <Card className="shrink-0 gap-2 py-4">
              <CardHeader>
                <CardTitle className="text-sm">
                  记录数趋势（最近 30 天）
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ChartContainer
                  config={trendChartConfig}
                  className="h-[180px] w-full"
                >
                  <ComposedChart
                    data={trendData}
                    margin={{ left: 0, right: 8 }}
                  >
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="date"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                      minTickGap={32}
                      tickFormatter={(v: string) => v.slice(5)}
                    />
                    <ChartTooltip
                      content={<ChartTooltipContent indicator="line" />}
                    />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Bar dataKey="added" fill="var(--color-added)" radius={3} />
                    <Line
                      dataKey="total"
                      type="monotone"
                      stroke="var(--color-total)"
                      strokeWidth={2}
                      dot={false}
                    />
                  </ComposedChart>
                </ChartContainer>
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default DatasourceDetail;
