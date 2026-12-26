import { copyFile, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Agent 连接器：把 HoldWell 的 MCP server 写进各 agent 的配置文件。
 * 当前支持 Claude Code（用户级 ~/.claude.json 的 mcpServers）。
 */

const SERVER_KEY = "holdwell";

export interface ConnectorStatus {
  id: string;
  name: string;
  /** agent 配置文件路径 */
  configPath: string;
  /** 配置文件是否存在（不存在通常意味着未安装该 agent） */
  installed: boolean;
  /** HoldWell MCP 是否已写入且 url 与当前 endpoint 一致 */
  configured: boolean;
}

export interface McpConnectionInfo {
  endpoint: string | null;
  token: string;
}

interface ClaudeMcpServerEntry {
  type?: string;
  url?: string;
}

async function readClaudeConfig(): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(join(homedir(), ".claude.json"), "utf8"));
  } catch {
    return null;
  }
}

function claudeConfigPath(): string {
  return join(homedir(), ".claude.json");
}

export async function listConnectors(
  mcp: McpConnectionInfo,
): Promise<(ConnectorStatus & { endpoint: string | null })[]> {
  const cfg = await readClaudeConfig();
  const servers = cfg?.["mcpServers"] as
    | Record<string, ClaudeMcpServerEntry>
    | undefined;
  const entry = servers?.[SERVER_KEY];
  return [
    {
      id: "claude_code",
      name: "Claude Code",
      configPath: claudeConfigPath(),
      installed: cfg !== null,
      configured:
        !!mcp.endpoint &&
        entry?.["type"] === "http" &&
        entry?.["url"] === mcp.endpoint,
      endpoint: mcp.endpoint,
    },
  ];
}

/** 生成供任意 MCP 客户端手动粘贴的 server 配置片段（与写入 claude_code 的条目同构） */
export function mcpServerConfigSnippet(mcp: McpConnectionInfo): string {
  if (!mcp.endpoint) throw new Error("MCP server 未启动，无法生成配置");
  return JSON.stringify(
    {
      mcpServers: {
        [SERVER_KEY]: {
          type: "http",
          url: mcp.endpoint,
          headers: { Authorization: `Bearer ${mcp.token}` },
        },
      },
    },
    null,
    2,
  );
}

/** 把 HoldWell MCP 写入（enabled=true）或从 Claude Code 用户级配置移除（enabled=false）；写前备份 */
export async function setClaudeCodeConnector(
  mcp: McpConnectionInfo,
  enabled: boolean,
): Promise<{
  connector: string;
  configPath: string;
  backupPath: string;
  enabled: boolean;
}> {
  const configPath = claudeConfigPath();
  const cfg = await readClaudeConfig();
  if (!cfg) {
    throw new Error(`未找到 ${configPath}，请确认已安装并运行过 Claude Code`);
  }

  const backupPath = `${configPath}.holdwell-backup`;
  await copyFile(configPath, backupPath);

  const servers =
    cfg["mcpServers"] && typeof cfg["mcpServers"] === "object"
      ? (cfg["mcpServers"] as Record<string, unknown>)
      : {};
  if (enabled) {
    if (!mcp.endpoint) throw new Error("MCP server 未启动，无法配置");
    servers[SERVER_KEY] = {
      type: "http",
      url: mcp.endpoint,
      headers: { Authorization: `Bearer ${mcp.token}` },
    };
  } else {
    delete servers[SERVER_KEY];
  }
  cfg["mcpServers"] = servers;

  await writeFile(configPath, JSON.stringify(cfg, null, 2));
  return { connector: "claude_code", configPath, backupPath, enabled };
}
