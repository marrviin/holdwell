/** 与主进程 dashboard.ts 的返回结构对应（renderer 不直接 import main 代码） */

export type DashboardDisplay = "metric" | "table" | "line" | "bar";

export interface DashboardCard {
  id: string;
  title: string;
  description: string;
  /** 瀑布流占几列（1-4） */
  colSpan: number;
  /** 卡片高度 px */
  height: number;
  kind: "sql";
  database: string;
  sql: string;
  limit: number;
  display: DashboardDisplay;
  /** 自定义 HTML 模板（自包含；空串 = 用 display 内置形态） */
  template: string;
  /** 自动刷新间隔秒，0 = 仅手动 */
  refreshSecs: number;
  createdAt: string;
  updatedAt: string;
}

/** db_execute_sql 的返回结构（与主进程 datasources.ts 的 SqlResult 一致） */
export interface SqlResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  limit: number;
}

export const DISPLAY_LABEL: Record<DashboardDisplay, string> = {
  metric: "指标",
  table: "明细表",
  line: "折线图",
  bar: "柱状图",
};

/** 高度钳制范围（与主进程一致；兜底手改 JSON 的越界值） */
export const HEIGHT_MIN = 160;
export const HEIGHT_MAX = 800;
