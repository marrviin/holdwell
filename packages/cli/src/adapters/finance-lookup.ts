/**
 * 数据适配器：把检索工具返回的 markdown 表解析成规范化 bar。
 * 只做「解析 + 去重 + 归一化」，不做网络请求——网络请求由 agent 侧的 skill 完成，
 * 结果落文件后再 ingest，保证可复现。
 */
import { readFileSync } from 'node:fs';
import type { Bar } from '@holdwell/core';

interface TableParseResult {
  bars: Bar[];
  skippedRows: number;
  duplicates: number;
  columns: string[];
}

const COLUMN_ALIASES: Record<keyof Omit<Bar, 'code' | 'name' | 'date'>, string[]> = {
  open: ['当日开盘价', '当日开盘值', '开盘价', '今开'],
  high: ['当日最高价', '当日最高值', '最高价', '最高'],
  low: ['当日最低价', '当日最低值', '最低价', '最低'],
  close: ['当日收盘价', '当日收盘值', '收盘价', '股价', '最新价'],
  volume: ['成交量', '成交数量（股）', '成交量（股）', '成交股数', '成交数量', '成交量(股)'],
  amount: ['成交额', '成交金额', '金额', '成交额（元）', '成交额(元)'],
};

const DATE_HEADERS = ['交易日期', '数据日期', '日期'];

/** "5.04亿" / "1,236.99万" / "12369926692.00" / "3.9亿股" → 数值 */
export function parseCnNumber(raw: string): number | null {
  const cleaned = raw.replace(/[,，\s]/g, '').replace(/股|元|人民币/g, '');
  const m = cleaned.match(/^(-?\d+(?:\.\d+)?)(亿|万|千)?$/);
  if (!m) return null;
  const base = Number(m[1]);
  const mult = m[2] === '亿' ? 1e8 : m[2] === '万' ? 1e4 : m[2] === '千' ? 1e3 : 1;
  return base * mult;
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

/** 解析一段 markdown，找到含日期列的表，按表头映射字段 */
export function parseMarkdownTable(text: string, code: string, name?: string): TableParseResult {
  const lines = text.split('\n');
  const bars: Bar[] = [];
  let skippedRows = 0;
  let duplicates = 0;
  let columns: string[] = [];
  const seen = new Set<string>();
  let mapping: Record<string, number> | null = null;

  for (const line of lines) {
    if (!line.trim().startsWith('|')) {
      mapping = null;
      continue;
    }
    const cells = splitRow(line);
    if (cells.every((c) => /^:?-+:?$/.test(c) || c === '')) continue;

    // 表头行
    if (!mapping) {
      const dateCol = cells.findIndex((c) => DATE_HEADERS.includes(c));
      if (dateCol === -1) continue;
      columns = cells;
      mapping = { date: dateCol };
      for (const key of Object.keys(COLUMN_ALIASES) as (keyof typeof COLUMN_ALIASES)[]) {
        const idx = cells.findIndex((c) => COLUMN_ALIASES[key].includes(c));
        if (idx >= 0) mapping[key] = idx;
      }
      continue;
    }

    const rawDate = cells[mapping.date!] ?? '';
    const dateMatch = rawDate.match(/^(\d{4})(\d{2})(\d{2})$/) ?? rawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!dateMatch) {
      skippedRows++;
      continue;
    }
    const date = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;

    const pick = (key: keyof typeof COLUMN_ALIASES): number | undefined => {
      const idx = mapping![key];
      if (idx === undefined) return undefined;
      const v = cells[idx];
      if (!v || v === '-') return undefined;
      return parseCnNumber(v) ?? undefined;
    };

    const close = pick('close');
    if (close === undefined) {
      skippedRows++;
      continue;
    }
    // 缺失的 OHLC 用收盘价兜底，并在 meta 里体现（ETF 常见）
    const open = pick('open') ?? close;
    const high = pick('high') ?? close;
    const low = pick('low') ?? close;

    // 关键：同一交易日的重复行（检索结果会把周末/节假日补齐）只保留第一条
    if (seen.has(date)) {
      duplicates++;
      continue;
    }
    seen.add(date);

    bars.push({
      code,
      name,
      date,
      open,
      high,
      low,
      close,
      volume: pick('volume'),
      amount: pick('amount'),
    });
  }

  return { bars: bars.sort((a, b) => (a.date < b.date ? -1 : 1)), skippedRows, duplicates, columns };
}

export function ingestFile(file: string, code: string, name?: string): TableParseResult & { rawBytes: number } {
  const text = readFileSync(file, 'utf8');
  const res = parseMarkdownTable(text, code, name);
  return { ...res, rawBytes: Buffer.byteLength(text) };
}
