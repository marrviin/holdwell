import { useEffect, useState } from "react";

import { Bot } from "lucide-react";

import { Button } from "@holdwell/ui/components/button";
import { Switch } from "@holdwell/ui/components/switch";

import { cleanDispatchError } from "@/lib/dispatch";
import { ClaudeIcon } from "./claude-icon";

/** 与主进程 connectors.ts 的返回结构对应（renderer 不直接 import main 代码） */
interface ConnectorStatus {
  id: string;
  name: string;
  configPath: string;
  installed: boolean;
  configured: boolean;
  endpoint: string | null;
}

interface ConnectorsResult {
  endpoint: string | null;
  tokenMasked: string;
  connectors: ConnectorStatus[];
}

/** 连接器设置面板（对齐 WorkBuddy 设置页：灰底白卡，卡内标题 14/500 + 描述 14/50%，控制件居右） */
function ConnectorsPanel() {
  const [result, setResult] = useState<ConnectorsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mcpBusy, setMcpBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const refresh = () => {
    void window.holdwell
      ?.dispatch("list_connectors")
      .then((r) => setResult(r as ConnectorsResult));
  };
  useEffect(refresh, []);

  const configure = async (id: string, enabled: boolean) => {
    setBusyId(id);
    setError(null);
    try {
      await window.holdwell?.dispatch("configure_connector", {
        connector: id,
        enabled,
      });
      refresh();
    } catch (e) {
      setError(cleanDispatchError(e));
    } finally {
      setBusyId(null);
    }
  };

  const toggleMcp = async (enabled: boolean) => {
    setMcpBusy(true);
    setError(null);
    try {
      await window.holdwell?.dispatch("set_mcp_server_running", { enabled });
      refresh();
    } catch (e) {
      setError(cleanDispatchError(e));
      refresh();
    } finally {
      setMcpBusy(false);
    }
  };

  const copyConfig = async () => {
    setError(null);
    try {
      await window.holdwell?.dispatch("copy_mcp_server_config");
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (e) {
      setError(cleanDispatchError(e));
    }
  };

  return (
    // 顶部间距由布局的 48px 固定 header 提供，这里不再设置 padding-top
    <div className="flex flex-col gap-2 px-6 pb-6 pl-4">
      {/* MCP 服务状态卡：右侧开关 = 启停 MCP server */}
      <section className="rounded-xl bg-card px-4 py-3">
        <div className="flex items-center">
          <div className="min-w-0 flex-1">
            <span className="text-sm font-medium leading-normal">
              {result?.endpoint ? "MCP 已启用" : "MCP 已停用"}
            </span>
            <div className="text-sm leading-normal text-foreground/50">
              连接智能体，即可指挥 HoldWell 执行任务
            </div>
          </div>
          <Switch
            checked={!!result?.endpoint}
            disabled={mcpBusy || result === null}
            onCheckedChange={(checked) => void toggleMcp(checked)}
            className="ml-auto"
            aria-label="HoldWell MCP 服务开关"
          />
        </div>
      </section>

      {/* 区块标签（对齐 WorkBuddy：与卡片左缘平齐；上 20px 下 8px = mt-3 + 容器 gap-2） */}
      <p className="mt-3 text-sm leading-normal text-foreground/50">智能体</p>

      {result?.connectors.map((c) => {
        const Icon = c.id === "claude_code" ? ClaudeIcon : null;
        return (
          <section
            key={c.id}
            className="flex items-center gap-3 rounded-xl bg-card px-4 py-3"
          >
            {/* 左：大图标 */}
            {Icon ? <Icon className="size-8 shrink-0" /> : null}
            {/* 右：第一行标题、第二行地址 */}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium leading-normal">
                {c.name}
                {!c.installed ? (
                  <span className="ml-2 text-sm text-destructive">
                    未检测到
                  </span>
                ) : null}
              </div>
              <div
                className="mt-0.5 truncate text-sm leading-normal text-foreground/50"
                title={c.configPath}
              >
                {c.configPath}
              </div>
            </div>
            {/* 控制件：开 = 已写入配置，关 = 移除配置 */}
            <Switch
              checked={c.configured}
              disabled={!c.installed || busyId === c.id}
              onCheckedChange={(checked) => void configure(c.id, checked)}
              aria-label={`${c.name} 连接开关`}
            />
          </section>
        );
      })}

      {/* 其他智能体：无自动写入，复制配置片段手动粘贴 */}
      <section className="flex items-center gap-3 rounded-xl bg-card px-4 py-3">
        <Bot className="size-8 shrink-0 text-foreground/70" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium leading-normal">其他</div>
          <div className="mt-0.5 truncate text-sm leading-normal text-foreground/50">
            复制 MCP 配置，粘贴到任意支持 MCP 的智能体
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!result?.endpoint}
          onClick={() => void copyConfig()}
          aria-label="复制 MCP server 配置到剪贴板"
        >
          {copied ? "已复制" : "复制配置"}
        </Button>
      </section>

      {error ? (
        <div className="rounded-xl bg-card px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}
    </div>
  );
}

export default ConnectorsPanel;
