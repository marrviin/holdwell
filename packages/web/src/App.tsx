import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import IndexCard from "@/components/IndexCard";
import { BentoGrid } from "@/components/ui/bento-grid";
import Leaderboard from "@/components/Leaderboard";
import StrategyCard from "@/components/StrategyCard";
import { fmtDateCn, type CardsData } from "@/types";
import { setSfxMuted, sfxKeyboard, sfxKeyboardStop, sfxPop } from "@/lib/sfx";
const DAY_MS = 120; // 每个交易日的播放间隔
const GLOW_SIGN_DEBOUNCE_MS = 360; // 背景红绿切换防抖

export default function App() {
  const [data, setData] = useState<CardsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);

  // 指数卡 → 策略卡 连线
  const indexRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [flowPaths, setFlowPaths] = useState<{ id: string; d: string; len: number }[]>([]);

  const recomputeFlows = useCallback(() => {
    const idxEl = indexRef.current;
    if (!idxEl || window.innerWidth < 1024) {
      setFlowPaths((prev) => (prev.length ? [] : prev));
      return;
    }
    // 文档坐标系：rect + 当前滚动偏移。目标端在文档空间恒定，
    // 滚动时连线随内容原生移动，无需逐帧重算（sticky 起点除外）。
    const sx = window.scrollX;
    const sy = window.scrollY;
    const i = idxEl.getBoundingClientRect();
    const x0 = i.right + sx;
    const next: { id: string; d: string; len: number }[] = [];

    // Edge bundling（不交叉性质）：目标按 y 排序，起点锚点与控制点同样单调排列，
    // 同源贝塞尔曲线族即两两不相交，也不会缠绕。
    // 所有卡片的线常驻（不按视口裁剪）：滚动只更新坐标、不增删线，光点产生与滚动彻底解耦
    const cardEls = [...cardRefs.current.entries()];
    const targets = cardEls
      .map(([id, el]) => {
        const r = el.getBoundingClientRect();
        return { id, left: r.left + sx, top: r.top + sy, height: r.height };
      })
      .sort((a, b) => a.top - b.top);
    targets.forEach((t) => {
      // 起点保持唯一：全部从指数卡折线区域右缘同一点出发，
      // 靠锚点/控制点的单调排列保证曲线族不交叉
      const anchorT = 0.62;
      const y0 = i.top + sy + i.height * anchorT;
      const x1 = t.left;
      const y1 = t.top + t.height * 0.55;
      const dx = Math.max(24, x1 - x0);
      // 单调控制点：曲线收紧在间隙内（不鼓出到卡上），中途平滑分离
      const c1x = x0 + dx * 0.35;
      const c1y = y0 + (y1 - y0) * 0.2;
      const c2x = x1 - dx * 0.35;
      const c2y = y0 + (y1 - y0) * 0.8;
      const d = `M ${x0} ${y0} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x1} ${y1}`;
      // 按路径实际长度换算动画时长，保证各条线光点速度一致
      const probe = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      probe.setAttribute("d", d);
      const len = probe.getTotalLength?.() ?? 100;
      next.push({ id: `flow-${t.id}`, d, len });
    });
    setFlowPaths((prev) =>
      prev.length === next.length && prev.every((p, k) => p.d === next[k].d)
        ? prev
        : next,
    );
  }, []);

  useEffect(() => {
    recomputeFlows();
    const onFrame = () => requestAnimationFrame(recomputeFlows);
    window.addEventListener("resize", onFrame);
    window.addEventListener("scroll", onFrame, true);
    const t = setInterval(recomputeFlows, 500);
    return () => {
      window.removeEventListener("resize", onFrame);
      window.removeEventListener("scroll", onFrame, true);
      clearInterval(t);
    };
  }, [recomputeFlows]);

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

  // 背景色调跟随左侧上证指数的涨跌（null = 指数数据未加载/失败）
  const day = days.length ? days[Math.min(idx, days.length - 1)] : null;

  // 连线流光：每 14 个交易日释放一个光点（pop 音效由光点元素的 animationstart 事件驱动）
  const flowSlots = Math.floor((idx + 1) / 14);

  // 键盘氛围音：回放日落在 [首个条件单事件日, 最后一个条件单事件日] 区间内时，
  // 以随机间隔循环播放；离开区间（或静音）即停
  const [kbRange, setKbRange] = useState<[string, string] | null>(null);
  useEffect(() => {
    if (!data) return;
    let first: string | null = null;
    let last: string | null = null;
    for (const c of data.cards) {
      for (const e of c.events) {
        if (!e.legs?.length) continue;
        if (!first || e.date < first) first = e.date;
        if (!last || e.date > last) last = e.date;
      }
    }
    setKbRange(first && last ? [first, last] : null);
  }, [data]);
  // 模拟停止（暂停或播完）时键盘音也结束
  const kbActive =
    playing &&
    kbRange !== null &&
    day !== null &&
    day >= kbRange[0] &&
    day <= kbRange[1];
  const kbActiveRef = useRef(false);
  useEffect(() => {
    kbActiveRef.current = kbActive;
  }, [kbActive]);
  useEffect(() => {
    if (muted || !kbActive) return;
    let stopped = false;
    let timer: number | undefined;
    const loop = () => {
      if (stopped) return;
      sfxKeyboard();
      timer = window.setTimeout(() => {
        // 随机间隔 0.8~3s；每次响前检查是否仍在条件单区间内
        if (kbActiveRef.current) loop();
      }, 800 + Math.random() * 2200);
    };
    timer = window.setTimeout(loop, 200 + Math.random() * 800);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      // 离开条件单区间/暂停/播完时，正在播放的那段键盘音也要立即掐断
      sfxKeyboardStop();
    };
  }, [muted, kbActive]);

  const [indexPct, setIndexPct] = useState<number | null>(null);
  const [glowSide, setGlowSide] = useState<"up" | "down" | null>(null);
  const glowSideRef = useRef<"up" | "down" | null>(null);
  const glowTimer = useRef<number | undefined>(undefined);

  // 红绿切换防抖：指数符号需持续 GLOW_SIGN_DEBOUNCE_MS 才真正变色，避免回放中闪跳
  useEffect(() => {
    if (indexPct === null) {
      window.clearTimeout(glowTimer.current);
      glowSideRef.current = null;
      setGlowSide(null);
      return;
    }
    const side = indexPct >= 0 ? "up" : "down";
    // 首次出现直接应用，之后变更需持续保持才切换
    if (glowSideRef.current === null || side === glowSideRef.current) {
      if (side !== glowSideRef.current) {
        glowSideRef.current = side;
        setGlowSide(side);
      }
      return;
    }
    window.clearTimeout(glowTimer.current);
    glowTimer.current = window.setTimeout(() => {
      glowSideRef.current = side;
      setGlowSide(side);
    }, GLOW_SIGN_DEBOUNCE_MS);
    return () => window.clearTimeout(glowTimer.current);
  }, [indexPct]);

  const tint =
    indexPct === null || indexPct === 0
      ? 0
      : Math.max(0.25, Math.min(0.4, Math.abs(indexPct) * 6));

  if (error) return <div className="p-8 text-sm opacity-60">{error}</div>;
  if (!data) return <div className="p-8 text-sm opacity-60">加载中…</div>;

  return (
    <div className="relative min-h-screen bg-background text-foreground">
      {/* Aurora 背景：全部漫游，主光斑颜色随组合盈亏在红/绿间切换，蓝色为中性辅斑 */}
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div
          className="aurora-blob-a absolute -top-24 left-[5%] h-[620px] w-[74%] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(239,83,80,0.13),transparent_70%)]"
          style={{ opacity: glowSide === "up" ? Math.max(0.5, tint) : 0 }}
        />
        <div
          className="aurora-blob-a absolute -top-24 left-[5%] h-[620px] w-[74%] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(0,212,146,0.13),transparent_70%)]"
          style={{ opacity: glowSide === "down" ? Math.max(0.5, tint) : 0 }}
        />
        <div className="aurora-blob-b absolute top-[32%] -right-[10%] h-[580px] w-[66%] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(56,189,248,0.1),transparent_70%)]" />
      </div>
      {/* 背景网格 */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,#000_60%,transparent_100%)]"
      />

      <div className="relative z-10 px-8 pb-8">
        <header className="sticky top-0 z-20 -mx-8 px-8 py-3 flex items-center justify-between border-b border-border bg-background/85 backdrop-blur">
          <h1 className="text-lg font-semibold tracking-wide">策略观测台</h1>
          <div className="flex items-center gap-3 tabular-nums">
            <span className="text-base font-semibold tracking-wider">
              {day ? fmtDateCn(day) : "—"}
            </span>
            <button
              onClick={() => {
                const m = !muted;
                setMuted(m);
                setSfxMuted(m);
              }}
              title={muted ? "开启音效" : "静音"}
              aria-label={muted ? "开启音效" : "静音"}
              className="flex items-center justify-center w-7 h-7 rounded-full border cursor-pointer transition-colors opacity-60 hover:opacity-100"
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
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
          <aside className="w-[300px] shrink-0 space-y-4">
            <div ref={indexRef}>
              <IndexCard
                day={day}
                windowStart={days[0] ?? null}
                onPct={setIndexPct}
              />
            </div>
            <Leaderboard cards={data.cards} day={day} />
          </aside>
          <div className="flex-1 min-w-0">
            <BentoGrid className="gap-5 auto-rows-auto md:auto-rows-[336px] md:grid-cols-2 xl:grid-cols-3 max-w-none mx-0">
              {data.cards.map((c, i) => (
                <div
                  key={c.strategy}
                  ref={(el) => {
                    if (el) cardRefs.current.set(c.strategy, el);
                    else cardRefs.current.delete(c.strategy);
                  }}
                >
                  <StrategyCard
                    card={c}
                    day={day}
                    index={i}
                    ended={atEnd}
                  />
                </div>
              ))}
            </BentoGrid>
          </div>
        </div>

      </div>

      {/* 指数卡 → 策略卡 连线与流光 */}
      <svg
        className="pointer-events-none absolute inset-0 z-[5]"
        width="100%"
        height="100%"
      >
        {flowPaths.map((p) => (
          <path
            key={p.id}
            d={p.d}
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1"
          />
        ))}
      </svg>
      <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
        {flowPaths.map((p, li) => {
          const dur = Math.max(0.3, p.len / 140);
          // 以最长路径耗时为共同到达时刻：短线延迟出发，所有光点同时抵达目标卡
          const arrival = Math.max(
            ...flowPaths.map((q) => Math.max(0.3, q.len / 140)),
          );
          const delay = Math.max(0, arrival - dur);
          return (
            <Fragment key={p.id}>
              {Array.from({ length: flowSlots }, (_, k) => (
                <span
                  key={`${p.id}-${k}`}
                  className="flow-dot"
                  // 声音绑定动画真正开始（视觉出现）那一刻；模拟停止时不发声
                  onAnimationStart={() => {
                    if (playing) sfxPop(li * 60);
                  }}
                  style={
                    {
                      "--flow-path": `path('${p.d}')`,
                      // 单次旅程；backwards：延迟等待期间保持隐形停在起点
                      animationDelay: `${delay}s`,
                      animationDuration: `${dur}s`,
                      animationIterationCount: 1,
                      animationFillMode: "both",
                      // 暂停中冻结；播完（atEnd）让光点正常走完消散
                      animationPlayState:
                        playing || atEnd ? "running" : "paused",
                    } as React.CSSProperties
                  }
                />
              ))}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
