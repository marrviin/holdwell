import { useEffect, useState } from "react";
import {
  BookTextIcon,
  CheckIcon,
  LoaderCircleIcon,
  PlusIcon,
} from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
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
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@holdwell/ui/components/empty";
import { ScrollArea } from "@holdwell/ui/components/scroll-area";

import { MarkdownBody } from "./markdown-body";
import type { LabLogMeta, LabProjectInfo } from "./types";

/** 记录日志的提示词模板：复制给已连接 HoldWell 的 agent，由它汇总素材并写入。
 *  项目名/id/目录都写死进提示词，并要求显式传 projectId——
 *  agent 执行时激活项目可能已被切换，不能依赖"当前项目" */
export const writeLogPrompt = (project: LabProjectInfo): string =>
  `请为我在 HoldWell 为实验项目「${project.name}」记录一篇今天的实验日志。

项目信息：projectId=${project.id}，工作区目录 ${project.dir}。
后续所有 lab_* 命令都显式传这个 projectId，不要依赖当前激活项目。

定位：实验日志是可发布的设计笔记（公众号/小红书水准），不是 changelog——
改了哪些文件让 git 说，日志只写 git 说不出来的部分。

流程：
1. 先收集素材：lab_list_artifacts（带 projectId）看最近产物，结合我们这轮对话里做过的改动、运行的任务（需要时用 task_list / task_history 查执行记录）；
2. 写成一篇第一人称的文章：钩子式标题，开场用故事或测试性场景引入，正文每节一个可迁移的判断/立场并配真实经历做证据；技术术语配浅显比喻（假定读者不懂开发）；结尾留开放问题或互动钩子；实现细节（文件名/命令/机制）最多一笔带过；
3. 用 lab_write_log 写入（带 projectId）：title 是给读者的钩子不是主题概括，date 用今天；该项目今天已有日志（lab_list_logs 里有）就传它的 logId 更新，不要重复新建；
4. 日志如需配图，把图片文件放进该日志的文章目录（数据目录 logs/<日志id>/ 下），正文用文件名引用（如 ![说明](xxx.png)），日志面板会自动加载显示；
5. 写完汇报日志标题与要点。`;

/** ISO 时间 → 本地时区 HH:mm（非法时间原样返回） */
function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 实验日志列表（右侧侧栏日志视图）：按实验日期倒序展示；点击条目经
 * onOpen 在侧栏标签条打开日志标签页（与文件预览标签同轨）。
 * 底部「记录日志」按钮复制提示词给 agent，由 agent 经 lab_write_log 写入，
 * 面板本身只读。
 */
export function LogPanel({
  promptText,
  onOpen,
}: {
  /** 记录日志提示词（lab-view 按当前项目拼好传入） */
  promptText: string;
  /** 点击一条日志：在侧栏标签条打开 */
  onOpen: (log: LabLogMeta) => void;
}) {
  const [logs, setLogs] = useState<LabLogMeta[] | null>(null);
  // 记录日志提示词对话框（空状态与列表底部按钮共用）
  const [promptOpen, setPromptOpen] = useState(false);
  // 复制后按钮短暂显示「已复制」，再关对话框让用户看到反馈
  const [copied, setCopied] = useState(false);

  const copyPrompt = (): void => {
    void navigator.clipboard.writeText(promptText);
    setCopied(true);
    setTimeout(() => {
      setCopied(false);
      setPromptOpen(false);
    }, 900);
  };

  useEffect(() => {
    void window.holdwell
      ?.dispatch("lab_list_logs", {})
      .then((r) => setLogs((r as { logs: LabLogMeta[] }).logs))
      .catch(() => setLogs([]));
  }, []);

  if (logs === null) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <LoaderCircleIcon className="size-4 animate-spin" />
      </div>
    );
  }
  return (
    <>
      {logs.length === 0 ? (
        <Empty className="h-full">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookTextIcon />
            </EmptyMedia>
            <EmptyTitle>还没有实验日志</EmptyTitle>
            <EmptyDescription>
              复制提示词发给已连接 HoldWell 的 Agent 记录日志
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => setPromptOpen(true)}>
              <PlusIcon />
              记录日志
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex h-full flex-col">
          {/* 行头：与文件树的项目名行同款式 */}
          <div className="px-4 pt-3 pb-2 text-sm font-bold leading-5 text-foreground/90">
            实验日志
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              {logs.length}
            </span>
          </div>
          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-1.5 px-1.5 pb-1.5">
              {logs.map((log) => (
                <button
                  key={log.id}
                  type="button"
                  onClick={() => onOpen(log)}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-hover"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent">
                    <BookTextIcon className="size-4 text-foreground" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-foreground/90">
                      {log.title}
                    </span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {log.date} · 更新 {formatTime(log.updatedAt)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </ScrollArea>
          {/* 列表底部固定入口：与空状态同一动作 */}
          <div className="p-2">
            <Button
              variant="outline"
              className="w-full"
              onClick={() => setPromptOpen(true)}
            >
              <PlusIcon />
              记录日志
            </Button>
          </div>
        </div>
      )}
      {/* 提示词复制对话框（与数据源新建入口同款）：复制给 agent 执行 */}
      <AlertDialog open={promptOpen} onOpenChange={setPromptOpen}>
        <AlertDialogContent className="max-w-xl!">
          <AlertDialogHeader>
            <AlertDialogTitle>记录实验日志</AlertDialogTitle>
            <AlertDialogDescription>
              复制提示词发给已连接 HoldWell 的 Agent 记录日志
            </AlertDialogDescription>
          </AlertDialogHeader>
          <pre className="max-h-56 overflow-auto rounded-lg bg-muted/50 px-3 py-2.5 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground/80">
            {promptText}
          </pre>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={copyPrompt} disabled={copied}>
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
    </>
  );
}

/**
 * 日志详情（侧栏标签条里的日志标签页内容）：标题/日期 + 正文 markdown
 * 渲染（与文件预览同管线）；导航由标签条完成，无返回钮。
 */
export function LogDetail({
  logId,
  projectId,
  previewOrigin,
}: {
  logId: string;
  projectId: string;
  previewOrigin: string | null;
}) {
  const [data, setData] = useState<{
    log: LabLogMeta;
    content: string;
  } | null>(null);

  useEffect(() => {
    void window.holdwell
      ?.dispatch("lab_read_log", { logId })
      .then((r) => setData(r as { log: LabLogMeta; content: string }))
      .catch(() => setData(null));
  }, [logId]);

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 select-text">
        {data !== null ? (
          <MarkdownBody
            content={data.content}
            assetBase={
              previewOrigin !== null
                ? `${previewOrigin}/logs/${projectId}/${logId}`
                : undefined
            }
          />
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <LoaderCircleIcon className="size-4 animate-spin" />
          </div>
        )}
      </div>
    </div>
  );
}
