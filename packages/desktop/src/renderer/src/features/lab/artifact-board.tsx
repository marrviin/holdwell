import { useEffect, useState } from "react";
import {
  FileTextIcon,
  FlaskConicalIcon,
  GlobeIcon,
  ImageIcon,
  VideoIcon,
} from "lucide-react";

import { Card, CardContent } from "@holdwell/ui/components/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@holdwell/ui/components/empty";

import type { ArtifactGroup, LabArtifact } from "./types";
import { FileContextMenu } from "./file-context-menu";
import { StarButton } from "./star-button";

/** 分组展示顺序与文案；空分组不渲染 */
const GROUPS: {
  key: ArtifactGroup;
  label: string;
  icon: typeof FileTextIcon;
}[] = [
  { key: "markdown", label: "Markdown 文档", icon: FileTextIcon },
  { key: "html", label: "HTML 页面", icon: GlobeIcon },
  { key: "image", label: "图片", icon: ImageIcon },
  { key: "video", label: "视频", icon: VideoIcon },
];

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** ISO 时间 → 本地时区 YYYY-MM-DD HH:mm:ss（非法时间原样返回） */
function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * 实验产物看板：递归扫描工作区，按类型（md/html/图片/视频）分组展示，
 * 总览网格口径（auto-fill 280px）+ Card 卡片；卡片点击用系统默认应用打开。
 * key 传 dir：更换工作区后重挂、重新扫描。
 */
export function ArtifactBoard({
  dir,
  onOpenFile,
}: {
  dir: string;
  /** 点击产物卡片：在右侧边栏打开预览标签 */
  onOpenFile?: (file: { path: string; name: string }) => void;
}) {
  const [data, setData] = useState<{
    artifacts: LabArtifact[];
    truncated: boolean;
  } | null>(null);

  // 星标切换后本地更新状态并重排（与主进程同口径：加星在前、其余修改时间倒序）
  const handleStarToggle = (path: string, starred: boolean): void => {
    setData((prev) => {
      if (!prev) return prev;
      const artifacts = prev.artifacts.map((a) =>
        a.path === path ? { ...a, starred } : a,
      );
      artifacts.sort((a, b) => {
        if (a.starred !== b.starred) return a.starred ? -1 : 1;
        return b.modifiedAt.localeCompare(a.modifiedAt);
      });
      return { ...prev, artifacts };
    });
  };

  useEffect(() => {
    void window.holdwell
      ?.dispatch("lab_list_artifacts")
      .then((r) =>
        setData(r as { artifacts: LabArtifact[]; truncated: boolean }),
      )
      .catch(() => setData({ artifacts: [], truncated: false }));
  }, []);

  if (data === null) return null;

  if (data.artifacts.length === 0) {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FlaskConicalIcon />
          </EmptyMedia>
          <EmptyTitle>还没有实验产物</EmptyTitle>
          <EmptyDescription>该项目下的实验产物会展示在这</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const byGroup = new Map<ArtifactGroup, LabArtifact[]>();
  for (const a of data.artifacts) {
    const list = byGroup.get(a.group);
    if (list) list.push(a);
    else byGroup.set(a.group, [a]);
  }

  return (
    <div className="h-full overflow-y-auto px-6 pt-3 pb-6">
      {data.truncated ? (
        <p className="mb-3 text-xs text-muted-foreground">
          工作区产物过多，仅展示最近修改的前 {data.artifacts.length} 个
        </p>
      ) : null}
      {GROUPS.map((g) => {
        const entries = byGroup.get(g.key);
        if (!entries || entries.length === 0) return null;
        return (
          <section key={g.key} className="mb-6 last:mb-0">
            <div className="mb-3 flex items-center gap-1.5 ml-1">
              <span className="text-sm font-medium">{g.label}</span>
              <span className="text-xs text-muted-foreground">
                {entries.length}
              </span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
              {entries.map((a) => (
                <ArtifactCard
                  key={a.path}
                  rootDir={dir}
                  artifact={a}
                  icon={<g.icon />}
                  onOpen={onOpenFile}
                  onStarToggle={(starred) => handleStarToggle(a.path, starred)}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ArtifactCard({
  rootDir,
  artifact,
  icon,
  onOpen,
  onStarToggle,
}: {
  rootDir: string;
  artifact: LabArtifact;
  icon: React.ReactNode;
  onOpen?: (file: { path: string; name: string }) => void;
  onStarToggle?: (starred: boolean) => void;
}) {
  return (
    <FileContextMenu
      rootDir={rootDir}
      path={artifact.path}
      name={artifact.name}
      kind="file"
      starred={artifact.starred}
      onStarToggle={onStarToggle}
      trigger={
        <Card
          className="group cursor-pointer transition-colors hover:bg-hover"
          onClick={() => onOpen?.({ path: artifact.path, name: artifact.name })}
        >
          <CardContent className="px-3 py-2.5">
            <div className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-foreground [&_svg]:size-5">
                {icon}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">
                  {artifact.name}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {formatDateTime(artifact.modifiedAt)} ·{" "}
                  {formatSize(artifact.size)}
                </div>
              </div>
              <StarButton
                path={artifact.path}
                starred={artifact.starred}
                onStarToggle={onStarToggle ?? (() => {})}
              />
            </div>
          </CardContent>
        </Card>
      }
    />
  );
}
