/**
 * 把指数日线对齐到回放交易日。
 *
 * 指数来自真实行情（按 lmt 取最近若干根），它的日期与回放窗口不一定同长同序：
 * 多出来的窗口外交易日会把曲线画到板子外面，缺的交易日又会让 x 轴错位。
 * 这里按回放日逐日取一根，缺失日沿用前一收盘，保证指数曲线与策略卡片同长同序。
 */
export interface IndexBar {
  date: string;
  close: number;
}

export function alignIndexToDays(
  bars: readonly IndexBar[],
  days: readonly string[],
): { date: string; equity: number }[] {
  if (!days.length) return [];
  const sorted = [...bars].sort((a, b) => (a.date < b.date ? -1 : 1));
  const out: { date: string; equity: number }[] = [];
  let i = 0;
  let last: number | null = sorted[0]?.close ?? null;
  for (const day of days) {
    while (i < sorted.length && sorted[i].date <= day) {
      last = sorted[i].close;
      i++;
    }
    if (last === null) continue;
    out.push({ date: day, equity: last });
  }
  return out;
}
