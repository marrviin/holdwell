/** 与主进程 datasources.ts 的返回结构对应（renderer 不直接 import main 代码） */

export interface DbInfo extends TableMeta {
  name: string;
  sizeBytes: number;
  tableCount: number;
  createdAt: string;
}

/** 表的中文元数据（sidecar：~/.holdwell/meta/<database>.json，主进程合并进 list_tables/describe_table） */
export interface TableMeta {
  title?: string;
  description?: string;
}

export interface TableLite extends TableMeta {
  name: string;
  rowCount: number;
}

export interface ColumnInfo {
  name: string;
  type: string;
  notnull: boolean;
  pk: boolean;
  /** 默认值表达式原文（如 datetime('now')），无默认值为 null */
  dflt: string | null;
  /** 列的中文元数据（来自 sidecar，可能没有） */
  title?: string;
  description?: string;
}

export interface TableDetail extends TableMeta {
  columns: ColumnInfo[];
  indexes: { name: string; unique: boolean; columns: string[] }[];
  /** 显式外键约束（PRAGMA foreign_key_list） */
  foreignKeys?: { table: string; from: string; to: string }[];
  ddl: string;
  rowCount: number;
}

export interface TablePage {
  columns: string[];
  /** 与 columns 一一对应的 SQLite 列类型（INT/TEXT/...） */
  types: string[];
  rows: Record<string, unknown>[];
  total: number;
  offset: number;
  limit: number;
}

/** 分页读表的页大小（与命令层 limit 上限一致） */
export const PAGE_SIZE = 200;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
