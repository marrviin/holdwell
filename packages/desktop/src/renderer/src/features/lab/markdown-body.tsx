import { renderMarkdown } from "./markdown";

/**
 * markdown 正文渲染容器（文件预览与实验日志详情共用）：
 * markdown-it 渲染 + 统一排版类；assetBase 为本地媒体服务基址 + 项目 id
 * （http://127.0.0.1:<port>/<token>/<projectId>），相对路径图片经它取图。
 */
export function MarkdownBody({
  content,
  assetBase,
}: {
  content: string;
  assetBase?: string;
}) {
  return (
    <div
      style={{ userSelect: "text" }}
      className="h-full min-h-0 overflow-y-auto p-3 [&_.lb-md-twrap]:my-2 [&_.lb-md-twrap]:w-full [&_.lb-md-twrap]:overflow-x-auto [&_a]:text-primary [&_a]:underline [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-lg [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-base [&_h3]:mb-1.5 [&_h3]:mt-3 [&_h3]:text-sm [&_h4]:mb-1.5 [&_h4]:mt-3 [&_h4]:text-sm [&_h5]:mb-1.5 [&_h5]:mt-3 [&_h5]:text-sm [&_h6]:mb-1.5 [&_h6]:mt-3 [&_h6]:text-sm [&_hr]:my-3 [&_hr]:border-border [&_img]:max-w-full [&_img]:rounded [&_li]:text-sm [&_li]:leading-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_p]:text-sm [&_p]:leading-6 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:rounded-none [&_pre_code]:bg-transparent [&_pre_code]:px-0 [&_pre_code]:py-0.5 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_td]:align-top [&_th]:border [&_th]:border-border [&_th]:bg-muted/50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_th]:whitespace-nowrap [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_h1]:text-foreground [&_h2]:text-foreground [&_h3]:text-foreground [&_h4]:text-foreground [&_h5]:text-foreground [&_h6]:text-foreground"
      dangerouslySetInnerHTML={{
        __html: renderMarkdown(content, assetBase ? { assetBase } : undefined),
      }}
    />
  );
}
