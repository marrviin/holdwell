import { useEffect, useState } from "react";
import { LoaderCircleIcon } from "lucide-react";

import type { LabFileContent, PreviewTab } from "./types";
import { MarkdownBody } from "./markdown-body";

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
      <MarkdownBody
        content={file.content}
        assetBase={
          previewOrigin !== null ? `${previewOrigin}/${projectId}` : undefined
        }
      />
    );
  }
  return <TextPreview file={file} />;
}

function TextPreview({ file }: { file: LabFileContent }) {
  return (
    <div
      style={{ userSelect: "text" }}
      className="h-full min-h-0 overflow-auto p-3"
    >
      {file.truncated ? (
        <p className="mb-2 text-xs text-muted-foreground">
          文件过大，仅显示前 {(file.content.length / 10000).toFixed(0)} 万字符
        </p>
      ) : null}
      <pre className="font-mono text-xs leading-5 whitespace-pre-wrap break-words text-foreground/90">
        {file.content}
      </pre>
    </div>
  );
}
