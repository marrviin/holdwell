/** pulse 看板的数据契约：由 `holdwell screen replay` 写进 .output/pulse/pulse.json */

export interface PulseFilter {
  field: string;
  op: string;
  value: number | [number, number];
  label?: string;
}

export interface PulseItem {
  code: string;
  name: string;
  sector?: string;
  close: number | null;
  /** 当日涨跌，百分数（3.48 = +3.48%） */
  chg: number;
  /** 20 日均成交额，元 */
  amount: number;
  mom20: number | null;
  vol20: number | null;
  distMA20: number | null;
  passed: boolean;
  rank: number | null;
  reason: string | null;
}

export interface PulseDay {
  date: string;
  items: PulseItem[];
  passed: number;
  total: number;
}

export interface PulseData {
  runId: string;
  generatedAt: string;
  screen: {
    name: string;
    digest: string;
    rank: string;
    limit: number;
    filters: PulseFilter[];
  };
  snapshot: { asOf: string; digest: string };
  from: string;
  to: string;
  days: PulseDay[];
}
