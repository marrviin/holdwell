/**
 * 仪表盘：观测卡片注册表，持久化 ~/.holdwell/dashboard.json。
 * 卡片存「查询定义」而非数据快照——数据由 renderer 挂载/刷新时经 db_execute_sql
 * （同一物理只读通道）现查，库更新卡片自动反映。设计见 docs/dashboard.md。
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BrowserWindow } from "electron";

const FILE_PATH = join(homedir(), ".holdwell", "dashboard.json");

export type DashboardDisplay = "metric" | "table" | "line" | "bar";

export const DISPLAYS: DashboardDisplay[] = [
  "metric",
  "table",
  "line",
  "bar",
];

export interface DashboardCard {
  id: string;
  title: string;
  description: string;
  /** 瀑布流占几列（1-4，列数见 features/dashboard/use-masonry.ts） */
  colSpan: number;
  /** 卡片高度 px（渲染前 renderer 侧再钳制一次，兜底手改 JSON） */
  height: number;
  kind: "sql";
  database: string;
  /** 单条只读查询；落盘前经 validateCardSql 校验 */
  sql: string;
  limit: number;
  display: DashboardDisplay;
  /**
   * 自定义 HTML 模板（自包含；渲染时注入查询数据，sandbox 沙箱内脚本不执行）。
   * 空串 = 用 display 的内置形态。渲染管线统一为 HTML，见 docs/dashboard.md。
   */
  template: string;
  /** 自动刷新间隔秒，0 = 仅手动 */
  refreshSecs: number;
  createdAt: string;
  updatedAt: string;
}

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SQL_ALLOWED = /^(select|with|values|pragma)\b/i;
const HEIGHT_MIN = 160;
const HEIGHT_MAX = 800;
const TEMPLATE_MAX = 65_536;

export class CardError extends Error {}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** 创建/更新时的 SQL 预检：与 datasources.ts 的语句白名单同口径，建卡即得反馈 */
export function validateCardSql(sql: string): void {
  const trimmed = sql.trim().replace(/;\s*$/, "");
  if (!trimmed) throw new CardError("SQL 不能为空");
  if (!SQL_ALLOWED.test(trimmed)) {
    throw new CardError(
      "只允许只读查询（SELECT / WITH / VALUES / PRAGMA）",
    );
  }
  if (trimmed.includes(";")) {
    throw new CardError("只允许单条语句（不能包含分号）");
  }
}

function normalizeCard(base: DashboardCard, patch: Partial<CardInput>): DashboardCard {
  const next: DashboardCard = { ...base };
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (!title) throw new CardError("title 不能为空");
    next.title = title;
  }
  if (patch.description !== undefined) next.description = patch.description.trim();
  if (patch.colSpan !== undefined) next.colSpan = clamp(Math.round(patch.colSpan), 1, 4);
  if (patch.height !== undefined)
    next.height = clamp(Math.round(patch.height), HEIGHT_MIN, HEIGHT_MAX);
  if (patch.database !== undefined) {
    const database = patch.database.trim();
    if (!database) throw new CardError("database 不能为空");
    next.database = database;
  }
  if (patch.sql !== undefined) {
    validateCardSql(patch.sql);
    next.sql = patch.sql.trim();
  }
  if (patch.limit !== undefined) next.limit = clamp(Math.round(patch.limit), 1, 500);
  if (patch.display !== undefined) {
    if (!DISPLAYS.includes(patch.display as DashboardDisplay)) {
      throw new CardError(`display 只支持 ${DISPLAYS.join("/")}`);
    }
    next.display = patch.display as DashboardDisplay;
  }
  if (patch.template !== undefined) {
    if (patch.template.length > TEMPLATE_MAX) {
      throw new CardError(`template 过长：${patch.template.length} > ${TEMPLATE_MAX} 字符`);
    }
    next.template = patch.template;
  }
  if (patch.refreshSecs !== undefined)
    next.refreshSecs = clamp(Math.round(patch.refreshSecs), 0, 86400);
  return next;
}

export interface CardInput {
  id?: string;
  title: string;
  description?: string;
  colSpan?: number;
  height?: number;
  database: string;
  sql: string;
  limit?: number;
  display: string;
  template?: string;
  refreshSecs?: number;
}

// ---- 读写 ~/.holdwell/dashboard.json ----

/** 顶层结构 { cards: [...] }；损坏文件移入 .bak-<ts> 后从空开始，不静默吞掉用户数据 */
function loadCards(): DashboardCard[] {
  if (!existsSync(FILE_PATH)) return [];
  try {
    const raw = JSON.parse(readFileSync(FILE_PATH, "utf8")) as {
      cards?: DashboardCard[];
    };
    if (!Array.isArray(raw.cards)) return [];
    return raw.cards
      .filter((c) => c && typeof c.id === "string" && typeof c.sql === "string")
      // 兼容加 template 字段前的旧卡：补空串走 display 内置形态
      .map((c) => ({ ...c, template: typeof c.template === "string" ? c.template : "" }));
  } catch (err) {
    const bak = `${FILE_PATH}.bak-${Date.now()}`;
    renameSync(FILE_PATH, bak);
    console.warn(`dashboard.json 解析失败，已备份到 ${bak}`, err);
    return [];
  }
}

function persist(cards: DashboardCard[]): void {
  mkdirSync(join(homedir(), ".holdwell"), { recursive: true });
  const tmp = `${FILE_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify({ cards }, null, 2) + "\n");
  renameSync(tmp, FILE_PATH);
}

// ---- 广播：卡片增删改后推快照给所有窗口（agent 经 MCP 写时 UI 即时更新） ----

function broadcastCards(cards: DashboardCard[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("dashboard:cards-changed", cards);
  }
}

// ---- CRUD ----

export function listCards(): DashboardCard[] {
  return loadCards();
}

export function createCard(input: CardInput): DashboardCard {
  const cards = loadCards();
  const now = new Date().toISOString();
  let id = input.id?.trim();
  if (id !== undefined && id !== "") {
    if (!ID_RE.test(id)) {
      throw new CardError("id 仅限小写字母数字连字符，长度 1-64");
    }
    if (cards.some((c) => c.id === id)) throw new CardError(`卡片 id 已存在: ${id}`);
  } else {
    // 未指定 id：从标题派生（非安全字符转 -，冲突追加序号）
    const stem =
      input.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "card";
    id = stem;
    for (let i = 2; cards.some((c) => c.id === id); i++) id = `${stem}-${i}`;
  }
  const card = normalizeCard(
    {
      id,
      title: "",
      description: "",
      colSpan: 1,
      height: 280,
      kind: "sql",
      database: "",
      sql: "",
      limit: 100,
      display: "table",
      template: "",
      refreshSecs: 0,
      createdAt: now,
      updatedAt: now,
    },
    { ...input, id: undefined },
  );
  const next = [...cards, card];
  persist(next);
  broadcastCards(next);
  return card;
}

export function updateCard(
  id: string,
  patch: Partial<CardInput>,
  opts: { beforeId?: string | null } = {},
): DashboardCard {
  const cards = loadCards();
  const idx = cards.findIndex((c) => c.id === id);
  if (idx < 0) throw new CardError(`卡片不存在: ${id}`);
  const updated = normalizeCard(cards[idx], patch);
  updated.updatedAt = new Date().toISOString();
  let next = cards.map((c, i) => (i === idx ? updated : c));
  if (opts.beforeId !== undefined) {
    // 重排：插到 beforeId 卡片之前；null = 移到末尾（上移/下移 = 前后卡的 beforeId）。
    // beforeId === id 是无操作（拖拽落回原位），跳过重排
    if (opts.beforeId !== id) {
      next = next.filter((c) => c.id !== id);
      const target =
        opts.beforeId === null
          ? next.length
          : next.findIndex((c) => c.id === opts.beforeId);
      if (target < 0) throw new CardError(`beforeId 卡片不存在: ${opts.beforeId}`);
      next.splice(target, 0, updated);
    }
  }
  persist(next);
  broadcastCards(next);
  return updated;
}

export function deleteCard(id: string): { deleted: boolean } {
  const cards = loadCards();
  const next = cards.filter((c) => c.id !== id);
  if (next.length === cards.length) throw new CardError(`卡片不存在: ${id}`);
  persist(next);
  broadcastCards(next);
  return { deleted: true };
}
