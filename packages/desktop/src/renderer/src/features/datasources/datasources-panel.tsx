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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@holdwell/ui/components/dialog";
import { Input } from "@holdwell/ui/components/input";

import { cleanDispatchError, dispatch } from "@/lib/dispatch";
import ContentHeader from "./content-header";
import { formatSize, type DbInfo } from "./types";

/** 数据源总览：内容 header（新建按钮）+ 数据库卡片网格；删除走确认对话框 */
function DatasourcesPanel({
  dbs,
  onOpen,
  onChanged,
}: {
  dbs: DbInfo[] | null;
  onOpen: (name: string) => void;
  onChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const create = async () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    setDialogError(null);
    try {
      await dispatch("db_create_database", { name });
      setDialogOpen(false);
      setNewName("");
      onChanged();
    } catch (e) {
      setDialogError(cleanDispatchError(e));
    } finally {
      setBusy(false);
    }
  };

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
      <ContentHeader title="总览">
        <Button
          size="sm"
          onClick={() => {
            setNewName("");
            setDialogError(null);
            setDialogOpen(true);
          }}
        >
          <PlusIcon />
          新建数据库
        </Button>
      </ContentHeader>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {error ? (
          <Alert variant="destructive" className="mb-3">
            <AlertTitle>{error}</AlertTitle>
          </Alert>
        ) : null}

        {/* 卡片网格 */}
        {dbs && dbs.length > 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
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
          <div className="rounded-xl bg-card px-4 py-3 text-sm text-foreground/50">
            还没有数据库，点击右上角「新建数据库」创建一个
          </div>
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

      {/* 新建数据库对话框 */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (open) {
            setNewName("");
            setDialogError(null);
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>新建数据库</DialogTitle>
            <DialogDescription>
              创建一个空的 SQLite 数据库，名称仅限字母、数字、-、_。
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            placeholder="数据库名称"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create();
            }}
          />
          {dialogError ? (
            <p className="text-sm text-destructive">{dialogError}</p>
          ) : null}
          <DialogFooter>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDialogOpen(false)}
            >
              取消
            </Button>
            <Button
              size="sm"
              disabled={!newName.trim() || busy}
              onClick={() => void create()}
            >
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default DatasourcesPanel;
