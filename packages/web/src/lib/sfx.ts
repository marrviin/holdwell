// 音效：本地 mp3 素材经 Web Audio API 播放。
// 不用 HTMLAudioElement——内嵌受限上下文中媒体栈会发起存储访问并抛出
// 无法拦截的 "Access to storage is not allowed" rejection；Web Audio 走
// fetch + decodeAudioData，绕开媒体元素，浏览器自动播放策略则由
// AudioContext resume 处理（首次用户交互后出声）。

let muted = false;
let sfxDisabled = false;
let ctx: AudioContext | null = null;
const buffers = new Map<string, AudioBuffer | null>();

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

export function primeSfx() {
  const c = ensureCtx();
  if (c && c.state === "suspended") void c.resume();
}

export function setSfxMuted(m: boolean) {
  muted = m;
  if (!m) primeSfx();
}

// 受限上下文探测与兜底：AudioContext 本身或解码失败时整体禁用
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
    buffers.set(src, null);
    sfxDisabled = true;
    return null;
  }
}

function playSrc(src: string, volume: number, delayMs = 0) {
  if (muted || sfxDisabled) return;
  const c = ensureCtx();
  if (!c) return;
  // 自动播放策略：未激活前先 resume，本帧跳过
  if (c.state === "suspended") {
    void c.resume();
    return;
  }
  void loadBuffer(src).then((buf) => {
    if (!buf || muted || sfxDisabled) return;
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
  window.addEventListener("pointerdown", prime, { once: true });
  window.addEventListener("keydown", prime, { once: true });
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
