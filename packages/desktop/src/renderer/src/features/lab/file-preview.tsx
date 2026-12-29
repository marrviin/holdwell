import { useEffect, useState } from "react";
import { LoaderCircleIcon } from "lucide-react";

import type { LabFileContent, PreviewTab } from "./types";
import { renderMarkdown } from "./markdown";
import { TextContextMenu } from "./text-context-menu";

/**
 * 侧栏预览标签页内容：经 lab_read_file 取文件内容后按分组渲染——
 * markdown 用 markdown-it 渲染；html 经 holdwell-lab:// 协议进沙箱 iframe
 * （相对资源按文档路径解析、可加载本地 css/js/图片）；视频走本地媒体服务
 * （Range 分段）；图片 data URL 内嵌；其余按纯文本。
 */
export function FilePreview({
  tab,
  projectId,
  previewOrigin,
}: {
  tab: PreviewTab;
  projectId: string;
  /** 本地媒体服务基址（http://127.0.0.1:<port>/<token>，主进程注入） */
  previewOrigin: string | null;
}) {
  const [file, setFile] = useState<LabFileContent | { error: string } | null>(
    null,
  );

  useEffect(() => {
    setFile(null);
    void window.holdwell
      ?.dispatch("lab_read_file", { path: tab.path })
      .then((r) => setFile(r as LabFileContent))
      .catch((err: unknown) =>
        setFile({ error: err instanceof Error ? err.message : String(err) }),
      );
  }, [tab.path, tab.group]);

  // 视频不经 lab_read_file（20MB 二进制上限会挡掉多数 mp4）：走本地媒体服务
  // （127.0.0.1 回环 + token，原生支持 Range 拖进度条）；Chromium 媒体栈
  // 拒绝自定义协议，故不能用 holdwell-lab://
  if (tab.group === "video") {
    if (previewOrigin === null) {
      return (
        <div className="p-3 text-xs text-muted-foreground">
          媒体预览服务未就绪，请重启应用
        </div>
      );
    }
    return (
      <div className="flex h-full min-h-0 items-center justify-center p-3">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
        <video
          controls
          src={`${previewOrigin}/${projectId}/${encodeURI(tab.path)}`}
          className="max-h-full max-w-full"
        />
      </div>
    );
  }

  if (file === null) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <LoaderCircleIcon className="size-4 animate-spin" />
        加载中…
      </div>
    );
  }
  if ("error" in file) {
    return (
      <div className="p-3 text-xs text-destructive">读取失败：{file.error}</div>
    );
  }

  if (tab.group === "image") {
    return (
      <div className="flex h-full min-h-0 items-center justify-center p-3">
        <img
          src={`data:${file.mime};base64,${file.content}`}
          alt={file.name}
          className="max-h-full max-w-full object-contain"
        />
      </div>
    );
  }
  if (tab.group === "html") {
    return (
      <iframe
        src={`holdwell-lab://${projectId}/${encodeURI(tab.path)}`}
        title={file.name}
        className="h-full w-full border-0 bg-white"
        sandbox="allow-scripts"
      />
    );
  }
  if (tab.group === "markdown") {
    if (file.encoding !== "utf8") return <TextPreview file={file} />;
    return (
      <TextContextMenu
        trigger={
          <div
            style={{ userSelect: "text" }}
            className="h-full min-h-0 overflow-y-auto p-3 [&_.lb-md-twrap]:my-2 [&_.lb-md-twrap]:w-full [&_.lb-md-twrap]:overflow-x-auto [&_a]:text-primary [&_a]:underline [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-lg [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-base [&_h3]:mb-1.5 [&_h3]:mt-3 [&_h3]:text-sm [&_h4]:mb-1.5 [&_h4]:mt-3 [&_h4]:text-sm [&_h5]:mb-1.5 [&_h5]:mt-3 [&_h5]:text-sm [&_h6]:mb-1.5 [&_h6]:mt-3 [&_h6]:text-sm [&_hr]:my-3 [&_hr]:border-border [&_img]:max-w-full [&_img]:rounded [&_li]:text-sm [&_li]:leading-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_p]:text-sm [&_p]:leading-6 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:rounded-none [&_pre_code]:bg-transparent [&_pre_code]:px-0 [&_pre_code]:py-0.5 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_td]:align-top [&_th]:border [&_th]:border-border [&_th]:bg-muted/50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_th]:whitespace-nowrap [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_h1]:text-foreground [&_h2]:text-foreground [&_h3]:text-foreground [&_h4]:text-foreground [&_h5]:text-foreground [&_h6]:text-foreground"
        dangerouslySetInnerHTML={{
          __html: renderMarkdown(
            file.content,
            previewOrigin
              ? { assetBase: `${previewOrigin}/${projectId}` }
              : undefined,
          ),
        }}
          />
        }
      />
    );
  }
  return <TextPreview file={file} />;
}

function TextPreview({ file }: { file: LabFileContent }) {
  return (
    <TextContextMenu
      trigger={
        <div style={{ userSelect: "text" }} className="h-full min-h-0 overflow-auto p-3">
          {file.truncated ? (
            <p className="mb-2 text-xs text-muted-foreground">
              文件过大，仅显示前 {(file.content.length / 10000).toFixed(0)} 万字符
            </p>
          ) : null}
          <pre className="font-mono text-xs leading-5 whitespace-pre-wrap break-words text-foreground/90">
            {file.content}
          </pre>
        </div>
      }
    />
  );
}
