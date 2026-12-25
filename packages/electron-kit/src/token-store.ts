import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * MCP server 的本机凭据存取。文件放在应用 userData 下（不进代码仓库）：
 * 首次调用生成随机 token，之后读取；实际监听端口在启动后回写。
 */
export function loadOrCreateToken(filePath: string): string {
  try {
    const data = JSON.parse(readFileSync(filePath, 'utf8')) as { token?: unknown }
    if (typeof data.token === 'string' && data.token.length > 0) {
      return data.token
    }
  } catch {
    // 文件不存在或损坏：重新生成
  }
  const token = randomBytes(32).toString('hex')
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({ token }, null, 2))
  return token
}

export function savePort(filePath: string, port: number): void {
  let data: Record<string, unknown> = {}
  try {
    data = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>
  } catch {
    // 首次写入
  }
  data.port = port
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(data, null, 2))
}
