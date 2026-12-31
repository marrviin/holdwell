import { DatabaseIcon, PlusIcon } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import { Card, CardContent } from "@holdwell/ui/components/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@holdwell/ui/components/empty";

import ContentHeader from "./content-header";
import { type DbInfo } from "./types";

/** 数据源总览：内容 header + 数据库卡片网格。
 *  新建入口：空状态 Empty 的按钮（复用二级 sidebar 的提示词对话框） */
function DatasourcesPanel({
  dbs,
  onOpen,
  onNewDatabase,
}: {
  dbs: DbInfo[] | null;
  onOpen: (name: string) => void;
  onNewDatabase: () => void;
}) {
  return (
    <>
      <ContentHeader title="总览"></ContentHeader>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {/* 卡片网格 */}
        {dbs && dbs.length > 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
            {dbs.map((db) => (
              <Card
                key={db.name}
                className="cursor-pointer py-4 transition-colors hover:bg-hover"
                onClick={() => onOpen(db.name)}
              >
                <CardContent className="flex items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent">
                    <DatabaseIcon className="size-5 text-foreground" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1.5">
                      <span className="min-w-0 truncate text-sm font-medium leading-normal">
                        {db.title ?? db.name}
                      </span>
                      {db.title ? (
                        <span className="shrink-0 font-mono text-xs leading-normal text-muted-foreground">
                          {db.name}
                        </span>
                      ) : null}
                    </div>
                    {db.description ? (
                      <div className="mt-0.5 truncate text-xs leading-normal text-muted-foreground">
                        {db.description}
                      </div>
                    ) : null}
                  </div>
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
    </>
  );
}

export default DatasourcesPanel;
