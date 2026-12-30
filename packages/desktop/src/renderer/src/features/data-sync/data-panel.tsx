import { useEffect, useState } from "react";
import { FolderOpenIcon } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import { Input } from "@holdwell/ui/components/input";

type DataSyncConfig = {
  root: string;
  gitReady: boolean;
  remoteUrl: string | null;
};

/** 数据管理（数据与安全）：配置 ~/.holdwell 关联的 git 私有仓库地址。
 *  仓库由应用启动时自动初始化（initDataSync）；这里只管 origin 远端。 */
function DataPanel() {
  const [config, setConfig] = useState<DataSyncConfig | null>(null);
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.holdwell
      ?.dataSyncConfig()
      .then((c) => {
        setConfig(c);
        setUrl(c.remoteUrl ?? "");
      })
      .catch(() => setConfig(null));
  }, []);

  const save = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const c = (await window.holdwell?.setDataSyncRemote(url)) ?? null;
      if (c) {
        setConfig(c);
        setUrl(c.remoteUrl ?? "");
        setSaved(true);
        setTimeout(() => setSaved(false), 900);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    // 顶部间距由布局的 48px 固定 header 提供，这里不再设置 padding-top
    <div className="flex flex-col gap-2 px-6 pb-6 pl-4">
      <p className="mt-3 text-sm leading-normal text-foreground/50">数据目录</p>

      <section className="flex items-center gap-3 rounded-xl bg-card px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium leading-normal">
            {config?.root.replace(/^\/Users\/[^/]+/, "~") ?? "~/.holdwell"}
          </div>
          <div className="mt-0.5 text-sm leading-normal text-foreground/50">
            {config === null
              ? "配置读取中…"
              : config.gitReady
                ? "git 仓库已就绪"
                : "git 仓库未就绪：请安装 git 后重启应用"}
          </div>
        </div>
        <Button
          variant="outline"
          size="icon-sm"
          className="ml-auto"
          disabled={config === null}
          onClick={() => void window.holdwell?.openDataDir()}
          aria-label="打开数据目录"
          title="打开数据目录"
        >
          <FolderOpenIcon className="size-4" />
        </Button>
      </section>

      <p className="mt-3 text-sm leading-normal text-foreground/50">同步仓库</p>

      <section className="flex flex-col gap-3 rounded-xl bg-card px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium leading-normal">关联的 git 仓库地址</div>
          <div className="mt-0.5 text-sm leading-normal text-foreground/50">
            同步实验日志等文本数据；数据库不参与同步
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="git@github.com:you/holdwell-sync.git"
            aria-label="git 仓库地址"
            className="flex-1 font-mono text-xs"
            spellCheck={false}
          />
          <Button
            size="sm"
            onClick={() => void save()}
            disabled={saving || !config?.gitReady}
          >
            {saved ? "已保存" : "保存"}
          </Button>
        </div>
        {error !== null ? (
          <p className="text-xs leading-normal text-destructive">{error}</p>
        ) : null}
        <p className="text-xs leading-normal text-foreground/50">
          留空保存解除关联；实验工作区需各设备使用相同路径
        </p>
      </section>
    </div>
  );
}

export default DataPanel;
