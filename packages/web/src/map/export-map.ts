import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import { MAP_H, MAP_W, type MapRenderer } from "./render";

const FPS = 30;
const SR = 48000;
/** 每推进一个月所需时长（秒） */
const MONTH_S = 1.15;
/** 结尾停留 */
const HOLD_S = 1.5;

async function buildSoundtrack(seconds: number, monthCount: number, shocks: Set<number>): Promise<AudioBuffer> {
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
    g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.014, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  };

  // 低频底噪：给整段一个“机器运转”的存在感
  tone(0, 55, seconds, 0.03, "sine", 48);

  // 开场：三音上扬
  tone(0.02, 160, 0.55, 0.2, "sine", 380);
  tone(0.1, 480, 0.4, 0.09, "triangle", 760);
  tone(0.18, 640, 0.3, 0.06, "triangle", 980);

  for (let m = 0; m < monthCount; m++) {
    const at = m * MONTH_S;
    // 月份切片的“咔”
    tone(at, 1350, 0.035, 0.03, "square");
    tone(at + 0.012, 900, 0.04, 0.018, "square");
    if (shocks.has(m)) {
      // 冲击：一声上扬，配扩散环
      tone(at + 0.05, 320, 0.65, 0.16, "sine", 1150);
      tone(at + 0.08, 760, 0.5, 0.07, "triangle", 1600);
    }
  }

  // 收尾和弦
  const endAt = seconds - Math.min(HOLD_S, 1.1);
  tone(endAt, 523, 0.7, 0.16, "sine");
  tone(endAt + 0.05, 659, 0.65, 0.11, "sine");
  tone(endAt + 0.1, 784, 0.6, 0.08, "triangle");

  return ctx.startRendering();
}

async function encodeAudioTrack(muxer: InstanceType<typeof Muxer>, buffer: AudioBuffer): Promise<boolean> {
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
  const chunk = 1024;
  const l = buffer.getChannelData(0);
  const r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l;
  for (let i = 0; i < buffer.length; i += chunk) {
    const n = Math.min(chunk, buffer.length - i);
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

export interface MapExportOptions {
  renderer: MapRenderer;
  onProgress?: (p: number, label?: string) => void;
}

export interface MapExportResult {
  blob: Blob;
  ext: "mp4" | "webm";
  seconds: number;
  hasAudio: boolean;
}

/** 长三角市值迁徙 · 3:4 (1080×1440) 成片 */
export async function exportMapVideo(o: MapExportOptions): Promise<MapExportResult> {
  const { renderer } = o;
  const fCount = renderer.frameCount;
  await document.fonts?.ready?.catch?.(() => {});

  const seconds = (fCount - 1) * MONTH_S + HOLD_S;
  const totalFrames = Math.ceil(seconds * FPS);

  const canvas = document.createElement("canvas");
  canvas.width = MAP_W;
  canvas.height = MAP_H;
  const ctx = canvas.getContext("2d")!;

  // 冲击帧集合（用于音效）
  const shocks = new Set<number>();
  for (let m = 0; m < fCount; m++) {
    const ev = renderer.events(m);
    if (ev.shocks.length) shocks.add(ev.monthIndex);
  }

  const frameAt = (t: number) => Math.min(fCount - 1, t / MONTH_S);

  const VE: any = (globalThis as any).VideoEncoder;
  const VF: any = (globalThis as any).VideoFrame;
  const canWebCodecs = VE && VF && (globalThis as any).AudioData !== undefined;

  if (canWebCodecs) {
    const codecCandidates = ["avc1.640033", "avc1.64002a", "avc1.640028", "avc1.42e03c"];
    let codec: string | null = null;
    for (const c of codecCandidates) {
      try {
        const st = await VE.isConfigSupported({ codec: c, width: MAP_W, height: MAP_H, bitrate: 16_000_000, framerate: FPS });
        if (st.supported) {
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
        soundtrack = await buildSoundtrack(seconds, fCount, shocks);
      } catch (err) {
        console.warn("soundtrack failed", err);
      }
      const muxer = new Muxer({
        target: new ArrayBufferTarget(),
        video: { codec: "avc", width: MAP_W, height: MAP_H, frameRate: FPS },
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
      encoder.configure({ codec, width: MAP_W, height: MAP_H, bitrate: 16_000_000, framerate: FPS });

      for (let i = 0; i < totalFrames; i++) {
        if (encErr) throw encErr;
        renderer.draw(ctx, frameAt(Math.min(seconds - 1e-3, i / FPS)));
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

  // 回退：MediaRecorder
  const stream = canvas.captureStream(FPS);
  const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9") ? "video/webm;codecs=vp9" : "video/webm";
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 14_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<void>((res) => (rec.onstop = () => res()));
  rec.start();
  const start = performance.now();
  for (let i = 0; i < totalFrames; i++) {
    renderer.draw(ctx, frameAt(Math.min(seconds - 1e-3, i / FPS)));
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
