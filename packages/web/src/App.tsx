import { useEffect, useMemo, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { BentoGrid } from "@/components/ui/bento-grid";
import Leaderboard from "@/components/Leaderboard";
import StrategyCard from "@/components/StrategyCard";
import { fmtDateCn, type CardsData } from "@/types";

const DAY_MS = 120; // 每个交易日的播放间隔

export default function App() {
  const [data, setData] = useState<CardsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    fetch("/data/cards.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("no cards.json"))))
      .then(setData)
      .catch(() => setError("暂无数据：先跑 fin replay，再跑 fin report export"));
  }, []);

  const days = useMemo(() => {
    const s = new Set<string>();
    for (const c of data?.cards ?? []) for (const d of c.daily) s.add(d.date);
    return [...s].sort();
  }, [data]);

  const atEnd = days.length > 0 && idx >= days.length - 1;

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(
      () => setIdx((i) => Math.min(i + 1, days.length - 1)),
      DAY_MS,
    );
    return () => clearInterval(t);
  }, [playing, days.length]);

  useEffect(() => {
    if (playing && atEnd) setPlaying(false);
  }, [playing, atEnd]);

  const toggle = () => {
    if (playing) {
      setPlaying(false);
    } else {
      if (atEnd) setIdx(0);
      setPlaying(true);
    }
  };

  if (error) return <div className="p-8 text-sm opacity-60">{error}</div>;
  if (!data) return <div className="p-8 text-sm opacity-60">加载中…</div>;

  const day = days.length ? days[Math.min(idx, days.length - 1)] : null;

  return (
    <div className="relative min-h-screen bg-background text-foreground">
      {/* 背景网格 + 光晕 */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,#000_60%,transparent_100%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-0 h-72 bg-[radial-gradient(ellipse_60%_80%_at_50%_-10%,rgba(52,211,153,0.12),transparent)]"
      />

      <div className="relative z-10 px-8 pb-8">
        <header className="sticky top-0 z-20 -mx-8 px-8 py-3 flex items-center justify-between border-b border-border bg-background/85 backdrop-blur">
          <h1 className="text-lg font-semibold tracking-wide">策略观测台</h1>
          <div className="flex items-center gap-3 tabular-nums">
            <span className="text-base font-semibold tracking-wider">
              {day ? fmtDateCn(day) : "—"}
            </span>
            <button
              onClick={toggle}
              title={playing ? "暂停" : atEnd ? "重播" : "播放"}
              aria-label={playing ? "暂停" : atEnd ? "重播" : "播放"}
              className={
                "flex items-center justify-center w-7 h-7 rounded-full border cursor-pointer transition-colors " +
                (playing
                  ? "text-emerald-400 border-emerald-400/60 hover:bg-emerald-400/10"
                  : "opacity-60 hover:opacity-100")
              }
            >
              {playing ? (
                <Pause className="h-3.5 w-3.5" />
              ) : atEnd ? (
                <RotateCcw className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </header>

        <div className="mt-6 flex items-start gap-5">
          <aside className="w-[300px] shrink-0 sticky top-[64px]">
            <Leaderboard cards={data.cards} day={day} />
          </aside>
          <div className="flex-1 min-w-0">
            <BentoGrid className="gap-5 auto-rows-auto md:auto-rows-[336px] md:grid-cols-2 xl:grid-cols-3 max-w-none mx-0">
              {data.cards.map((c, i) => (
                <StrategyCard
                  key={c.strategy}
                  card={c}
                  day={day}
                  index={i}
                  ended={atEnd}
                />
              ))}
            </BentoGrid>
          </div>
        </div>
      </div>
    </div>
  );
}
