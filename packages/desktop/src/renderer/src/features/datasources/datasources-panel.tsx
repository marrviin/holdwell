import { useState } from "react";
import { DatabaseIcon, PlusIcon, Trash2Icon } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@holdwell/ui/components/card";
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
import { Alert, AlertTitle } from "@holdwell/ui/components/alert";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@holdwell/ui/components/empty";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import ContentHeader from "./content-header";
import { formatSize, type DbInfo } from "./types";

/** 数据源总览：内容 header + 数据库卡片网格；删除走确认对话框。
 *  新建入口：空状态 Empty 的按钮（复用二级 sidebar 的提示词对话框） */
function DatasourcesPanel({
  dbs,
  onOpen,
  onChanged,
  onNewDatabase,
}: {
  dbs: DbInfo[] | null;
  onOpen: (name: string) => void;
  onChanged: () => void;
  onNewDatabase: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const remove = async (name: string) => {
    setError(null);
    try {
      await dispatch("db_delete_database", { name });
      onChanged();
    } catch (e) {
      setError(cleanDispatchError(e));
    }
  };

  return (
    <>
      <ContentHeader title="总览"></ContentHeader>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {error ? (
          <Alert variant="destructive" className="mb-3">
            <AlertTitle>{error}</AlertTitle>
          </Alert>
        ) : null}

        {/* 卡片网格 */}
        {dbs && dbs.length > 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
            {dbs.map((db) => (
              <Card
                key={db.name}
                className="cursor-pointer gap-2 py-4 transition-colors hover:bg-card/70"
                onClick={() => onOpen(db.name)}
              >
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <DatabaseIcon className="size-5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      {db.title ?? db.name}
                    </span>
                  </CardTitle>
                  <CardAction>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="text-muted-foreground"
                      aria-label={`删除 ${db.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteTarget(db.name);
                      }}
                    >
                      <Trash2Icon />
                    </Button>
                  </CardAction>
                </CardHeader>
                <CardContent className="text-sm leading-normal text-foreground/50">
                  {formatSize(db.sizeBytes)} ·{" "}
                  {db.tableCount < 0 ? "?" : db.tableCount} 张表
                </CardContent>
                {db.description ? (
                  <CardContent className="truncate text-xs text-muted-foreground">
                    {db.description}
                  </CardContent>
                ) : null}
                <CardContent className="text-xs text-muted-foreground">
                  {db.title ? (
                    <span className="font-mono">{db.name} · </span>
                  ) : null}
                  创建于 {db.createdAt}
                </CardContent>
              </Card>
            ))}
          </div>
        ) : null}

        {dbs && dbs.length === 0 ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <DatabaseIcon />
              </EmptyMedia>
              <EmptyTitle>还没有数据库</EmptyTitle>
              <EmptyDescription>
                复制提示词发给已连接 HoldWell 的 Agent 完成创建
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size="sm" onClick={onNewDatabase}>
                <PlusIcon />
                新建数据库
              </Button>
            </EmptyContent>
          </Empty>
        ) : null}
      </div>

      {/* 删除数据库确认对话框 */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除数据库「{deleteTarget}」？</AlertDialogTitle>
            <AlertDialogDescription>
              数据库文件会被移入 .trash 目录备份，应用内将不再显示。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = deleteTarget;
                setDeleteTarget(null);
                if (target) void remove(target);
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export default DatasourcesPanel;
