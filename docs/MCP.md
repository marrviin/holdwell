# MCP：让外部 agent 控制 HoldWell

HoldWell 在主进程内嵌了一个 localhost 的 MCP（Streamable HTTP）server：**所有功能收敛为命令（command 层），renderer UI 与外部 agent 共用同一入口**。

## 连接方式

- 端点：`http://127.0.0.1:14200/mcp`（端口被占时自动 +1 顺延，实际端口回写到 token 文件）
- 鉴权：`Authorization: Bearer <token>`，token 首次启动自动生成，存于应用 userData：

```
~/Library/Application Support/@holdwell/desktop/mcp-server.json
```

重置 token：删除该文件并重启 app。

Claude Code 接入示例：

```bash
claude mcp add --transport http holdwell http://127.0.0.1:14200/mcp --header "Authorization: Bearer <token>"
```

裸协议验证（initialize / tools/call）：

```bash
TOKEN=$(python3 -c "import json;print(json.load(open('$HOME/Library/Application Support/@holdwell/desktop/mcp-server.json'))['token'])")
curl -s -X POST http://127.0.0.1:14200/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_app_info","arguments":{}}}'
```

## 新增一个可被 agent 控制的功能

在 `packages/desktop/src/main/commands.ts` 注册命令，即自动成为 MCP tool：

```ts
registry.register({
  name: "run_screening", // snake_case，即 MCP tool 名
  description: "给 agent 看的功能说明，写清楚口径",
  inputSchema: z.object({ date: z.string() }), // zod schema，自动校验参数
  readOnly: true, // 只读命令带 readOnlyHint 注解
  handler: (input) => {
    /* 业务逻辑 */
  },
});
```

renderer 侧调用同一命令：preload 暴露了通用 `window.holdwell.dispatch(name, input)`，走 IPC `commands:dispatch`，与 MCP tool 同一 command 层。

## 当前命令

| 命令                     | readOnly | 说明                                                                                                                                                                                       |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `get_app_info`           | ✅       | 应用版本、运行环境、运行时长                                                                                                                                                               |
| `list_commands`          | ✅       | 列出全部已注册命令                                                                                                                                                                         |
| `set_window_title`       | ❌       | 设置主窗口标题（写操作演示）                                                                                                                                                               |
| `show_main_window`       | ✅       | 唤回隐藏在托盘的主窗口                                                                                                                                                                     |
| `open_settings_window`   | ✅       | 打开（或聚焦）设置窗口                                                                                                                                                                     |
| `list_connectors`        | ✅       | 列出可自动配置 MCP 的 agent 连接器及状态（token 脱敏）                                                                                                                                     |
| `configure_connector`    | ❌       | 写入（`enabled: true`，默认）或移除（`enabled: false`）HoldWell MCP 配置（含鉴权 token）；当前支持 `claude_code`（写 `~/.claude.json` 的 `mcpServers`，写前自动备份为 `.holdwell-backup`） |
| `set_mcp_server_running` | ❌       | 启动或停止 MCP server；停止后外部 agent 断连，设置页连接器面板可再开启                                                                                                                     |
| `list_databases`         | ✅       | 列出应用托管的 SQLite 数据库（userData/sqlite-databases/，名称/大小/表数量/创建日期）                                                                                                              |
| `create_database`        | ❌       | 新建空数据库（名称仅限字母数字下划线中划线，重名报错）                                                                                                                                      |
| `delete_database`        | ❌       | 删除数据库：文件移入 `databases/.trash/`（加时间戳防覆盖），可手动找回                                                                                                                       |
| `list_tables`            | ✅       | 列出指定库的全部用户表及行数                                                                                                                                                                |
| `describe_table`         | ✅       | 表结构：列/类型/主键、索引、建表 DDL、总行数                                                                                                                                                |
| `query_table`            | ✅       | 分页读表数据（offset/limit 上限 500，单列排序）；表名列名经白名单校验，**不接受自由 SQL**                                                                                                    |
| `export_table_csv`       | ❌       | 整表流式导出 CSV 到 userData/exports/，返回文件路径与行数                                                                                                                                    |

## 设计约定

- **tool 映射语义级功能**（`run_screening`），不映射 UI 控件粒度；返回结构化 JSON。
- **tool 总数控制在二三十个以内**，多了 agent 选择准确率下降。
- **破坏性命令**（readOnly: false）在 handler 内保留确认交互或提供 `dry_run` 参数。
- 鉴权失败一律 401；参数不合法返回 MCP `-32602`；命令抛错返回 `isError: true`。
- 只绑 `127.0.0.1`，开启 DNS rebinding 保护；不要把端口暴露到公网，远程控制需另加网关。

## 实现位置

- `packages/electron-kit`（业务无关基建）：command registry、MCP HTTP server、token 存储
- `packages/desktop/src/main/commands.ts`（业务命令注册处）
