import { useCallback, useEffect, useState } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronsDownIcon,
  ChevronsUpIcon,
  FileCode2Icon,
  InboxIcon,
  Loader2Icon,
  MinusIcon,
  RefreshCwIcon,
  StretchHorizontalIcon,
  Trash2Icon,
} from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@holdwell/ui/components/alert-dialog";
import { Button } from "@holdwell/ui/components/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@holdwell/ui/components/card";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@holdwell/ui/components/context-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@holdwell/ui/components/empty";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@holdwell/ui/components/tooltip";

import {
  HEIGHT_MAX,
  HEIGHT_MIN,
  type DashboardCard as DashboardCardModel,
  type SqlResult,
} from "./types";
import { MetricView } from "./card-views/metric-view";
import { TableView } from "./card-views/table-view";
import { ChartView } from "./card-views/chart-view";
import { TemplateView, templateHasScript } from "./template-view";

export interface DashboardCardItemProps {
  card: DashboardCardModel;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onPatch: (patch: Record<string, unknown>) => void;
  onMove: (dir: "up" | "down") => void;
  onDelete: () => void;
}

interface CardDataState {
  loading: boolean;
  data: SqlResult | null;
  error: string | null;
  fetchedAt: Date | null;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/** 卡片自持查询状态：挂载 / SQL 定义变化 / 定时器触发现查（进入仪表盘 = 重挂载 = 自动刷新） */
function useCardData(
  card: DashboardCardModel,
): CardDataState & { query: () => Promise<void> } {
  const [state, setState] = useState<CardDataState>({
    loading: true,
    data: null,
    error: null,
    fetchedAt: null,
  });

  const query = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const res = (await window.holdwell?.dispatch("db_execute_sql", {
        database: card.database,
        sql: card.sql,
        limit: card.limit,
      })) as SqlResult;
      setState({
        loading: false,
        data: res,
        error: null,
        fetchedAt: new Date(),
      });
    } catch (err) {
      setState({
        loading: false,
        data: null,
        error: errorMessage(err),
        fetchedAt: new Date(),
      });
    }
  }, [card.database, card.sql, card.limit]);

  useEffect(() => {
    void query();
  }, [query]);

  useEffect(() => {
    if (!card.refreshSecs) return;
    const timer = setInterval(() => void query(), card.refreshSecs * 1000);
    return () => clearInterval(timer);
  }, [card.refreshSecs, query]);

  return { ...state, query };
}

export function DashboardCardItem({
  card,
  canMoveUp,
  canMoveDown,
  onPatch,
  onMove,
  onDelete,
}: DashboardCardItemProps) {
  const { loading, data, error, query } = useCardData(card);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const content = (() => {
    if (error) {
      return (
        <div className="flex h-full min-h-0 flex-col justify-center gap-1 overflow-auto">
          <div className="text-xs font-medium text-destructive">查询失败</div>
          <div className="text-xs break-all text-muted-foreground">{error}</div>
        </div>
      );
    }
    if (!data) {
      return (
        <div className="flex h-full items-center justify-center">
          <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
        </div>
      );
    }
    if (data.rows.length === 0) {
      return (
        <Empty className="h-full">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <InboxIcon />
            </EmptyMedia>
            <EmptyTitle>查询无结果</EmptyTitle>
            <EmptyDescription>SQL 定义了，但目前没有匹配数据</EmptyDescription>
          </EmptyHeader>
        </Empty>
      );
    }
    if (card.template.trim()) return <TemplateView card={card} data={data} />;
    if (card.display === "metric") return <MetricView data={data} />;
    if (card.display === "table") return <TableView data={data} />;
    return <ChartView display={card.display} data={data} />;
  })();

  return (
    <ContextMenu>
      <ContextMenuTrigger className="h-full w-full text-left">
        {/* py-0 去掉 Card 自带的上下 16px：header 固定 h-12 且垂直居中，内容区补回底部间距 */}
        <Card className="flex h-full flex-col gap-3 overflow-hidden py-0">
          {/* 覆盖 CardHeader 的 items-start / CardAction 的 self-start：
              标题与右侧图标按钮垂直居中（icon-sm 32px 高于 text-sm 行高） */}
          <CardHeader className="h-12 shrink-0 items-center content-center">
            <CardTitle className="text-sm">{card.title}</CardTitle>
            <CardAction className="flex items-center gap-2 self-center row-span-1">
              {card.template.trim() && templateHasScript(card.template) ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span
                        aria-label="模板含脚本"
                        className="flex text-muted-foreground"
                      >
                        <FileCode2Icon className="size-3.5" />
                      </span>
                    }
                  />
                  <TooltipContent>模板含脚本</TooltipContent>
                </Tooltip>
              ) : null}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`刷新「${card.title}」`}
                onClick={() => void query()}
                className="text-muted-foreground"
              >
                <RefreshCwIcon
                  className={loading ? "animate-spin" : undefined}
                />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="min-h-0 flex-1 pb-4">{content}</CardContent>
        </Card>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem
          disabled={card.colSpan >= 4}
          onSelect={() => onPatch({ colSpan: card.colSpan + 1 })}
        >
          <StretchHorizontalIcon />
          加宽一列
        </ContextMenuItem>
        <ContextMenuItem
          disabled={card.colSpan <= 1}
          onSelect={() => onPatch({ colSpan: card.colSpan - 1 })}
        >
          <MinusIcon />
          缩窄一列
        </ContextMenuItem>
        <ContextMenuItem
          disabled={card.height >= HEIGHT_MAX}
          onSelect={() => onPatch({ height: card.height + 80 })}
        >
          <ChevronsUpIcon />
          增高 80px
        </ContextMenuItem>
        <ContextMenuItem
          disabled={card.height <= HEIGHT_MIN}
          onSelect={() => onPatch({ height: card.height - 80 })}
        >
          <ChevronsDownIcon />
          降低 80px
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!canMoveUp} onSelect={() => onMove("up")}>
          <ArrowUpIcon />
          上移
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!canMoveDown}
          onSelect={() => onMove("down")}
        >
          <ArrowDownIcon />
          下移
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onSelect={() => setConfirmDelete(true)}
        >
          <Trash2Icon />
          删除
        </ContextMenuItem>
      </ContextMenuContent>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除卡片「{card.title}」？</AlertDialogTitle>
            <AlertDialogDescription>
              移除后画布不再显示；查询定义将一并删除，可让 agent 重建。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmDelete(false);
                onDelete();
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ContextMenu>
  );
}
