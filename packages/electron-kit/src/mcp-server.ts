import { createServer, type IncomingMessage, type Server } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { ZodRawShape } from 'zod'
import type { CommandRegistry } from './command-registry.ts'

const MAX_BODY_BYTES = 1024 * 1024

export interface McpHttpServerOptions {
  registry: CommandRegistry
  /** MCP server 名称与版本，会写进 initialize 响应 */
  serverName: string
  serverVersion: string
  /** 本机访问凭据，缺失或错误一律 401 */
  token: string
  /** 首选端口；被占用时依次向后找，最多 maxPortOffset 个 */
  defaultPort: number
  maxPortOffset?: number
  logger?: (message: string) => void
}

export interface McpHttpServerHandle {
  /** 实际监听端口（defaultPort 被占用时会向后退让） */
  port: number
  endpoint: string
  close: () => void
}

function buildMcpServer(options: McpHttpServerOptions): McpServer {
  const server = new McpServer({
    name: options.serverName,
    version: options.serverVersion,
  })

  for (const def of options.registry.list()) {
    server.registerTool(
      def.name,
      {
        description: def.description,
        inputSchema: (def.inputSchema?.shape ?? {}) as ZodRawShape,
        annotations: { readOnlyHint: def.readOnly === true },
      },
      async (args: Record<string, unknown>) => {
        try {
          const result = await def.handler(args, {})
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(result ?? null, null, 2) }],
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          return { isError: true, content: [{ type: 'text' as const, text: message }] }
        }
      },
    )
  }

  return server
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function isAuthorized(req: IncomingMessage, token: string): boolean {
  const header = req.headers.authorization
  return typeof header === 'string' && header === `Bearer ${token}`
}

export async function startMcpHttpServer(
  options: McpHttpServerOptions,
): Promise<McpHttpServerHandle> {
  const maxOffset = options.maxPortOffset ?? 20
  let boundPort = 0

  const httpServer: Server = createServer(async (req, res) => {
    try {
      if (!isAuthorized(req, options.token)) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'unauthorized: missing or invalid bearer token' }))
        return
      }

      const url = new URL(req.url ?? '/', `http://127.0.0.1:${boundPort}`)
      if (url.pathname !== '/mcp') {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'not found' }))
        return
      }

      // 无会话模式：每个 POST 独立处理，不支持 GET(SSE)/DELETE
      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'method not allowed (stateless mode: POST only)' }))
        return
      }

      const bodyText = await readBody(req)
      let parsedBody: unknown
      try {
        parsedBody = bodyText.length > 0 ? JSON.parse(bodyText) : undefined
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'invalid JSON body' }))
        return
      }

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
        enableDnsRebindingProtection: true,
        allowedHosts: ['127.0.0.1', 'localhost', `127.0.0.1:${boundPort}`, `localhost:${boundPort}`],
      })
      const mcpServer = buildMcpServer(options)
      await mcpServer.connect(transport)
      res.on('close', () => {
        void transport.close()
        void mcpServer.close()
      })
      await transport.handleRequest(req, res, parsedBody)
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
      }
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
    }
  })

  for (let offset = 0; offset <= maxOffset; offset++) {
    const port = options.defaultPort + offset
    try {
      await new Promise<void>((resolve, reject) => {
        httpServer.once('error', reject)
        httpServer.listen(port, '127.0.0.1', () => resolve())
      })
      boundPort = port
      break
    } catch {
      // 端口被占，试下一个
    }
  }

  if (boundPort === 0) {
    throw new Error(
      `No available port for MCP server (tried ${options.defaultPort}-${options.defaultPort + maxOffset})`,
    )
  }

  const endpoint = `http://127.0.0.1:${boundPort}/mcp`
  options.logger?.(`MCP server listening at ${endpoint}`)

  return {
    port: boundPort,
    endpoint,
    close: () => {
      httpServer.close()
      httpServer.closeAllConnections()
    },
  }
}
