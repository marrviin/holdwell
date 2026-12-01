/** 交易日与 ISO 周。交易日序列由指数日线反推，不内置节假日表。 */

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));

export function toDateStr(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
}

export function addDays(s: string, n: number): string {
  const d = parseDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return toDateStr(d);
}

export function isWeekend(s: string): boolean {
  const w = parseDate(s).getUTCDay();
  return w === 0 || w === 6;
}

/** 下一个工作日（跳过周末与 config/calendar.yaml 里登记的休市日），不含 after 当日 */
export function nextBusinessDay(after: string, holidays: string[] = []): string {
  const set = new Set(holidays);
  let d = addDays(after, 1);
  while (isWeekend(d) || set.has(d)) d = addDays(d, 1);
  return d;
}

/** 从 from 往后数 n 个工作日，跳过周末与休市日 */
export function addBusinessDays(from: string, n: number, holidays: string[] = []): string {
  const set = new Set(holidays);
  let d = from;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (!isWeekend(d) && !set.has(d)) left--;
  }
  return d;
}

/** ISO-8601 周编号，例如 2026-W48 */
export function isoWeek(dateStr: string): string {
  const d = parseDate(dateStr);
  const day = (d.getUTCDay() + 6) % 7; // 周一=0
  const thursday = new Date(d);
  thursday.setUTCDate(d.getUTCDate() - day + 3);
  const year = thursday.getUTCFullYear();
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const week = Math.floor(((thursday.getTime() - jan1.getTime()) / 86400000 + 1) / 7) + 1;
  return `${year}-W${pad(week)}`;
}

/** 该 ISO 周的周一 */
export function weekMonday(dateStr: string): string {
  const d = parseDate(dateStr);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return toDateStr(d);
}

export function weekOf(mondayStr: string): string {
  return isoWeek(mondayStr);
}

/** ISO 周 → 该周周一，例如 2026-W48 → 2026-11-23 */
export function mondayOfWeek(week: string): string {
  const m = week.match(/^(\d{4})-W(\d{2})$/);
  if (!m) throw new Error(`非法周编号: ${week}`);
  const year = Number(m[1]);
  const wn = Number(m[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = (jan4.getUTCDay() + 6) % 7; // 周一=0
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - jan4Day);
  const target = new Date(week1Monday);
  target.setUTCDate(week1Monday.getUTCDate() + (wn - 1) * 7);
  return toDateStr(target);
}

export function shiftWeek(mondayStr: string, n: number): string {
  return addDays(mondayStr, n * 7);
}

/** 给定交易日序列，取 >= after 的第一个交易日 */
export function nextTradingDay(tradingDays: string[], after: string): string | null {
  return tradingDays.find((d) => d > after) ?? null;
}

/** 给定交易日序列，取 >= after 的第 n 个交易日（n 从 1 开始） */
export function nthTradingDay(tradingDays: string[], after: string, n: number): string | null {
  const idx = tradingDays.findIndex((d) => d >= after);
  if (idx < 0) return null;
  return tradingDays[idx + n - 1] ?? null;
}

/** 把交易日序列裁到 <= asOf */
export function truncateTo(tradingDays: string[], asOf: string): string[] {
  return tradingDays.filter((d) => d <= asOf);
}

/** 下一个工作日（仅跳过周末，不含节假日）——日历未覆盖未来时的兜底 */
export function nextWeekday(after: string): string {
  let d = addDays(after, 1);
  while (isWeekend(d)) d = addDays(d, 1);
  return d;
}

/** 从某日往后加 n 个工作日（不含起点） */
export function addWeekdays(from: string, n: number): string {
  let d = from;
  let left = n;
  while (left > 0) {
    d = nextWeekday(d);
    left--;
  }
  return d;
}
