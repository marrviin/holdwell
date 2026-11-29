export interface Position {
  symbol: string;
  name: string;
  qty: number;
  avgCost: number;
  markPrice: number;
  pnlPct: number;
}

export interface DailySnap {
  date: string;
  equity: number;
  positions: Position[];
}

export interface Fill {
  date: string;
  side: "BUY" | "SELL";
  symbol: string;
  name: string;
  qty: number;
  price: number;
}

export interface EventLeg {
  side: "BUY" | "SELL";
  symbol: string;
  name: string;
  triggerOp?: string;
  triggerValue?: number;
  price?: number;
  amount?: number;
  qty?: number;
}

export interface EventItem {
  date: string;
  action: string;
  detail: string;
  orderId?: string;
  legs?: EventLeg[];
}

export interface StrategyCard {
  strategy: string;
  dir: string;
  name: string;
  description: string;
  status: "active" | "stopped";
  startEquity: number;
  equity: number;
  pnl: number;
  pnlPct: number;
  maxDrawdown: number;
  warnings: string[];
  daily: DailySnap[];
  fills: Fill[];
  events: EventItem[];
}

export interface CardsData {
  runId: string;
  fromWeek: string;
  weeks: number;
  cards: StrategyCard[];
}

export const fmtYuan = (v: number) =>
  "¥" +
  v.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const fmtPct = (v: number) => (v * 100).toFixed(2) + "%";

export const fmtDateCn = (d: string) => {
  const [y, m, day] = d.split("-");
  return `${y}年${m}月${day}日`;
};
