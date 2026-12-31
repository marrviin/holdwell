import { useEffect, useState } from "react";
import {
  CloudOffIcon,
  CloudUploadIcon,
  FolderOpenIcon,
  RefreshCwIcon,
} from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import { Input } from "@holdwell/ui/components/input";

type DataSyncConfig = {
  root: string;
  gitReady: boolean;
  remoteUrl: string | null;
};

type DataStorage = {
  dirBytes: number;
  diskTotal: number | null;
  diskFree: number | null;
};

type DataSyncRecord = {
  hash: string;
  message: string;
  date: string;
  pushed: boolean;
};

/** ISO 时间 → 本地「YYYY-MM-DD HH:mm」 */
function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 字节格式化：<100 保留两位小数，>=100 保留一位（对齐 WorkBuddy「1.40 GB / 926.3 GB」） */
function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`;
}

/** 数据管理（数据与安全）：展示 ~/.holdwell 存储占用，并配置关联的 git 私有仓库地址。
 *  仓库由应用启动时自动初始化（initDataSync）；这里只管 origin 远端。 */
function DataPanel() {
  const [config, setConfig] = useState<DataSyncConfig | null>(null);
  const [storage, setStorage] = useState<DataStorage | null>(null);
  const [history, setHistory] = useState<DataSyncRecord[] | null>(null);
  const [url, setUrl] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [synced, setSynced] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    void window.holdwell
      ?.dataSyncConfig()
      .then((c) => {
        setConfig(c);
        setUrl(c.remoteUrl ?? "");
      })
      .catch(() => setConfig(null));
    // 目录占用需要遍历文件，异步加载不阻塞配置展示
    void window.holdwell
      ?.dataStorage()
      .then(setStorage)
      .catch(() => setStorage(null));
    void window.holdwell
      ?.dataSyncHistory()
      .then(setHistory)
      .catch(() => setHistory([]));
  }, []);

  const save = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const c = (await window.holdwell?.setDataSyncRemote(url)) ?? null;
      if (c) {
        setConfig(c);
        setUrl(c.remoteUrl ?? "");
        setEditing(false);
        setSaved(true);
        setTimeout(() => setSaved(false), 900);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const sync = async (): Promise<void> => {
    setSyncing(true);
    setSyncError(null);
    try {
      const records = (await window.holdwell?.dataSync()) ?? null;
      if (records) setHistory(records);
      setSynced(true);
      setTimeout(() => setSynced(false), 900);
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncing(false);
    }
  };

  const rootDisplay =
    config?.root.replace(/^\/Users\/[^/]+/, "~") ?? "~/.holdwell";

  const diskTotal = storage?.diskTotal ?? null;
  const diskFree = storage?.diskFree ?? null;
  const diskUsed =
    diskTotal !== null && diskFree !== null ? diskTotal - diskFree : null;
  const dirBytes = storage?.dirBytes ?? null;
  // 进度条分段：数据目录（主色）+ 磁盘其余已用（深灰），剩余为磁盘可用（轨道底色）
  const dirPct =
    dirBytes !== null && diskTotal
      ? Math.min(100, (dirBytes / diskTotal) * 100)
      : 0;
  const otherUsedPct =
    diskUsed !== null && dirBytes !== null && diskTotal
      ? Math.max(
          0,
          Math.min(100 - dirPct, ((diskUsed - dirBytes) / diskTotal) * 100),
        )
      : 0;

  return (
    // 顶部间距由布局的 48px 固定 header 提供，这里不再设置 padding-top
    <div className="flex flex-col gap-2 px-6 pb-6 pl-4">
      <p className="text-sm leading-normal text-foreground/50">存储</p>

      <section className="rounded-xl bg-card px-4 py-3">
        {/* 数据目录占用 */}
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium leading-normal">数据目录</div>
            <div className="mt-0.5 text-sm leading-normal text-foreground/50">
              {rootDisplay} · 存放实验日志、任务脚本与配置等文本数据。
            </div>
          </div>
          <Button
            variant="outline"
            size="icon-sm"
            className="shrink-0"
            disabled={config === null}
            onClick={() => void window.holdwell?.openDataDir()}
            aria-label="打开数据目录"
            title="打开数据目录"
          >
            <FolderOpenIcon className="size-4" />
          </Button>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
            <div
              className="h-full bg-primary transition-[width] duration-300 min-w-1"
              style={{ width: `${dirPct}%` }}
            />
            <div
              className="h-full bg-foreground/40 transition-[width] duration-300"
              style={{ width: `${otherUsedPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-3 text-xs leading-normal text-muted-foreground">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-primary" />
                数据目录
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-foreground/40" />
                磁盘已用
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-foreground/10" />
                磁盘可用
              </span>
            </div>
            {dirBytes !== null && diskTotal !== null ? (
              <span className="shrink-0 tabular-nums">
                已用 {formatBytes(dirBytes)} / 共 {formatBytes(diskTotal)}
              </span>
            ) : dirBytes !== null ? (
              <span className="shrink-0 tabular-nums">
                已用 {formatBytes(dirBytes)}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      <p className="mt-3 text-sm leading-normal text-foreground/50">数据同步</p>

      <section className="rounded-xl bg-card px-4 py-3">
        {/* 关联的 git 仓库 */}
        <div className="flex flex-col gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium leading-normal">
              关联 Git 仓库地址
            </div>
            <div className="mt-0.5 text-sm leading-normal text-foreground/50">
              同步 HoldWell 配置和日志等，数据库不参与同步
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && editing && !saving) void save();
              }}
              disabled={!editing}
              placeholder="git@github.com:<你的用户名>/holdwell-sync.git"
              aria-label="git 仓库地址"
              className="flex-1 font-mono text-xs"
              spellCheck={false}
            />
            <Button
              size="sm"
              variant={editing ? "default" : "outline"}
              onClick={() => (editing ? void save() : setEditing(true))}
              disabled={saving || !config?.gitReady}
            >
              {editing ? (saved ? "已保存" : "保存") : "更改"}
            </Button>
          </div>
          {config !== null && !config.gitReady ? (
            <p className="text-xs leading-normal text-destructive">
              git 仓库未就绪：请安装 git 后重启应用
            </p>
          ) : null}
          {error !== null ? (
            <p className="text-xs leading-normal text-destructive">{error}</p>
          ) : null}
        </div>

        <div className="my-3 border-t border-border" />

        {/* 同步记录 */}
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium leading-normal">同步记录</div>
              <div className="mt-0.5 text-sm leading-normal text-foreground/50">
                提交当前所有改动并推送到关联的 git 仓库
              </div>
            </div>
            <Button
              variant="outline"
              size="icon-sm"
              className="shrink-0"
              onClick={() => void sync()}
              disabled={syncing || !config?.gitReady}
              aria-label={syncing ? "同步中" : "同步"}
              title={syncing ? "同步中…" : synced ? "已同步" : "同步"}
            >
              <RefreshCwIcon
                className={`size-3.5 ${syncing ? "animate-spin" : ""}`}
              />
            </Button>
          </div>
          {syncError !== null ? (
            <p className="text-xs leading-normal text-destructive">
              {syncError}
            </p>
          ) : null}
          {history === null ? (
            <p className="text-sm leading-normal text-foreground/50">读取中…</p>
          ) : history.length === 0 ? (
            <p className="text-sm leading-normal text-foreground/50">
              暂无同步记录
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {history.map((record) => (
                <li
                  key={record.hash}
                  className="flex items-center gap-3 text-xs leading-normal"
                >
                  {record.pushed ? (
                    <span
                      className="flex shrink-0 text-success"
                      title="已推送到远程"
                    >
                      <CloudUploadIcon
                        className="size-3.5"
                        aria-label="已推送到远程"
                      />
                    </span>
                  ) : (
                    <span
                      className="flex shrink-0 text-muted-foreground"
                      title="未推送到远程"
                    >
                      <CloudOffIcon
                        className="size-3.5"
                        aria-label="未推送到远程"
                      />
                    </span>
                  )}
                  <span
                    className="min-w-0 flex-1 truncate text-foreground/80"
                    title={record.message}
                  >
                    {record.message}
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground">
                    {record.hash}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {formatTime(record.date)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

export default DataPanel;
