import { useCallback, useEffect, useRef, useState } from "react";
import { BOARD_H, BOARD_W, PulseBoard } from "./PulseBoard";
import { exportPulseVideo, downloadBlob } from "./export-pulse";
import type { PulseData } from "./types";

export function PulseApp() {
  const [data, setData] = useState<PulseData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [scale, setScale] = useState(1);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/data/pulse.json")
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(
            "还没有盘面数据。先在命令行跑：\nholdwell screen replay --screen <规则名>",
          );
        }
        return r.json();
      })
      .then((d: PulseData) => {
        setData(d);
        setIdx(Math.max(0, d.days.length - 1));
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  // 按视口高度缩放 1080×1440 画布
  useEffect(() => {
    const fit = () => {
      const el = wrapRef.current;
      if (!el) return;
      const h = el.clientHeight - 8;
      const w = el.clientWidth - 8;
      setScale(Math.min(h / BOARD_H, w / BOARD_W, 1));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const days = data?.days ?? [];
  const day = days[Math.min(idx, days.length - 1)];

  // 播放：每 620ms 推进一天，到末尾停住
  useEffect(() => {
    if (!playing || days.length === 0) return;
    const t = setInterval(() => {
      setIdx((i) => {
        if (i >= days.length - 1) {
          setPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, 620);
    return () => clearInterval(t);
  }, [playing, days.length]);

  const onExport = useCallback(async () => {
    if (!data || busy) return;
    setBusy("准备中");
    setProgress(0);
    try {
      const { blob, ext, seconds, hasAudio } = await exportPulseVideo({
        data,
        onProgress: (p, label) => {
          setProgress(p);
          if (label) setBusy(label);
        },
      });
      const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
      downloadBlob(`holdwell-pulse-${stamp}.${ext}`, blob);
      setBusy(`已导出 ${seconds.toFixed(1)}s${hasAudio ? "（含音效）" : "（无音轨）"}`);
      setTimeout(() => setBusy(null), 4000);
    } catch (e) {
      console.error(e);
      setBusy(`导出失败：${(e as Error).message}`);
      setTimeout(() => setBusy(null), 5000);
    }
  }, [data, busy]);

  if (error) {
    return (
      <div className="pa-empty">
        <h2>选股盘面 · 暂无数据</h2>
        <pre>{error}</pre>
        <p>
          数据来自 <code>holdwell screen replay</code>，产出 <code>.output/pulse/pulse.json</code>。
          <br />
          然后 <code>holdwell pulse</code> 启动本看板。
        </p>
      </div>
    );
  }

  if (!data || !day) {
    return <div className="pa-empty">加载中…</div>;
  }

  return (
    <div className="pa-shell">
      <div className="pa-stage" ref={wrapRef}>
        <div style={{ width: BOARD_W * scale, height: BOARD_H * scale }}>
          <div style={{ transform: `scale(${scale})`, transformOrigin: "top left" }}>
            <PulseBoard
              day={day}
              screenName={data.screen.name}
              staticMode={!!busy}
            />
          </div>
        </div>
      </div>

      <div className="pa-bar">
        <button className="pa-play" onClick={() => setPlaying((p) => !p)}>
          {playing ? "❚❚ 暂停" : "▶ 播放"}
        </button>
        <input
          className="pa-range"
          type="range"
          min={0}
          max={days.length - 1}
          value={Math.min(idx, days.length - 1)}
          onChange={(e) => {
            setPlaying(false);
            setIdx(Number(e.target.value));
          }}
        />
        <div className="pa-date">
          {day.date}
          <s>
            {idx + 1}/{days.length}
          </s>
        </div>
        <button className="pa-export" onClick={onExport} disabled={!!busy}>
          {busy ?? "导出 3:4 视频"}
        </button>
        {progress > 0 && progress < 1 && (
          <div className="pa-progress">
            <i style={{ width: `${progress * 100}%` }} />
          </div>
        )}
      </div>
    </div>
  );
}
