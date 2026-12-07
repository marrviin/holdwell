import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import { BOARD_H, BOARD_W, MAP_H, MAP_W, MAP_X, MAP_Y } from "./PulseBoard";
import { buildTreemap, type Rect } from "./treemap";
import type { PulseData, PulseDay, PulseItem } from "./types";

const FPS = 30;
const SR = 48000;
/** 每个交易日推进时长（秒） */
const DAY_S = 0.18;
/** 尾部停留 */
const HOLD_S = 1.3;
/** 块位移动画时长占比（相对一天） */
const MOVE_RATIO = 0.72;

const FLAT = 0.3;

type RGB = [number, number, number];

function heatRgb(chg: number): { top: RGB; bot: RGB; flat: boolean } {
  const a = Math.abs(chg);
  if (a < FLAT) return { top: [35, 39, 48], bot: [18, 20, 26], flat: true };
  const t = Math.min(a / 10, 1);
  if (chg > 0) {
    const r = Math.round(92 + t * 150);
    const g = Math.round(18 + t * 42);
    const b = Math.round(18 + t * 32);
    return {
      top: [r, g, b],
      bot: [Math.round(r * 0.42), Math.round(g * 0.5), Math.round(b * 0.55)],
      flat: false,
    };
  }
  const r = Math.round(9 + t * 14);
  const g = Math.round(86 + t * 95);
  const b = Math.round(66 + t * 65);
  return {
    top: [r, g, b],
    bot: [Math.round(r * 0.5), Math.round(g * 0.45), Math.round(b * 0.45)],
    flat: false,
  };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

function mix(c1: RGB, c2: RGB, t: number): RGB {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}
const rgba = (c: RGB, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

function fmtPct(v: number): string {
  const a = Math.abs(v).toFixed(2);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${a}`;
}

/** 迷你走势（与 PulseBoard 保持一致的确定性算法） */
function sparkPath(seed: string, chg: number, w: number, h: number): { d: string; pts: [number, number][] } {
  let s = 0;
  for (const ch of seed) s = (s * 31 + ch.charCodeAt(0)) % 2147483648;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const n = 30;
  const vals: number[] = [];
  let v = 0;
  for (let i = 0; i < n; i++) {
    v += (rnd() - 0.47) * 0.3 + (chg / 100) * (i / n) * 0.6;
    vals.push(v);
  }
  const mn = Math.min(...vals);
  const mx = Math.max(...vals);
  const rg = mx - mn || 1;
  const pts: [number, number][] = vals.map((p, i) => [
    (i / (n - 1)) * w,
    h - ((p - mn) / rg) * h * 0.7 - h * 0.15,
  ]);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  return { d, pts };
}

interface DayGeom {
  rects: Map<string, Rect>;
  total: number;
}

function geomOf(day: PulseDay): DayGeom {
  return {
    rects: buildTreemap(
      day.items.map((i) => ({ key: i.code, amount: i.amount })),
      MAP_W,
      MAP_H,
    ),
    total: day.items.reduce((s, i) => s + i.amount, 0),
  };
}

/** 音效合成：不依赖外部音频文件，OfflineAudioContext 离线渲染 */
async function buildSoundtrack(
  days: PulseDay[],
  seconds: number,
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * SR), SR);

  const tone = (
    at: number,
    freq: number,
    dur: number,
    gain: number,
    type: OscillatorType = "sine",
    sweepTo?: number,
  ) => {
    const t0 = Math.max(0, at);
    if (t0 >= seconds) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (sweepTo) osc.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.012, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  };

  // 开场：一次上扬的合成音
  tone(0.02, 180, 0.5, 0.22, "sine", 420);
  tone(0.06, 520, 0.35, 0.1, "triangle", 900);

  // 逐日：极轻的滴答（音量很低，避免糊）
  const daySeconds = Math.max(0.08, (seconds - HOLD_S) / Math.max(1, days.length));
  for (let i = 0; i < days.length; i++) {
    const at = i * daySeconds;
    if (i % 3 === 0) tone(at, 1400, 0.03, 0.022, "square");
  }

  // 通过数变化时给一个明确的 pop / 下滑音
  let prevPassed = -1;
  for (let i = 0; i < days.length; i++) {
    const d = days[i]!;
    const at = i * daySeconds + daySeconds * 0.5;
    if (prevPassed >= 0 && d.passed !== prevPassed) {
      if (d.passed > prevPassed) {
        tone(at, 660, 0.16, 0.13, "triangle", 990);
      } else {
        tone(at, 420, 0.16, 0.1, "triangle", 260);
      }
    }
    prevPassed = d.passed;
  }

  // 收尾：一记确定的和弦
  const endAt = seconds - Math.min(HOLD_S, 1.0);
  tone(endAt, 523, 0.65, 0.16, "sine");
  tone(endAt + 0.04, 659, 0.6, 0.11, "sine");
  tone(endAt + 0.08, 784, 0.55, 0.08, "triangle");

  return ctx.startRendering();
}

async function encodeAudioTrack(
  muxer: InstanceType<typeof Muxer>,
  buffer: AudioBuffer,
): Promise<boolean> {
  const AE: any = (globalThis as any).AudioEncoder;
  const AD: any = (globalThis as any).AudioData;
  if (!AE || !AD) return false;
  try {
    const support = await AE.isConfigSupported({
      codec: "mp4a.40.2",
      sampleRate: SR,
      numberOfChannels: 2,
      bitrate: 128_000,
    });
    if (!support?.supported) return false;
  } catch {
    return false;
  }
  // 部分实现在 flush 后会把 chunk 乱序吐出，mp4-muxer 要求 DTS 严格递增，
  // 这里兜一层：时间戳回退的 chunk 直接丢弃（最多丢几毫秒音频，不会让导出失败）
  let lastTs = -1;
  const encoder = new AE({
    output: (chunk: any, meta: any) => {
      if (chunk.timestamp <= lastTs) return;
      lastTs = chunk.timestamp;
      muxer.addAudioChunk(chunk, meta);
    },
    error: (e: unknown) => console.error("audio encoder", e),
  });
  encoder.configure({ codec: "mp4a.40.2", sampleRate: SR, numberOfChannels: 2, bitrate: 128_000 });
  const total = buffer.length;
  const chunk = 1024;
  const l = buffer.getChannelData(0);
  const r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l;
  for (let i = 0; i < total; i += chunk) {
    const n = Math.min(chunk, total - i);
    const planar = new Float32Array(n * 2);
    planar.set(l.subarray(i, i + n), 0);
    planar.set(r.subarray(i, i + n), n);
    const ad = new AD({
      format: "f32-planar",
      sampleRate: SR,
      numberOfFrames: n,
      numberOfChannels: 2,
      timestamp: Math.round((i / SR) * 1e6),
      data: planar,
    });
    encoder.encode(ad);
    ad.close();
    while (encoder.encodeQueueSize > 20) await yieldTask();
  }
  await encoder.flush();
  return true;
}

export interface PulseExportOptions {
  data: PulseData;
  onProgress?: (p: number, label?: string) => void;
}

export interface PulseExportResult {
  blob: Blob;
  ext: "mp4" | "webm";
  seconds: number;
  hasAudio: boolean;
}

/** 3:4 (1080×1440) 盘面回放视频 */
export async function exportPulseVideo(o: PulseExportOptions): Promise<PulseExportResult> {
  const { data } = o;
  const days = data.days;
  if (!days.length) throw new Error("没有可回放的交易日");

  await document.fonts?.ready?.catch?.(() => {});

  const geoms = days.map(geomOf);
  const seconds = days.length * DAY_S + HOLD_S;
  const totalFrames = Math.ceil(seconds * FPS);

  const canvas = document.createElement("canvas");
  canvas.width = BOARD_W;
  canvas.height = BOARD_H;
  const ctx = canvas.getContext("2d")!;

  o.onProgress?.(0.02, "渲染网格");

  // 背景（底色 + 三团光晕 + 网格）每帧都一样，预渲染一次，后面只 drawImage
  const bg = document.createElement("canvas");
  bg.width = BOARD_W;
  bg.height = BOARD_H;
  drawBackground(bg.getContext("2d")!);

  // 扫描线纹理：每 3px 一条 1px 亮线，用 pattern 一次填满，别再逐条 fillRect
  const scanTile = document.createElement("canvas");
  scanTile.width = 1;
  scanTile.height = 3;
  const scanCtx = scanTile.getContext("2d")!;
  scanCtx.fillStyle = "rgba(255,255,255,0.028)";
  scanCtx.fillRect(0, 0, 1, 1);
  const scanPattern = ctx.createPattern(scanTile, "repeat")!;

  // 光晕用 256² 的径向渐变贴图缩放着画：每帧每块现算 createRadialGradient 是导出慢的主因
  const makeGlow = (color: string) => {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const g = c.getContext("2d")!;
    const rg = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    rg.addColorStop(0, color);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = rg;
    g.fillRect(0, 0, 256, 256);
    return c;
  };
  const glows = {
    up: makeGlow("rgba(235,70,60,0.26)"),
    down: makeGlow("rgba(16,160,120,0.26)"),
    flat: makeGlow("rgba(70,80,95,0.26)"),
  };

  // 全屏呼吸光也预渲染
  const breathCanvas = document.createElement("canvas");
  breathCanvas.width = BOARD_W;
  breathCanvas.height = BOARD_H;
  {
    const g = breathCanvas.getContext("2d")!;
    const rg = g.createRadialGradient(BOARD_W / 2, BOARD_H * 0.42, 60, BOARD_W / 2, BOARD_H * 0.42, 860);
    rg.addColorStop(0, "rgba(255,255,255,0.2)");
    rg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = rg;
    g.fillRect(0, 0, BOARD_W, BOARD_H);
  }

  const drawFrame = (t: number) => {
    const clamped = Math.min(seconds - 1e-4, t);
    const rawIdx = clamped / DAY_S;
    const dayIdx = Math.min(days.length - 1, Math.floor(rawIdx));
    const localT = dayIdx >= days.length - 1 ? 1 : clamp01(rawIdx - dayIdx);
    const moveT = easeOut(clamp01(localT / MOVE_RATIO));

    const day = days[dayIdx]!;
    const prev = days[Math.max(0, dayIdx - 1)]!;
    const g = geoms[dayIdx]!;
    const pg = geoms[Math.max(0, dayIdx - 1)]!;

    ctx.drawImage(bg, 0, 0);
    drawHud(ctx, data, day, dayIdx, days.length);
    drawMap(ctx, day, prev, g, pg, moveT, scanPattern, glows);
    drawFooter(ctx, data, day);
    // 中段极轻的呼吸光（让静态日子也不死）
    const breath = 0.2 + 0.15 * Math.sin(t * 1.4);
    ctx.save();
    ctx.globalAlpha = breath;
    ctx.drawImage(breathCanvas, 0, 0);
    ctx.restore();

    // 收尾淡出
    if (t > seconds - 0.55) {
      const a = clamp01((t - (seconds - 0.55)) / 0.5) * 0.9;
      ctx.fillStyle = `rgba(0,0,0,${a})`;
      ctx.fillRect(0, 0, BOARD_W, BOARD_H);
    }
  };

  const VE: any = (globalThis as any).VideoEncoder;
  const VF: any = (globalThis as any).VideoFrame;
  const canWebCodecs = VE && VF && (globalThis as any).AudioData !== undefined;

  if (canWebCodecs) {
    const codecCandidates = ["avc1.640033", "avc1.64002a", "avc1.640028", "avc1.42e03c"];
    let codec: string | null = null;
    for (const c of codecCandidates) {
      try {
        const s = await VE.isConfigSupported({ codec: c, width: BOARD_W, height: BOARD_H, bitrate: 14_000_000, framerate: FPS });
        if (s.supported) {
          codec = c;
          break;
        }
      } catch {
        /* next */
      }
    }
    if (codec) {
      o.onProgress?.(0.05, "合成音轨");
      let soundtrack: AudioBuffer | null = null;
      try {
        soundtrack = await buildSoundtrack(days, seconds);
      } catch (e) {
        console.warn("soundtrack failed", e);
      }
      const muxer = new Muxer({
        target: new ArrayBufferTarget(),
        video: { codec: "avc", width: BOARD_W, height: BOARD_H, frameRate: FPS },
        audio: soundtrack ? { codec: "aac", sampleRate: SR, numberOfChannels: 2 } : undefined,
        fastStart: "in-memory",
      });
      let encErr: Error | null = null;
      const hasAudio = soundtrack ? await encodeAudioTrack(muxer, soundtrack) : false;
      let lastVideoTs = -1;
      const encoder = new VE({
        output: (chunk: any, meta: any) => {
          if (chunk.timestamp <= lastVideoTs) return;
          lastVideoTs = chunk.timestamp;
          muxer.addVideoChunk(chunk, meta);
        },
        error: (e: unknown) => (encErr = e instanceof Error ? e : new Error(String(e))),
      });
      encoder.configure({ codec, width: BOARD_W, height: BOARD_H, bitrate: 14_000_000, framerate: FPS });

      for (let i = 0; i < totalFrames; i++) {
        if (encErr) throw encErr;
        drawFrame(Math.min(seconds - 1e-3, i / FPS));
        const frame = new VF(canvas, {
          timestamp: Math.round((i * 1e6) / FPS),
          duration: Math.round(1e6 / FPS),
        });
        encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
        frame.close();
        if (i % 15 === 0) o.onProgress?.(0.05 + (i / totalFrames) * 0.93, `编码 ${i}/${totalFrames}`);
        while (encoder.encodeQueueSize > 16) await yieldTask();
      }
      await encoder.flush();
      muxer.finalize();
      const { buffer } = muxer.target as ArrayBufferTarget;
      o.onProgress?.(1, "完成");
      return { blob: new Blob([buffer], { type: "video/mp4" }), ext: "mp4", seconds, hasAudio };
    }
  }

  // 回退：MediaRecorder 实时录制（无音轨）
  const stream = (canvas as HTMLCanvasElement).captureStream(FPS);
  const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9") ? "video/webm;codecs=vp9" : "video/webm";
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<void>((res) => (rec.onstop = () => res()));
  rec.start();
  const start = performance.now();
  for (let i = 0; i < totalFrames; i++) {
    drawFrame(Math.min(seconds - 1e-3, i / FPS));
    o.onProgress?.(i / totalFrames, `录制 ${i}/${totalFrames}`);
    const target = start + ((i + 1) * 1000) / FPS;
    const wait = target - performance.now();
    if (wait > 0) await new Promise<void>((r) => setTimeout(r, wait));
  }
  rec.stop();
  await done;
  o.onProgress?.(1, "完成");
  return { blob: new Blob(chunks, { type: mime }), ext: "webm", seconds, hasAudio: false };
}

/* ---------------------------------------------------------------- 绘制 */

function drawBackground(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = "#030407";
  ctx.fillRect(0, 0, BOARD_W, BOARD_H);

  const glow = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, BOARD_W, BOARD_H);
  };
  glow(60, 0, 780, "rgba(230,60,55,0.15)");
  glow(BOARD_W + 20, BOARD_H, 760, "rgba(20,180,130,0.13)");
  glow(BOARD_W - 120, 0, 520, "rgba(240,180,70,0.07)");

  // 网格 + 径向遮罩
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.026)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= BOARD_W; x += 54) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, BOARD_H);
    ctx.stroke();
  }
  for (let y = 0; y <= BOARD_H; y += 54) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(BOARD_W, y + 0.5);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  data: PulseData,
  day: PulseDay,
  dayIdx: number,
  len: number,
) {
  const X = 40;

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#eef1f6";
  ctx.font = '600 26px "PingFang SC","Geist Variable",sans-serif';
  ctx.fillText("选股盘面", X, 60);
  const w = ctx.measureText("选股盘面").width;
  ctx.fillStyle = "#4b525d";
  ctx.font = '600 8px "Geist Variable",sans-serif';
  ctx.fillText("PULSE / BOARD", X + w + 14, 58);

  // 右：比例在最右，日期与 universe 在它左侧（顺序反了会和大数字叠在一起）
  const ratio = `${day.passed}`;
  ctx.font = '600 46px "Geist Variable",sans-serif';
  const ratioW = ctx.measureText(ratio).width;
  ctx.font = '500 18px "Geist Variable",sans-serif';
  const ofW = ctx.measureText(`/${day.total}`).width;
  const groupRight = BOARD_W - X;
  const ratioX = groupRight - ofW - 4 - ratioW;

  ctx.textAlign = "left";
  ctx.fillStyle = "#eab449";
  ctx.font = '600 46px "Geist Variable",sans-serif';
  ctx.fillText(ratio, ratioX, 66);
  ctx.fillStyle = "#3d434d";
  ctx.font = '500 18px "Geist Variable",sans-serif';
  ctx.fillText(`/${day.total}`, groupRight - ofW, 66);

  ctx.textAlign = "right";
  const dateRight = ratioX - 22;
  ctx.fillStyle = "#aeb6c2";
  ctx.font = '500 12.5px "Geist Variable",monospace';
  ctx.fillText(`${day.date} 收盘`, dateRight, 46);
  ctx.fillStyle = "#464c56";
  ctx.font = '600 8px "Geist Variable",monospace';
  ctx.fillText(`UNIVERSE · ${data.screen.name.toUpperCase()}`, dateRight, 64);
  ctx.textAlign = "left";

  // 刻度尺 + 进度线
  const rx = 40;
  const rw = BOARD_W - 80;
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rx, 100.5);
  ctx.lineTo(rx + rw, 100.5);
  ctx.stroke();
  for (let i = 0; i <= 40; i++) {
    const x = rx + (i / 40) * rw;
    ctx.strokeStyle = i % 5 === 0 ? "rgba(255,255,255,0.26)" : "rgba(255,255,255,0.13)";
    ctx.beginPath();
    ctx.moveTo(x, 100);
    ctx.lineTo(x, i % 5 === 0 ? 107 : 104);
    ctx.stroke();
  }
  // 播放进度
  const prog = (dayIdx + 0.5) / len;
  ctx.fillStyle = "rgba(234,180,73,0.55)";
  ctx.fillRect(rx, 99, rw * prog, 1.4);

  // 涨跌分布条
  const ups = day.items.filter((i) => i.chg >= FLAT).length;
  const downs = day.items.filter((i) => i.chg <= -FLAT).length;
  const flats = day.items.length - ups - downs;
  const n = day.items.length || 1;
  let cx = rx;
  const bar = (frac: number, c: CanvasGradient | string) => {
    const w = (rw - 4) * frac;
    if (w <= 0) return;
    ctx.fillStyle = c as any;
    ctx.fillRect(cx, 118, w, 4);
    cx += w + 2;
  };
  const gUp = ctx.createLinearGradient(rx, 0, rx + rw, 0);
  gUp.addColorStop(0, "#7a1a1a");
  gUp.addColorStop(1, "#e33b31");
  const gDn = ctx.createLinearGradient(rx, 0, rx + rw, 0);
  gDn.addColorStop(0, "#0a5743");
  gDn.addColorStop(1, "#16ad81");
  bar(ups / n, gUp);
  bar(flats / n, "#2a2f38");
  bar(downs / n, gDn);
}

function drawMap(
  ctx: CanvasRenderingContext2D,
  day: PulseDay,
  prev: PulseDay,
  g: DayGeom,
  pg: DayGeom,
  e: number,
  scanPattern: CanvasPattern,
  glows: { up: HTMLCanvasElement; down: HTMLCanvasElement; flat: HTMLCanvasElement },
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(MAP_X - 4, MAP_Y - 4, MAP_W + 8, MAP_H + 8);
  ctx.clip();
  ctx.translate(MAP_X, MAP_Y);

  for (const item of day.items) {
    const r = g.rects.get(item.code);
    if (!r) continue;
    const pr = pg.rects.get(item.code) ?? r;
    const prevItem = prev.items.find((i) => i.code === item.code) ?? item;
    drawTile(ctx, item, prevItem, r, pr, g.total, e, scanPattern, glows);
  }
  ctx.restore();
}

function drawTile(
  ctx: CanvasRenderingContext2D,
  item: PulseItem,
  prevItem: PulseItem,
  r: Rect,
  pr: Rect,
  total: number,
  e: number,
  scanPattern: CanvasPattern,
  glows: { up: HTMLCanvasElement; down: HTMLCanvasElement; flat: HTMLCanvasElement },
) {
  const pad = 2;
  const x = lerp(pr.x, r.x, e) + pad;
  const y = lerp(pr.y, r.y, e) + pad;
  const w = Math.max(2, lerp(pr.w, r.w, e) - pad * 2);
  const h = Math.max(2, lerp(pr.h, r.h, e) - pad * 2);

  const scale = Math.sqrt(w * h);
  const big = scale > 470;
  const mid = scale > 330;
  const tiny = scale <= 230;

  const cur = heatRgb(item.chg);
  const old = heatRgb(prevItem.chg);
  const top = mix(old.top, cur.top, e);
  const bot = mix(old.bot, cur.bot, e);

  // 外发光（贴图缩放，不再每帧每块算渐变）
  const glow = Math.abs(item.chg) < FLAT ? glows.flat : item.chg > 0 ? glows.up : glows.down;
  ctx.drawImage(glow, x - w * 0.3, y - h * 0.3, w * 1.6, h * 1.6);

  // 底色
  const grd = ctx.createLinearGradient(x, y, x + w * 0.4, y + h);
  grd.addColorStop(0, rgba(top));
  grd.addColorStop(1, rgba(bot));
  roundRect(ctx, x, y, w, h, 4);
  ctx.fillStyle = grd;
  ctx.fill();

  ctx.save();
  roundRect(ctx, x, y, w, h, 4);
  ctx.clip();

  // 迷你走势（仅通过块）
  if (item.passed || prevItem.passed) {
    // 通过的块始终满透明度：首帧 e=0 时也要有线，别让开场是空的
    const alpha = item.passed ? 1 : 1 - e;
    if (alpha > 0.01) {
      // 走势线只占块的下半部分，并且向上淡出，避免穿过中间的大数字
      const sh = Math.min(h * 0.32, 240);
      const baseY = y + h - 26;
      const topY = baseY - sh;
      const { pts } = sparkPath(item.code, item.chg, w, sh);
      const up = item.chg >= 0;
      const grad = ctx.createLinearGradient(0, topY, 0, baseY);
      grad.addColorStop(0, up ? "rgba(255,180,170,0)" : "rgba(150,245,210,0)");
      grad.addColorStop(1, up ? `rgba(255,190,180,${0.85 * alpha})` : `rgba(155,245,210,${0.85 * alpha})`);

      ctx.beginPath();
      ctx.moveTo(x, baseY);
      for (const [px, py] of pts) ctx.lineTo(x + px, topY + py);
      ctx.lineTo(x + w, baseY);
      ctx.closePath();
      const fillGrad = ctx.createLinearGradient(0, topY, 0, baseY);
      fillGrad.addColorStop(0, up ? "rgba(255,110,100,0)" : "rgba(60,200,155,0)");
      fillGrad.addColorStop(1, up ? `rgba(255,110,100,${0.16 * alpha})` : `rgba(60,200,155,${0.16 * alpha})`);
      ctx.fillStyle = fillGrad;
      ctx.fill();

      ctx.beginPath();
      pts.forEach(([px, py], i) => {
        const X = x + px;
        const Y = topY + py;
        if (i === 0) ctx.moveTo(X, Y);
        else ctx.lineTo(X, Y);
      });
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }

  // 淘汰：点阵 + 压暗
  if (!item.passed) {
    ctx.fillStyle = "rgba(6,8,12,0.14)";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "rgba(255,255,255,0.09)";
    for (let dy = y; dy < y + h; dy += 7) {
      for (let dx = x; dx < x + w; dx += 7) {
        ctx.fillRect(dx, dy, 1.2, 1.2);
      }
    }
  }

  // 扫描线（pattern 一次填满）
  ctx.fillStyle = scanPattern;
  ctx.fillRect(x, y, w, h);

  // 顶部高光
  const hl = ctx.createLinearGradient(x, 0, x + w, 0);
  hl.addColorStop(0, "rgba(255,255,255,0)");
  hl.addColorStop(0.5, "rgba(255,255,255,0.45)");
  hl.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = hl;
  ctx.fillRect(x, y, w, 1);
  ctx.restore();

  // 金色描边（呼吸）
  if (item.passed) {
    const pulse = 0.72 + 0.22 * Math.sin(performance.now() / 620 + r.x);
    // shadowBlur 每帧每块太贵，用三层递减描边模拟外发光
    roundRect(ctx, x - 3.5, y - 3.5, w + 7, h + 7, 7);
    ctx.strokeStyle = `rgba(240,190,80,${0.07 * pulse})`;
    ctx.lineWidth = 6;
    ctx.stroke();
    roundRect(ctx, x - 1, y - 1, w + 2, h + 2, 5);
    ctx.strokeStyle = `rgba(240,190,80,${0.3 * pulse})`;
    ctx.lineWidth = 2.6;
    ctx.stroke();
    roundRect(ctx, x + 0.6, y + 0.6, w - 1.2, h - 1.2, 4);
    ctx.strokeStyle = `rgba(245,200,95,${0.95 * pulse})`;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  } else {
    roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 4);
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // ---- 文字 ----
  const inner = tiny ? 10 : 16;
  const tx = x + inner;
  let ty = y + inner;

  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  // 名称
  const nameFs = tiny ? 10.5 : big ? 24 : mid ? 17 : 14;
  ctx.fillStyle = "rgba(255,255,255,0.97)";
  ctx.font = `560 ${nameFs}px "PingFang SC","Geist Variable",sans-serif`;
  ctx.fillText(item.name, tx, ty);

  const nameW = ctx.measureText(item.name).width;
  if (w > 160) {
    ctx.fillStyle = "rgba(255,255,255,0.3)";
    ctx.font = '500 8.5px "Geist Variable",monospace';
    ctx.fillText(item.code, tx + nameW + 9, ty + nameFs * 0.42);
  }
  if (big && total > 0) {
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(255,255,255,0.34)";
    ctx.font = '500 9px "Geist Variable",monospace';
    ctx.fillText(`权重 ${((item.amount / total) * 100).toFixed(1)}%`, x + w - 46, ty + 5);
    ctx.textAlign = "left";
  }

  // 右上角排名 / OUT
  if (item.passed) {
    ctx.textAlign = "right";
    ctx.fillStyle = "#f0c25c";
    ctx.font = '600 8px "Geist Variable",monospace';
    ctx.fillText(String(item.rank ?? 0).padStart(2, "0"), x + w - 12, ty + 4);
    ctx.beginPath();
    ctx.arc(x + w - 20, ty + 8, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(240,194,92,${0.65 + 0.35 * Math.sin(performance.now() / 420)})`;
    ctx.fill();
    ctx.textAlign = "left";
  } else {
    ctx.textAlign = "right";
    ctx.fillStyle = "#7b828d";
    ctx.font = '600 9px "Geist Variable",monospace';
    ctx.fillText("OUT", x + w - 12, ty + 4);
    ctx.textAlign = "left";
  }

  // 大数字
  const val = lerp(prevItem.chg, item.chg, e);
  const txt = fmtPct(val);
  const len = txt.length + 0.4;
  const byW = (w - 52) / (len * 0.8);
  const byH = h * 0.46;
  const fs = Math.max(15, Math.min(big ? 180 : mid ? 112 : 72, byW, byH));

  ctx.textBaseline = "alphabetic";
  const bodyTop = big ? y + h * 0.26 : y + h * 0.42;
  const baseY = big ? y + h * 0.26 + fs * 0.78 : y + h / 2 + fs * 0.34;

  ctx.save();
  ctx.fillStyle = "#fff";
  ctx.font = `600 ${fs}px "Geist Variable",sans-serif`;
  ctx.fillText(txt, tx, baseY);
  if (w > 150) {
    const vw = ctx.measureText(txt).width;
    ctx.font = `500 ${fs * 0.3}px "Geist Variable",sans-serif`;
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.fillText("%", tx + vw + 1, baseY - fs * 0.42);
  }
  ctx.restore();

  // 副行
  if (h > 210 && w > 150) {
    const dist = item.distMA20 === null ? "—" : `${item.distMA20 > 0 ? "+" : ""}${item.distMA20.toFixed(1)}%`;
    const mom = item.mom20 === null ? "—" : `${item.mom20 > 0 ? "+" : ""}${item.mom20.toFixed(1)}%`;
    ctx.fillStyle = "rgba(255,255,255,0.42)";
    ctx.font = '500 9.5px "Geist Variable",monospace';
    ctx.fillText(`距MA20 ${dist} · 动量 ${mom}`, tx, bodyTop + fs + 26);
  }

  // 底部
  if (h > 150 && w > 130) {
    ctx.fillStyle = "rgba(255,255,255,0.32)";
    ctx.font = '500 9px "Geist Variable",monospace';
    const foot = item.passed
      ? item.amount
        ? `成交 ${(item.amount / 1e8).toFixed(1)}亿`
        : "成交 —"
      : `✕ ${item.reason ?? "未通过"}`;
    ctx.fillText(foot, tx, y + h - inner - 9);
    if (item.passed && item.vol20 !== null) {
      ctx.textAlign = "right";
      ctx.fillText(`波动 ${item.vol20.toFixed(0)}%`, x + w - inner, y + h - inner - 9);
      ctx.textAlign = "left";
    }
  }
}

function drawFooter(ctx: CanvasRenderingContext2D, data: PulseData, day: PulseDay) {
  const X = 40;
  const y = BOARD_H - 34;

  const rules: [string, string][] = [
    ["R1", "块面积 ∝ 20日均成交额"],
    ["R2", "色 = 当日涨跌，±0.3% 为平"],
    ["R3", "金边 + 排名 = 通过筛选"],
    ["R4", "点阵 = 被淘汰"],
  ];
  let cx = X;
  ctx.textBaseline = "alphabetic";
  for (const [tag, text] of rules) {
    if (cx > X) {
      ctx.strokeStyle = "rgba(255,255,255,0.09)";
      ctx.beginPath();
      ctx.moveTo(cx, y - 10);
      ctx.lineTo(cx, y + 1);
      ctx.stroke();
      cx += 15;
    }
    ctx.fillStyle = "#3f454f";
    ctx.font = '600 8px "Geist Variable",monospace';
    ctx.fillText(tag, cx, y);
    const tw = ctx.measureText(tag).width;
    ctx.fillStyle = "#666d78";
    ctx.font = '500 9px "PingFang SC","Geist Variable",sans-serif';
    ctx.fillText(text, cx + tw + 8, y);
    cx += tw + 8 + ctx.measureText(text).width + 15;
  }

  // 底行
  const by = BOARD_H - 12;
  const legend: [string, string][] = [
    ["linear-gradient(90deg,#5c1414,#e33b31)", "涨"],
    ["#1d2027", "平 ±0.3%"],
    ["linear-gradient(90deg,#0a5743,#16ad81)", "跌"],
  ];
  let lx = X;
  for (const [bg, label] of legend) {
    if (bg.startsWith("linear")) {
      const m = bg.match(/#[0-9a-f]{6}/gi) ?? [];
      const lg = ctx.createLinearGradient(lx, 0, lx + 14, 0);
      lg.addColorStop(0, m[0] ?? "#333");
      lg.addColorStop(1, m[1] ?? "#666");
      ctx.fillStyle = lg;
    } else {
      ctx.fillStyle = bg;
    }
    ctx.fillRect(lx, by - 5, 14, 5);
    ctx.fillStyle = "#454b55";
    ctx.font = '500 8px "PingFang SC",sans-serif';
    ctx.fillText(label, lx + 19, by);
    lx += 19 + ctx.measureText(label).width + 12;
  }
  ctx.fillStyle = "#eab449";
  ctx.font = '500 8px "PingFang SC",sans-serif';
  ctx.fillText("◈ 金边 = 通过筛选", lx, by);

  ctx.textAlign = "right";
  ctx.fillStyle = "#454b55";
  ctx.font = '500 8px "Geist Variable",monospace';
  ctx.fillText(`${data.screen.name} · ${day.passed}/${day.total} 通过`, BOARD_W - X, by);
  ctx.textAlign = "left";
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/**
 * MessageChannel 让出主线程：后台标签下 setTimeout 会被节流到 1s/次，
 * 用它做背压会把整段导出拖成十几分钟；MessageChannel 不被节流，同时让渲染有机会刷新进度。
 */
function yieldTask(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(0);
  });
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
