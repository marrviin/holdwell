import { useEffect, useMemo, useState } from "react";
import { Loader2Icon } from "lucide-react";

import type { DashboardCard, SqlResult } from "./types";
import { buildCardSrcDoc } from "./template";

/** 模板是否自带脚本（决定渲染通道与卡片 header 的脚本徽标） */
export function templateHasScript(template: string): boolean {
  return /<script\b/i.test(template);
}

/**
 * 自定义模板卡：查询结果注入 HTML 模板后渲染进 sandbox iframe。
 * - 无脚本：srcdoc + sandbox=""（全锁）；
 * - 含脚本：sandbox="allow-scripts"（仍不给 same-origin，opaque origin 拿不到宿主
 *   DOM 与 preload bridge），但 srcdoc 会继承宿主 CSP（script-src 'self'）挡掉内联
 *   脚本，所以文档经 dash_template_doc 放入 holdwell-template:// 协议、以响应自带
 *   的 CSP（放行内联脚本、禁网络请求）渲染。
 */
export function TemplateView({
  card,
  data,
}: {
  card: DashboardCard;
  data: SqlResult;
}) {
  const srcDoc = useMemo(
    () => buildCardSrcDoc(card.template, data),
    [card.template, data],
  );
  const hasScript = templateHasScript(card.template);
  const [docUrl, setDocUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!hasScript) return;
    let cancelled = false;
    setDocUrl(null);
    void window.holdwell
      ?.dispatch("dash_template_doc", { html: srcDoc })
      .then((res) => {
        if (!cancelled) setDocUrl((res as { url: string }).url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasScript, srcDoc]);

  if (hasScript) {
    return docUrl ? (
      <iframe
        className="h-full w-full border-0"
        sandbox="allow-scripts"
        src={docUrl}
        title={card.title}
      />
    ) : (
      <div className="flex h-full items-center justify-center">
        <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <iframe
      className="h-full w-full border-0"
      sandbox=""
      srcDoc={srcDoc}
      title={card.title}
    />
  );
}
