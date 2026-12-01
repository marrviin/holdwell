import { useEffect, useState } from "react";
import { motion } from "motion/react";
import NumberTicker from "@/components/NumberTicker";
import EquityChart from "@/components/EquityChart";
import { fmtPct } from "@/types";
import { alignIndexToDays } from "@/lib/index-align";

const UP = "#ef5350"; // 红涨
const DOWN = "#00D492"; // 绿跌

interface IndexData {
  name: string;
  code: string;
  close: number;
  pct: number;
  daily: { date: string; equity: number }[];
}

/** 左栏指数卡片：默认上证指数，跟随回放日期逐日推进 */
export default function IndexCard({
  secid = "1.000001",
  day,
  days,
  onPct,
}: {
  secid?: string;
  /** 当前回放到的交易日 */
  day: string | null;
  /** 回放交易日序列：指数只在这串日期上取点，与右侧卡片严格同长同序 */
  days: readonly string[];
  /** 指数涨跌幅上报（背景色调跟随此值） */
  onPct?: (pct: number) => void;
}) {
  const [data, setData] = useState<IndexData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch(
      `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3&fields2=f51,f53&klt=101&fqt=1&end=20500101&lmt=120`,
    )
      .then((r) => r.json())
      .then((j) => {
        const d = j?.data;
        if (!d?.klines?.length) throw new Error("no klines");
        const daily = d.klines.map((s: string) => {
          const [date, close] = s.split(",");
          return { date, equity: +close };
        });
        setData({
          name: d.name,
          code: `${d.market === 1 ? "SH" : "SZ"}${d.code}`,
          close: daily.at(-1)!.equity,
          pct: 0,
          daily,
        });
      })
      .catch(() => setFailed(true));
  }, [secid]);

  // 与右侧策略卡片一致：对齐到回放交易日（x 轴固定、长度一致），由 upTo 控制逐日推进
  const windowDaily = data
    ? alignIndexToDays(
        data.daily.map((d) => ({ date: d.date, close: d.equity })),
        days,
      )
    : undefined;
  const first = windowDaily?.[0]?.equity ?? 0;
  const lastClose =
    windowDaily?.filter((d) => !day || d.date <= day).at(-1)?.equity ?? 0;
  const pct =
    windowDaily && windowDaily.length > 0 && first > 0
      ? (lastClose - first) / first
      : 0;

  useEffect(() => {
    onPct?.(pct);
  }, [pct, onPct]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20, filter: "blur(6px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.5, ease: [0.21, 0.47, 0.32, 0.98] }}
      className="glass-card flex h-full flex-col p-3"
    >
      {failed ? (
        <div className="h-[110px] flex items-center text-xs opacity-60">
          指数数据加载失败
        </div>
      ) : !data ? (
        <div className="h-[110px] flex items-center text-xs opacity-60">
          加载中…
        </div>
      ) : !windowDaily?.length ? (
        <div className="h-[110px] flex items-center text-xs opacity-60">
          回放时段无指数数据
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-1">
          <div className="flex justify-between items-end gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="w-[7px] h-[7px] rounded-full shrink-0 bg-emerald-400 animate-breathe" />
                <span className="text-sm font-semibold truncate">
                  {data.name}
                </span>
              </div>
              <div className="text-[11px] font-mono opacity-50">
                {data.code}
              </div>
            </div>
            <div
              className="text-right shrink-0 font-mono tabular-nums"
              style={{ color: pct >= 0 ? UP : DOWN }}
            >
              <div className="text-lg font-semibold leading-6">
                <NumberTicker value={lastClose} duration={0.12} />
              </div>
              <div className="text-xs">
                {(pct >= 0 ? "+" : "") + fmtPct(pct)}
              </div>
            </div>
          </div>
          <div className="min-h-[70px] flex-1">
            <EquityChart
              fill
              daily={windowDaily}
              startEquity={first}
              upTo={day ?? windowDaily.at(-1)!.date}
            />
          </div>
        </div>
      )}
    </motion.div>
  );
}
