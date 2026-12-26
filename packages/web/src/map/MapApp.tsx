import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAP_H, MAP_W, createMapRenderer, type MapRenderer } from "./render";
import { downloadBlob, exportMapVideo } from "./export-map";
import type { MapData, MapGeoRegion } from "./types";

const MONTH_S = 1.15;

export function MapApp() {
  const [data, setData] = useState<MapData | null>(null);
  const [geo, setGeo] = useState<MapGeoRegion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [scale, setScale] = useState(1);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    Promise.all([
      fetch("/data/map.json").then((r) => {
        if (!r.ok) throw new Error("缺少 /data/map.json，先跑 holdwell map --data <文件>");
        return r.json() as Promise<MapData>;
      }),
      fetch("/data/map-geo.json").then((r) => {
        if (!r.ok) throw new Error("缺少 /data/map-geo.json");
        return r.json() as Promise<MapGeoRegion[]>;
      }),
    ])
      .then(([d, g]) => {
        setData(d);
        setGeo(g);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const renderer = useMemo<MapRenderer | null>(
    () => (data && geo ? createMapRenderer(data, geo) : null),
    [data, geo],
  );

  useEffect(() => {
    const fit = () => {
      const el = wrapRef.current;
      if (!el) return;
      setScale(Math.min((el.clientHeight - 8) / MAP_H, (el.clientWidth - 8) / MAP_W, 1));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // 绘制
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !renderer) return;
    cv.width = MAP_W;
    cv.height = MAP_H;
    const ctx = cv.getContext("2d")!;
    renderer.draw(ctx, f);
  }, [renderer, f]);

  // 播放
  useEffect(() => {
    if (!playing || !renderer) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setF((prev) => {
        const next = prev + dt / MONTH_S;
        if (next >= renderer.frameCount - 1) {
          setPlaying(false);
          return renderer.frameCount - 1;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, renderer]);

  const onExport = useCallback(async () => {
    if (!renderer || busy) return;
    const auto = new URLSearchParams(location.search).has("auto");
    setBusy("准备中");
    setProgress(0);
    try {
      const { blob, ext, seconds, hasAudio } = await exportMapVideo({
        renderer,
        onProgress: (p, label) => {
          setProgress(p);
          if (label) setBusy(label);
        },
      });
      const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
      const name = `holdwell-map-${stamp}.${ext}`;
      if (auto) {
        // 自动化导出：把成品 POST 到本地接收端，避免依赖浏览器下载目录
        await fetch("http://127.0.0.1:8094/save", {
          method: "POST",
          headers: { "content-type": "application/octet-stream", "x-name": name },
          body: blob,
        });
        document.body.dataset.exportDone = name;
      } else {
        downloadBlob(name, blob);
      }
      setBusy(`已导出 ${seconds.toFixed(1)}s${hasAudio ? "（含音效）" : "（无音轨）"}`);
      setTimeout(() => setBusy(null), 4000);
    } catch (e) {
      document.body.dataset.exportError = (e as Error).message;
      setBusy(`导出失败：${(e as Error).message}`);
      setTimeout(() => setBusy(null), 5000);
    }
    setProgress(0);
  }, [renderer, busy]);

  // ?auto=1：加载完成即导出，供命令行/自动化使用
  const autoRef = useRef(false);
  useEffect(() => {
    if (!renderer || autoRef.current) return;
    if (!new URLSearchParams(location.search).has("auto")) return;
    autoRef.current = true;
    const t = setTimeout(() => void onExport(), 400);
    return () => clearTimeout(t);
  }, [renderer, onExport]);


  if (error) {
    return (
      <div className="map-error">
        <div>还没有地图数据</div>
        <pre>{error}</pre>
      </div>
    );
  }
  if (!data || !renderer) return <div className="map-error">加载中…</div>;

  return (
    <div className="map-shell">
      <div className="map-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="map-canvas"
          style={{ width: MAP_W * scale, height: MAP_H * scale }}
        />
      </div>
      <div className="map-toolbar">
        <button className="map-btn" onClick={() => setPlaying((p) => !p)}>
          {playing ? "暂停" : "播放"}
        </button>
        <input
          className="map-range"
          type="range"
          min={0}
          max={renderer.frameCount - 1}
          step={0.01}
          value={f}
          onChange={(e) => setF(parseFloat(e.target.value))}
        />
        <span className="map-month">{data.months[Math.min(data.months.length - 1, Math.round(f))]?.date}</span>
        <button className="map-btn map-btn-primary" onClick={onExport} disabled={!!busy}>
          {busy ?? "导出 3:4 视频"}
        </button>
        {progress > 0 && (
          <div className="map-progress">
            <i style={{ width: `${progress * 100}%` }} />
          </div>
        )}
      </div>
    </div>
  );
}
