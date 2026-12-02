import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Frame,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from "lucide-react";
import IndexCard from "@/components/IndexCard";
import Leaderboard from "@/components/Leaderboard";
import Clawd from "@/components/Clawd";
import StrategyCard from "@/components/StrategyCard";
import SummaryStrip from "@/components/SummaryStrip";
import BoardFooter from "@/components/BoardFooter";
import BoardTitle from "@/components/BoardTitle";
import FlowEdges from "@/components/FlowEdges";
import InfiniteCanvas, { type MiniNode } from "@/canvas/InfiniteCanvas";
import CanvasNode from "@/canvas/CanvasNode";
import { buildLayout, positionOf, type NodePositions } from "@/canvas/layout";
import { fmtDateCn, type CardsData } from "@/types";
import {
  primeSfx,
  setSfxMuted,
  sfxAudioState,
  sfxKeyboard,
  sfxKeyboardStop,
  sfxPop,
} from "@/lib/sfx";

const DAY_MS = 120; // 每个交易日的播放间隔
const GLOW_SIGN_DEBOUNCE_MS = 360; // 背景红绿切换防抖
const POS_KEY = "holdwell.dashboard.positions.v4";

interface ExportState {
  running: boolean;
  progress: number;
  frame: number;
  total: number;
  done?: boolean;
  /** 导出成功但没带音轨时的提示（浏览器不支持 AAC 编码时会出现无声视频） */
  note?: string;
  error?: string;
}

function loadPositions(): NodePositions {
  try {
    const raw = localStorage.getItem(POS_KEY);
    const parsed = raw ? (JSON.parse(raw) as NodePositions) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export default function App() {
  const [data, setData] = useState<CardsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  // 音效是否已被用户手势解锁（未解锁时顶栏给出「点击开启音效」提示）
  const [audioReady, setAudioReady] = useState<"running" | "suspended" | "unavailable">(
    "suspended",
  );
  const [showFrame, setShowFrame] = useState(true);
  const [positions, setPositions] = useState<NodePositions>(loadPositions);
  const [exp, setExp] = useState<ExportState | null>(null);
  const cancelExport = useRef(false);

  useEffect(() => {
    fetch("/data/cards.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("no cards.json"))))
      .then(setData)
      .catch(() => setError("还没有策略数据：先按 holdwell 技能创建一个策略，再 holdwell replay 12 周 + holdwell report export"));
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

  useEffect(() => {
    const tick = () => setAudioReady(sfxAudioState());
    tick();
    const iv = window.setInterval(tick, 700);
    return () => window.clearInterval(iv);
  }, []);

  // 连线流光：每 14 个交易日释放一个光点
  const flowSlots = Math.floor((idx + 1) / 14);
  // 光点出现的音效改成跟数据时钟走（不再依赖 CSS animationStart，避免事件不触发时静默）
  const prevSlotsRef = useRef(0);
  useEffect(() => {
    if (!playing) {
      prevSlotsRef.current = flowSlots;
      return;
    }
    if (flowSlots > prevSlotsRef.current) sfxPop(0);
    prevSlotsRef.current = flowSlots;
  }, [flowSlots, playing]);

  // 键盘氛围音：回放日落在 [首个条件单事件日, 最后一个条件单事件日] 区间内时循环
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
        if (kbActiveRef.current) loop();
      }, 800 + Math.random() * 2200);
    };
    timer = window.setTimeout(loop, 200 + Math.random() * 800);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      sfxKeyboardStop();
    };
  }, [muted, kbActive]);

  const [indexPct, setIndexPct] = useState<number | null>(null);
  const [glowSide, setGlowSide] = useState<"up" | "down" | null>(null);
  const glowSideRef = useRef<"up" | "down" | null>(null);
  const glowTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (indexPct === null) {
      window.clearTimeout(glowTimer.current);
      glowSideRef.current = null;
      setGlowSide(null);
      return;
    }
    const side = indexPct >= 0 ? "up" : "down";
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

  // 布局：默认按 3:4 画框排版，拖拽后位置覆盖
  const cards = data?.cards ?? [];
  const layout = useMemo(
    () => buildLayout(cards.map((c) => c.strategy)),
    [cards],
  );

  const rectOf = useCallback(
    (id: string) => positionOf(layout, positions, id),
    [layout, positions],
  );

  const onMove = useCallback((id: string, pos: { x: number; y: number }) => {
    setPositions((prev) => {
      const next = { ...prev, [id]: pos };
      try {
        localStorage.setItem(POS_KEY, JSON.stringify(next));
      } catch {
        /* 隐私模式下忽略 */
      }
      return next;
    });
  }, []);

  const resetLayout = () => {
    setPositions({});
    try {
      localStorage.removeItem(POS_KEY);
    } catch {
      /* ignore */
    }
  };

  const miniNodes: MiniNode[] = useMemo(() => {
    const list: MiniNode[] = [
      { id: "index", rect: rectOf("index"), label: "指数", color: "rgba(56,189,248,0.28)" },
      { id: "leaderboard", rect: rectOf("leaderboard"), label: "排名", color: "rgba(255,255,255,0.12)" },
      { id: "mascot", rect: rectOf("mascot"), label: "Clawd", color: "rgba(225,97,47,0.30)" },
      { id: "summary", rect: rectOf("summary"), label: "总览", color: "rgba(255,255,255,0.12)" },
    ];
    for (const c of cards)
      list.push({
        id: c.strategy,
        rect: rectOf(c.strategy),
        label: c.name,
        color: "rgba(255,255,255,0.22)",
      });
    return list;
  }, [cards, rectOf]);

  const flowCards = useMemo(
    () => cards.map((c) => rectOf(c.strategy)),
    [cards, rectOf],
  );

  const handleExport = async () => {
    if (!data || exp?.running) return;
    cancelExport.current = false;
    setExp({ running: true, progress: 0, frame: 0, total: 0 });
    try {
      const { exportBoardVideo, downloadBlob } = await import("@/lib/export-video");
      const res = await exportBoardVideo({
        data,
        days,
        shouldCancel: () => cancelExport.current,
        onProgress: (p, frame, total) =>
          setExp({ running: true, progress: p, frame, total }),
      });
      downloadBlob(`holdwell-board-3x4-${data.runId}.${res.ext}`, res.blob);
      setExp({
        running: false,
        progress: 1,
        frame: res.frames,
        total: res.frames,
        done: true,
        note: res.hasAudio
          ? undefined
          : "这条视频没有音轨：当前浏览器不支持 AAC 编码（Safari/Firefox 常见）或音效资源未加载，换 Chrome / Edge 重导即可带音效",
      });
      setTimeout(() => setExp(null), 2600);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setExp({
        running: false,
        progress: 0,
        frame: 0,
        total: 0,
        error: msg === "cancelled" ? "已取消导出" : `导出失败：${msg}`,
      });
      setTimeout(() => setExp(null), 3200);
    }
  };

  if (error) return <div className="p-8 text-sm opacity-60">{error}</div>;
  if (!data) return <div className="p-8 text-sm opacity-60">加载中…</div>;

  if (!data.cards.length)
    return (
      <div className="relative h-screen w-screen overflow-hidden bg-background text-foreground">
        <div className="mx-auto flex h-full max-w-[760px] flex-col justify-center gap-4 p-8">
          <div className="glass-card space-y-4 p-6">
            <div className="text-lg font-semibold">观测台还没有数据</div>
            <div className="text-xs leading-5 opacity-60">
              画布是空的是正常的：包里不带演示策略，holdwell 也不内置任何行情接口。
            </div>
            <ol className="space-y-3 text-[13px] leading-6">
              <li>
                <span className="font-semibold">1. 建策略</span>
                <div className="opacity-70">
                  跟 holdwell 技能说一句「帮我创建 ETF 动量轮动策略，回测两个月」；或
                  <span className="font-mono"> holdwell strategy scaffold --id s01 --sid s01 --name 示例</span>
                </div>
              </li>
              <li>
                <span className="font-semibold">2. 灌行情</span>
                <div className="opacity-70">
                  由金融数据检索能力取日线、落成
                  <span className="font-mono"> data/raw/&lt;code&gt;.md</span>（标的池 + 指数
                  <span className="font-mono"> 000001</span>），再
                  <span className="font-mono"> holdwell data ingest --code 510300 --file data/raw/510300.md</span>
                </div>
              </li>
              <li>
                <span className="font-semibold">3. 回放并出图</span>
                <div className="opacity-70">
                  <span className="font-mono">holdwell replay --from 2026-W40 --weeks 9 --snapshot &lt;asOf&gt;</span>
                  →<span className="font-mono"> holdwell report export</span> → 刷新本页
                </div>
              </li>
            </ol>
            <div className="text-[11px] leading-5 opacity-45">
              没有真实行情只能验链路：data fixture 之后所有命令要加 --allow-synthetic，数字无投资含义。
            </div>
          </div>
        </div>
      </div>
    );

  const dragCount = Object.keys(positions).length;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-background text-foreground">
      {/* Aurora 背景：屏幕空间漫游，主光斑颜色随指数盈亏切换 */}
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

      {/* 画布本体 */}
      <div className="absolute inset-0 z-10">
        <InfiniteCanvas nodes={miniNodes} showFrame={showFrame}>
          {/* 标题块（属于画框内容，导出时一起入镜） */}
          <div
            className="pointer-events-none absolute"
            style={{
              left: layout.title.x,
              top: layout.title.y,
              width: layout.title.w,
              height: layout.title.h,
            }}
          >
            <BoardTitle day={day} runId={data.runId} weeks={data.weeks} />
          </div>

          {/* 连线流光：世界坐标绘制，挂在卡片下层 */}
          <FlowEdges
            index={rectOf("index")}
            leaderboard={rectOf("leaderboard")}
            cards={flowCards}
            slots={flowSlots}
            playing={playing}
          />

          <CanvasNode id="index" rect={rectOf("index")} onMove={onMove}>
            <IndexCard index={data.index} day={day} days={days} onPct={setIndexPct} />
          </CanvasNode>

          <CanvasNode id="leaderboard" rect={rectOf("leaderboard")} onMove={onMove}>
            <Leaderboard cards={data.cards} day={day} />
          </CanvasNode>

          {/* 排行卡下面的 Clawd：会浮动、眨眼、摆手 */}
          <CanvasNode id="mascot" rect={rectOf("mascot")} onMove={onMove}>
            <Clawd />
          </CanvasNode>

          {data.cards.map((c, i) => (
            <CanvasNode
              key={c.strategy}
              id={c.strategy}
              rect={rectOf(c.strategy)}
              onMove={onMove}
            >
              <StrategyCard card={c} day={day} index={i} ended={atEnd} />
            </CanvasNode>
          ))}

          <CanvasNode id="summary" rect={rectOf("summary")} onMove={onMove}>
            <SummaryStrip cards={data.cards} day={day} />
          </CanvasNode>

          {/* 页脚：导出视频的落款位 + 回放进度 */}
          <div
            className="pointer-events-none absolute"
            style={{
              left: layout.footer.x,
              top: layout.footer.y,
              width: layout.footer.w,
              height: layout.footer.h,
            }}
          >
            <BoardFooter
              runId={data.runId}
              weeks={data.weeks}
              day={day}
              total={days.length}
              index={idx}
            />
          </div>
        </InfiniteCanvas>
      </div>

      {/* 顶部栏（浮在画布上） */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between bg-gradient-to-b from-background via-background/85 to-transparent px-6 pb-6 pt-3 backdrop-blur-[2px]">
        <h1 className="text-sm font-semibold tracking-wide opacity-80">策略观测台</h1>
        <div className="pointer-events-auto flex items-center gap-2 tabular-nums">
          <span className="mr-1 hidden font-mono text-[11px] tracking-wide opacity-40 lg:inline">
            滚轮平移 · ⌘/Ctrl+滚轮缩放 · 空格/空白处拖拽
          </span>
          {dragCount > 0 && (
            <button
              onClick={resetLayout}
              className="flex h-7 cursor-pointer items-center rounded-full border px-2.5 text-[11px] opacity-50 transition-colors hover:opacity-100"
              title="卡片回到默认布局"
            >
              重置布局
            </button>
          )}
          <button
            onClick={() => setShowFrame((v) => !v)}
            title={showFrame ? "隐藏 3:4 导出画框" : "显示 3:4 导出画框"}
            aria-label={showFrame ? "隐藏 3:4 导出画框" : "显示 3:4 导出画框"}
            className={
              "flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border transition-colors " +
              (showFrame
                ? "border-sky-400/50 text-sky-300/80 hover:bg-sky-400/10"
                : "opacity-60 hover:opacity-100")
            }
          >
            <Frame className="h-3.5 w-3.5" />
          </button>
          <span className="text-base font-semibold tracking-wider">
            {day ? fmtDateCn(day) : "—"}
          </span>
          <button
            onClick={handleExport}
            disabled={exp?.running}
            title="导出 3:4 视频（1080 × 1440 · 30fps）"
            className="flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-sky-400/50 bg-sky-400/10 px-3 text-[11px] text-sky-300 transition-colors hover:bg-sky-400/20 disabled:cursor-default disabled:opacity-50"
          >
            {exp?.running ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            导出 3:4
          </button>
          {!muted && audioReady === "suspended" && (
            <button
              onClick={() => {
                primeSfx();
                setAudioReady(sfxAudioState());
              }}
              title="浏览器要求先有一次交互才能出声"
              className="flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 text-[11px] text-amber-300/90 transition-colors hover:bg-amber-400/20"
            >
              <Volume2 className="h-3 w-3" />
              点击开启音效
            </button>
          )}
          <button
            onClick={() => {
              const m = !muted;
              setMuted(m);
              setSfxMuted(m);
            }}
            title={muted ? "开启音效" : "静音"}
            aria-label={muted ? "开启音效" : "静音"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border opacity-60 transition-colors hover:opacity-100"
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
              "flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border transition-colors " +
              (playing
                ? "border-emerald-400/60 text-emerald-400 hover:bg-emerald-400/10"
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

      {/* 导出进度：底部浮层，可取消 */}
      {exp && (
        <div className="pointer-events-none absolute inset-x-0 bottom-6 z-40 flex justify-center px-4">
          <div className="pointer-events-auto w-[420px] max-w-full rounded-xl border border-border bg-background/90 p-4 shadow-2xl backdrop-blur">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                {exp.error ? null : exp.done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                )}
                {exp.error ? exp.error : exp.done ? "已导出 MP4" : "正在渲染 3:4 视频"}
              </span>
              <span className="font-mono tabular-nums opacity-55">
                {exp.total ? `${Math.round(exp.progress * 100)}%` : "准备中"}
              </span>
            </div>
            {!exp.error && !exp.done && (
              <>
                <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-sky-400/80 transition-[width] duration-150"
                    style={{ width: `${Math.max(2, exp.progress * 100)}%` }}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] opacity-45">
                  <span>
                    1080 × 1440 · 30fps · {days.length} 个交易日
                    {exp.total ? ` · 第 ${exp.frame}/${exp.total} 帧` : ""}
                  </span>
                  <button
                    onClick={() => {
                      cancelExport.current = true;
                    }}
                    className="cursor-pointer underline decoration-dotted hover:opacity-100"
                  >
                    取消
                  </button>
                </div>
              </>
            )}
            {exp.done && (
              <div className="mt-2 text-[11px] opacity-45">
                已保存到下载目录：{days.length} 个交易日 · 1080×1440 MP4
              </div>
            )}
            {exp.done && exp.note && (
              <div className="mt-2 rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-1.5 text-[11px] leading-4 text-amber-200/90">
                {exp.note}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
