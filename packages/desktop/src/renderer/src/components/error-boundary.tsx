import { Component, type ReactNode } from "react";

/**
 * 渲染错误兜底：子树抛异常时不白屏，显示可读的错误卡；children 引用变化（换任务/换数据源）时自动复位。
 * 用途：任何把外部数据直接渲染进页面的区域（任务详情、数据源详情等）外层包一层。
 */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error | null } {
    return { error };
  }

  componentDidUpdate(prev: { children: ReactNode }): void {
    if (prev.children !== this.props.children && this.state.error) {
      this.setState({ error: null });
    }
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <p className="text-sm font-medium">这块内容渲染出错了</p>
          <p className="max-w-md break-all text-xs text-muted-foreground">
            {this.state.error.message}
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}
