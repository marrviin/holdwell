// 音效：本地 mp3 素材经 Web Audio API 播放。
// 不用 HTMLAudioElement——内嵌受限上下文中媒体栈会发起存储访问并抛出
// 无法拦截的 "Access to storage is not allowed" rejection；Web Audio 走
// fetch + decodeAudioData，绕开媒体元素，浏览器自动播放策略则由
// AudioContext resume 处理（首次用户交互后出声）。

let muted = false;
let sfxDisabled = false;
let ctx: AudioContext | null = null;
const buffers = new Map<string, AudioBuffer | null>();

/**
 * AudioContext 还没被用户手势激活时，先把这段时间的音效攒起来，
 * resume 成功后一次性补播——否则开场那几秒的流光 pop / 榜首提示音会被直接丢掉。
 */
let pending: { src: string; volume: number; delayMs: number }[] = [];
const PENDING_MAX = 6;

function ensureCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  return ctx;
}

/** 给 UI 用：当前音效是否已经能出声 */
export function sfxAudioState(): "running" | "suspended" | "unavailable" {
  if (sfxDisabled) return "unavailable";
  const c = ensureCtx();
  if (!c) return "unavailable";
  return c.state === "running" ? "running" : "suspended";
}

function flushPending() {
  if (!pending.length) return;
  // 只补最后几声，避免解锁瞬间一次性炸出一串音效
  const queue = pending.slice(-2);
  pending = [];
  for (const p of queue) playSrc(p.src, p.volume, 0);
}

/** 在任意用户手势里调用：把挂起的 AudioContext 拉起来，然后补播攒下的音效 */
export function primeSfx() {
  const c = ensureCtx();
  if (!c) return;
  if (c.state === "running") {
    flushPending();
    return;
  }
  void c
    .resume()
    .then(() => {
      if (c.state === "running") flushPending();
    })
    .catch(() => {
      /* 被策略拦截时保持挂起，下次手势再试 */
    });
}

export function setSfxMuted(m: boolean) {
  muted = m;
  if (!m) primeSfx();
}

// 受限上下文探测与兜底：连 storage 都拿不到说明是受限 iframe，直接关掉音效
try {
  window.localStorage.getItem("__sfx_probe__");
} catch {
  sfxDisabled = true;
}

async function loadBuffer(src: string): Promise<AudioBuffer | null> {
  const cached = buffers.get(src);
  if (cached !== undefined) return cached;
  const c = ensureCtx();
  if (!c) return null;
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(String(res.status));
    const buf = await c.decodeAudioData(await res.arrayBuffer());
    buffers.set(src, buf);
    return buf;
  } catch {
    // 单个素材解码失败只标记这一条，不再整页静音（否则一次偶发失败会让音效永久消失）
    buffers.set(src, null);
    return null;
  }
}

function playSrc(src: string, volume: number, delayMs = 0) {
  if (muted || sfxDisabled) return;
  const c = ensureCtx();
  if (!c) return;
  // 自动播放策略：未激活前先攒着，resume 成功后补播
  if (c.state !== "running") {
    if (pending.length < PENDING_MAX) pending.push({ src, volume, delayMs });
    primeSfx();
    return;
  }
  void loadBuffer(src).then((buf) => {
    if (!buf || muted || sfxDisabled) return;
    if (c.state !== "running") {
      if (pending.length < PENDING_MAX) pending.push({ src, volume, delayMs });
      return;
    }
    const node = c.createBufferSource();
    const g = c.createGain();
    node.buffer = buf;
    g.gain.value = volume;
    node.connect(g).connect(c.destination);
    node.start(c.currentTime + delayMs / 1000);
  });
}

// 首次用户交互后激活 AudioContext（浏览器自动播放策略）
if (typeof window !== "undefined") {
  const prime = () => primeSfx();
  window.addEventListener("pointerdown", prime, { capture: true });
  window.addEventListener("keydown", prime, { capture: true });
  window.addEventListener("touchend", prime, { capture: true });
  // 从后台切回来时再试一次（有些浏览器在 tab 隐藏期间挂起音频）
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") primeSfx();
  });
}

/** 光点出现音效，delayMs 用于多条线错开播放 */
export function sfxPop(delayMs = 0) {
  playSrc("/sfx/pop.mp3", 0.5, delayMs);
}

/** 排行榜第一名更换 */
export function sfxNotify() {
  playSrc("/sfx/success.mp3", 0.5);
}

/** 条件单敲键盘氛围音（调用方控制随机间隔循环）；全页同一时刻只有一段在播 */
let kbNode: AudioBufferSourceNode | null = null;
export function sfxKeyboard() {
  if (muted || sfxDisabled) return;
  const c = ensureCtx();
  if (!c) return;
  if (c.state !== "running") {
    primeSfx();
    return;
  }
  sfxKeyboardStop();
  const start = (buf: AudioBuffer) => {
    if (muted || sfxDisabled) return;
    const node = c.createBufferSource();
    const g = c.createGain();
    node.buffer = buf;
    g.gain.value = 0.3;
    node.connect(g).connect(c.destination);
    node.start();
    kbNode = node;
  };
  void loadBuffer("/sfx/keyboard.mp3").then((buf) => {
    if (buf) start(buf);
  });
}

/** 立即停掉正在播放的键盘音（模拟结束/暂停时调用） */
export function sfxKeyboardStop() {
  if (kbNode) {
    try {
      kbNode.stop();
    } catch {
      // 已停止
    }
    kbNode = null;
  }
}
