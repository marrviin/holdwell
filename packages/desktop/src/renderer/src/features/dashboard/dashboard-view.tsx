import { useEffect, useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  LayoutDashboardIcon,
  PlusIcon,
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
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@holdwell/ui/components/empty";

import type { DashboardCard } from "./types";
import { DashboardCardItem } from "./dashboard-card";
import { useMasonryLayout } from "./use-masonry";
import { HeaderActions } from "../../layouts/main-layout";

/** 空状态提示词：复制给已连接的 agent，由它引导用户完成建卡（冷启动路径） */
const CREATE_PROMPT = `帮我在 HoldWell 仪表盘创建观测卡片。请引导我完成，不要自己猜：
1. 先问我想长期观测什么（指标数 / 趋势 / 明细表）；如果我不确定有什么可看，用 db_list_databases 和 db_describe_table 浏览现有数据，给我几个可选的观测方向；
2. 对每张要建的卡，先给我看 SQL（单条 SELECT，过滤/聚合/排序都写进去）和你打算的展示形态，等我确认；
3. 确认后用 dash_create 创建（排版口径：指标卡 display=metric，colSpan 1 / height 160；趋势/柱状图 line|bar，2 / 280；明细表 table，3-4 / 360+）；
4. 全部建完用 dash_list 验证布局，再汇报。`;

export function DashboardView() {
  const [cards, setCards] = useState<DashboardCard[] | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // 拖拽排序：dragId = 正在拖的卡；dropHint = 插入点语义（beforeId）。
  // undefined = 尚无落点，null = 画布空白处（移到末尾）
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<string | null | undefined>(
    undefined,
  );

  // 初始 dash_list；之后以主进程广播为准（UI 与 agent 的增删改都会推全量快照）
  useEffect(() => {
    void window.holdwell
      ?.dispatch("dash_list")
      .then((list) => setCards(list as DashboardCard[]));
    const unsubscribe = window.holdwell?.onDashboardCardsChanged?.((next) =>
      setCards(next),
    );
    return () => unsubscribe?.();
  }, []);

  const { ref, layout } = useMasonryLayout(cards ?? []);

  const dispatchCard = (name: string, input: Record<string, unknown>): void => {
    void window.holdwell?.dispatch(name, input).catch((err: unknown) => {
      // 布局调整的失败只影响展示参数，报给控制台即可；agent 建卡走广播无需处理
      console.error(`dashboard ${name} 失败`, err);
    });
  };

  const patch = (id: string, p: Record<string, unknown>): void =>
    dispatchCard("dash_update", { id, ...p });

  const move = (id: string, dir: "up" | "down"): void => {
    if (!cards) return;
    const idx = cards.findIndex((c) => c.id === id);
    if (idx < 0) return;
    // 上移 = 插到前一张之前；下移 = 越过下一张（插到再下一张之前，末尾则 beforeId=null）
    const beforeId =
      dir === "up"
        ? (cards[idx - 1]?.id ?? null)
        : (cards[idx + 2]?.id ?? null);
    dispatchCard("dash_update", { id, beforeId });
  };

  const remove = (id: string): void => dispatchCard("dash_delete", { id });

  // ---- 拖拽排序：落点（指针在目标卡左/右半边）换算成数组插入位，再映射为
  // beforeId 语义（剔除被拖卡自身后的下标）。drop 即 dash_update 重排，广播回流布局 ----

  const hintFor = (insertIdx: number): string | null => {
    const list = cards ?? [];
    const from = list.findIndex((c) => c.id === dragId);
    if (from < 0) return null;
    const adj = insertIdx - (from < insertIdx ? 1 : 0);
    return list.filter((c) => c.id !== dragId)[adj]?.id ?? null;
  };

  const placementDrop = (
    e: React.DragEvent,
    index: number,
    onCommit: (beforeId: string | null) => void,
  ): void => {
    if (!dragId) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    const rect = e.currentTarget.getBoundingClientRect();
    const insertIdx = e.clientX > rect.left + rect.width / 2 ? index + 1 : index;
    const beforeId = hintFor(insertIdx);
    // dragover 连续触发：落点没变不 setState，避免每帧重渲染
    if (e.type === "drop") {
      onCommit(beforeId);
      setDragId(null);
      setDropHint(undefined);
    } else if (beforeId !== dropHint) {
      setDropHint(beforeId);
    }
  };

  // 复制后按钮原地变「已复制」约 0.9s 再关闭，让用户看到反馈（对齐数据源新建交互）
  const copyAndClose = (): void => {
    void navigator.clipboard.writeText(CREATE_PROMPT).then(() => {
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
        setPromptOpen(false);
      }, 900);
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 页面级操作：portal 到顶部 header 右缘（拖拽区内，不放 tooltip）。
          无「刷新全部」——卡片挂载即现查，进入仪表盘（重挂载）即自动刷新；
          头部只留「添加卡片」，打开复制提示词对话框。 */}
      <HeaderActions side="left">
        <span className="ml-2 text-sm font-bold leading-5 text-foreground/90">
          仪表盘
        </span>
      </HeaderActions>
      <HeaderActions side="right">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="添加卡片"
          onClick={() => setPromptOpen(true)}
        >
          <PlusIcon />
        </Button>
      </HeaderActions>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-3 pb-6">
        {cards !== null && cards.length === 0 ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <LayoutDashboardIcon />
              </EmptyMedia>
              <EmptyTitle>还没有仪表盘卡片</EmptyTitle>
              <EmptyDescription>
                复制提示词发给已连接 HoldWell 的 Agent 完成创建
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size="sm" onClick={() => setPromptOpen(true)}>
                <CopyIcon />
                复制提示词
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <div
            ref={ref}
            // 拖拽期间 iframe 会吞掉 dragover 事件（目标变成 iframe 内部文档），
            // 统一关掉其指针事件，让落点命中卡片 wrapper
            className={`relative ${dragId ? "[&_iframe]:pointer-events-none" : ""}`}
            style={{ height: layout?.totalHeight ?? 0 }}
            // 卡片空白处拖过 = 插入点移到末尾；卡片自身的 dragover/drop 会 stopPropagation
            onDragOver={(e) => {
              if (!dragId) return;
              e.preventDefault();
              const onCard = (e.target as Element).closest?.("[data-card-slot]");
              if (!onCard && dropHint !== null) setDropHint(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId && dropHint === null) {
                dispatchCard("dash_update", { id: dragId, beforeId: null });
              }
              setDragId(null);
              setDropHint(undefined);
            }}
          >
            {layout?.placements.map((p, i) => {
              const dragging = dragId === p.card.id;
              // 指示线：hint 插入点在本卡左缘，或（移到末尾时）最后一张的右缘
              const leftLine = dropHint === p.card.id;
              const nextId = layout.placements[i + 1]?.card.id;
              const rightLine =
                dropHint !== undefined &&
                (dropHint === null ? i === layout.placements.length - 1 : nextId === dropHint);
              return (
                <div
                  key={p.card.id}
                  data-card-slot
                  draggable
                  onDragStart={(e) => {
                    setDragId(p.card.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", p.card.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setDropHint(undefined);
                  }}
                  onDragOver={(e) => placementDrop(e, i, () => {})}
                  onDrop={(e) =>
                    placementDrop(e, i, (beforeId) =>
                      // 移动的是被拖的卡（dragId），不是落点目标卡
                      dispatchCard("dash_update", { id: dragId, beforeId }),
                    )
                  }
                  className={`absolute cursor-grab active:cursor-grabbing ${
                    dragging ? "opacity-40" : ""
                  }`}
                  style={{ left: p.x, top: p.y, width: p.w, height: p.h }}
                >
                  {dragId && (leftLine || rightLine) ? (
                    <div
                      className={`absolute top-0 bottom-0 z-10 w-0.5 rounded-full bg-primary ${
                        leftLine ? "-left-2.5" : "-right-2.5"
                      }`}
                    />
                  ) : null}
                  <DashboardCardItem
                    card={p.card}
                    canMoveUp={i > 0}
                    canMoveDown={i < layout.placements.length - 1}
                    onPatch={(patchObj) => patch(p.card.id, patchObj)}
                    onMove={(dir) => move(p.card.id, dir)}
                    onDelete={() => remove(p.card.id)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      <AlertDialog open={promptOpen} onOpenChange={setPromptOpen}>
        <AlertDialogContent className="max-w-xl!">
          <AlertDialogHeader>
            <AlertDialogTitle>创建仪表盘卡片</AlertDialogTitle>
            <AlertDialogDescription>
              复制提示词发给已连接 HoldWell 的 Agent 完成创建
            </AlertDialogDescription>
          </AlertDialogHeader>
          <pre className="max-h-56 overflow-auto rounded-lg bg-muted/50 px-3 py-2.5 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground/80">
            {CREATE_PROMPT}
          </pre>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={copyAndClose} disabled={copied}>
              {copied ? (
                <>
                  <CheckIcon />
                  已复制
                </>
              ) : (
                "复制"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
