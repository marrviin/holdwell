import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * 库与表的中文名称/描述（sidecar 元数据）。
 *
 * SQLite 没有注释能力，元数据放库文件之外：~/.holdwell/meta/<database>.json。
 * 不写进库文件——ashare 的 raw 库只增不改、clean 库随时整表 DROP 重建，元数据放库外
 * 两者互不影响。文件结构：
 *
 * {
 *   "title": "库中文名",          // 可选
 *   "description": "库描述",       // 可选
 *   "tables": {
 *     "表名": {
 *       "title": ..., "description": ...,
 *       "columns": { "列名": "说明" 或 { "title": "列中文名", "description": "说明" } }
 *     }
 *   }
 * }
 */

export interface ColumnMeta {
  title?: string;
  description?: string;
}

export interface Meta {
  title?: string;
  description?: string;
  /** 列名 → 中文说明；读取兼容纯字符串（等价于只有 description） */
  columns?: Record<string, ColumnMeta>;
}

export type TableMetaMap = Record<string, Meta>;

/** JSON 里的列条目：纯字符串或 { title, description } */
export type ColumnMetaInput = string | { title?: string; description?: string };

export interface DatabaseMeta extends Meta {
  tables: TableMetaMap;
}

const DB_NAME_RE = /^[\w-]{1,64}$/;
const RESERVED_KEYS = new Set(["title", "description"]);

function metaDir(): string {
  return join(homedir(), ".holdwell", "meta");
}

function metaPath(database: string): string {
  if (!DB_NAME_RE.test(database)) {
    throw new Error("数据库名只能包含字母、数字、下划线和中划线，长度 1-64");
  }
  return join(metaDir(), `${database}.json`);
}

function normalizeColumn(value: unknown): ColumnMeta {
  const raw: ColumnMetaInput | undefined =
    typeof value === "string" ? value.trim() : (value as ColumnMetaInput);
  const meta: ColumnMeta = {};
  if (typeof raw === "string") {
    if (raw) meta.description = raw;
    return meta;
  }
  if (!raw || typeof raw !== "object") return {};
  const title = raw["title"];
  const description = raw["description"];
  if (typeof title === "string" && title.trim()) meta.title = title.trim();
  if (typeof description === "string" && description.trim()) {
    meta.description = description.trim();
  }
  return meta;
}

function normalizeMeta(value: unknown): Meta {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const meta: Meta = {};
  const title = raw["title"];
  const description = raw["description"];
  if (typeof title === "string" && title.trim()) meta.title = title.trim();
  if (typeof description === "string" && description.trim()) {
    meta.description = description.trim();
  }
  const columns = raw["columns"];
  if (columns && typeof columns === "object" && !Array.isArray(columns)) {
    const map: Record<string, ColumnMeta> = {};
    for (const [col, value] of Object.entries(columns)) {
      const column = normalizeColumn(value);
      if (column.title || column.description) map[col] = column;
    }
    if (Object.keys(map).length > 0) meta.columns = map;
  }
  return meta;
}

/** 读取一个库的元数据（库自身 + 全部表）；无文件/损坏/库名不合法都当作空 */
export function readDatabaseMeta(database: string): DatabaseMeta {
  let text: string;
  try {
    text = readFileSync(metaPath(database), "utf8");
  } catch {
    return { tables: {} };
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { tables: {} };
    }
    const raw = parsed as Record<string, unknown>;
    const dbMeta = normalizeMeta(parsed);
    const tables: TableMetaMap = {};
    // 兼容老格式：文件顶层直接是 { 表名: { title, description } }
    const tableEntries = "tables" in raw
      ? Object.entries(raw["tables"] ?? {})
      : Object.entries(raw).filter(([k]) => !RESERVED_KEYS.has(k));
    for (const [table, value] of tableEntries) {
      const meta = normalizeMeta(value);
      if (meta.title || meta.description) tables[table] = meta;
    }
    return { ...dbMeta, tables };
  } catch {
    return { tables: {} };
  }
}

export function getDatabaseMeta(database: string): Meta {
  const { tables: _tables, ...dbMeta } = readDatabaseMeta(database);
  return dbMeta;
}

/** 给表列表逐项附上 title/description（没有元数据的表保持原样） */
export function withTableMeta<T extends { name: string }>(
  database: string,
  tables: T[],
): (T & Meta)[] {
  const map = readDatabaseMeta(database).tables;
  return tables.map((t) => ({ ...t, ...map[t.name] }));
}

export function getTableMeta(database: string, table: string): Meta {
  return readDatabaseMeta(database).tables[table] ?? {};
}

function save(path: string, dbMeta: Meta, tables: TableMetaMap): void {
  const sortedTables = Object.fromEntries(
    Object.entries(tables).sort(([a], [b]) => a.localeCompare(b)),
  );
  const out: Record<string, unknown> = { ...dbMeta, tables: sortedTables };
  mkdirSync(metaDir(), { recursive: true });
  const tmp = path + ".tmp";
  writeFileSync(tmp, JSON.stringify(out, null, 2) + "\n");
  renameSync(tmp, path);
}

/** columns 逐列合并：patch 未给的列保留；列条目内 title/description 与表级语义一致
 *  （undefined = 保留原值，空字符串 = 清除）。patch 值为纯字符串时只替换 description、
 *  title 保留，整列无残留字段时删掉该列条目 */
function mergeColumns(
  base: Record<string, ColumnMeta> | undefined,
  patch: Record<string, ColumnMetaInput> | undefined,
): Record<string, ColumnMeta> | undefined {
  if (patch === undefined) return base;
  const merged: Record<string, ColumnMeta> = { ...(base ?? {}) };
  for (const [col, value] of Object.entries(patch)) {
    const baseCol = merged[col] ?? {};
    const next =
      typeof value === "string"
        ? normalizeColumn({ title: baseCol.title, description: value })
        : normalizeColumn({
            title: value.title !== undefined ? value.title : baseCol.title,
            description:
              value.description !== undefined
                ? value.description
                : baseCol.description,
          });
    if (next.title || next.description) merged[col] = next;
    else delete merged[col];
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/** 合并写入一张表的元数据：title/description 传空字符串即清除；columns 逐列合并 */
export function setTableMeta(
  database: string,
  table: string,
  patch: {
    title?: string;
    description?: string;
    columns?: Record<string, ColumnMetaInput>;
  },
): Meta {
  const path = metaPath(database);
  const current = readDatabaseMeta(database);
  const base = current.tables[table] ?? {};
  const next = normalizeMeta({
    title: patch.title !== undefined ? patch.title : base.title,
    description:
      patch.description !== undefined ? patch.description : base.description,
  });
  const columns = mergeColumns(base.columns, patch.columns);
  if (columns) next.columns = columns;
  const tables = { ...current.tables };
  if (next.title || next.description || next.columns) {
    tables[table] = next;
  } else {
    delete tables[table];
  }
  const { tables: _old, ...dbMeta } = current;
  save(path, dbMeta, tables);
  return next;
}

/** 合并写入库自身的元数据：字段传空字符串即清除 */
export function setDatabaseMeta(
  database: string,
  patch: { title?: string; description?: string },
): Meta {
  const path = metaPath(database);
  const current = readDatabaseMeta(database);
  const { tables: _old, ...base } = current;
  const next = normalizeMeta({
    title: patch.title !== undefined ? patch.title : base.title,
    description:
      patch.description !== undefined ? patch.description : base.description,
  });
  save(path, next, current.tables);
  return next;
}
