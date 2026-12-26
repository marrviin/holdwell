/** 命令派发的 renderer 侧公共封装（连接器/数据源等多个 feature 共用） */

/** dispatch 并断言返回类型；bridge 不存在时 reject */
export function dispatch<T>(name: string, input?: unknown): Promise<T> {
  if (!window.holdwell) {
    return Promise.reject(new Error("HoldWell bridge 不可用"));
  }
  return window.holdwell.dispatch(name, input) as Promise<T>;
}

/** IPC 错误消息净化：去掉 Electron invoke 的包装前缀 */
export function cleanDispatchError(error: unknown): string {
  return String(error)
    .replace(/^Error invoking remote method 'commands:dispatch':\s*/, "")
    .replace(/^Error:\s*/, "");
}
