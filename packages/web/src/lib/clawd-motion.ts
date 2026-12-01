/**
 * Clawd 的动作编排（唯一真源）：页面和 3:4 导出都调它，保证两边动作完全一致。
 *
 * 编排思路参考传统动画原则（挤压拉伸 / 预备动作 / 跟随重叠 / 弧线 / 缓入缓出），
 * 再用「缩放 + 模糊 + 位移 + 影子」伪装出景深，让这只方块吉祥物能在前后景之间走动：
 *
 * t(s)   动作
 * 0–2.6  前场 idle：呼吸浮动、微倾、眨眼、眼神扫视；2.2s 挥一次手
 * 2.6–3.4 预备（anticipation）：蹲下压扁 + 前倾，重心往下压
 * 3.4–4.6 起跳：拉伸 → 沿弧线弹到最高点 → 落地压扁 → 二次小回弹
 * 5.2–6.6 后退进入景深：缩小到 0.58、模糊 1.2px、上移、变暗、影子变小
 * 6.6–7.6 深处 idle：小幅度呼吸，抬手“搭凉棚”看远处
 * 7.6–9.2 走近镜头：放大到 1.24、先虚焦（2.6px）再对焦（0.7px），影子变大变实
 * 9.2–11.2 转身：横向压扁到 0.06 再镜像成 -1，眼睛跟着翻面，转回来
 * 11.2–13 回到基准 idle（循环）
 */

export type ClawdPose = {
  y: number;
  x: number;
  /** 景深缩放，1 = 站位基准 */
  scale: number;
  /** 横向缩放，负值 = 镜像（转身） */
  scaleX: number;
  /** 景深模糊半径 px */
  blur: number;
  /** 亮度系数（越大越靠前） */
  tint: number;
  /** 身体倾斜角（度） */
  rot: number;
  /** 竖直压扁/拉伸，1 = 正常 */
  squash: number;
  armL: number;
  armR: number;
  eyeX: number;
  eyeOpen: number;
  legL: number;
  legR: number;
  /** 速度线强度 0..1 */
  streak: number;
};

export const LOOP_S = 13;

type Key = { t: number; v: number };

/** 关键帧插值：缓入缓出（smoothstep），越过末帧就停在末值 */
function track(t: number, keys: Key[]): number {
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i].t) {
      const a = keys[i - 1];
      const b = keys[i];
      const p = (t - a.t) / Math.max(1e-6, b.t - a.t);
      const e = p * p * (3 - 2 * p);
      return a.v + (b.v - a.v) * e;
    }
  }
  return last.v;
}

const SCALE: Key[] = [
  { t: 0, v: 1 },
  { t: 5.2, v: 1 },
  { t: 6.6, v: 0.58 },
  { t: 7.6, v: 0.58 },
  { t: 8.5, v: 1.36 },
  { t: 8.78, v: 1.28 },
  { t: 9.2, v: 1.16 },
  { t: 11.2, v: 1 },
  { t: 13, v: 1 },
];

const BLUR: Key[] = [
  { t: 0, v: 0 },
  { t: 5.4, v: 0 },
  { t: 6.6, v: 1.2 },
  { t: 7.6, v: 1.2 },
  { t: 8.5, v: 1.7 },
  { t: 9.2, v: 0.7 },
  { t: 10.2, v: 0 },
  { t: 13, v: 0 },
];

const TINT: Key[] = [
  { t: 0, v: 1 },
  { t: 5.4, v: 1 },
  { t: 6.6, v: 0.84 },
  { t: 7.6, v: 0.84 },
  { t: 8.6, v: 1.18 },
  { t: 9.2, v: 1.02 },
  { t: 10.2, v: 1 },
  { t: 13, v: 1 },
];

/** 景深带来的位置变化：越远越靠上（画面里向地平线抬） */
const DEPTH_Y: Key[] = [
  { t: 0, v: 0 },
  { t: 5.4, v: 0 },
  { t: 6.6, v: -16 },
  { t: 7.6, v: -16 },
  { t: 8.6, v: 10 },
  { t: 9.2, v: 8 },
  { t: 10.4, v: 0 },
  { t: 13, v: 0 },
];

const DEPTH_X: Key[] = [
  { t: 0, v: 0 },
  { t: 6.6, v: -6 },
  { t: 7.6, v: -6 },
  { t: 8.6, v: 4 },
  { t: 9.4, v: 0 },
  { t: 13, v: 0 },
];

/** 转身：1 → 0.06 → -1（镜像）→ 回正 */
const SCALEX: Key[] = [
  { t: 0, v: 1 },
  { t: 9.2, v: 1 },
  { t: 9.32, v: 0.06 },
  { t: 9.5, v: -1 },
  { t: 10.5, v: -1 },
  { t: 10.68, v: 0.06 },
  { t: 10.86, v: 1 },
  { t: 13, v: 1 },
];

/** 起跳：预备下蹲 → 拉伸离地 → 弧线 → 落地压扁 → 回弹 */
const JUMP_Y: Key[] = [
  { t: 0, v: 0 },
  { t: 2.62, v: 0 },
  { t: 3.02, v: 8 }, // 蹲（比之前压得更低）
  { t: 3.38, v: -54 }, // 起跳顶点（比之前高一档）
  { t: 3.74, v: 0 }, // 落地
  { t: 3.96, v: -18 }, // 二次小弹
  { t: 4.14, v: 0 },
  { t: 4.26, v: -9 }, // 三连跳收尾
  { t: 4.44, v: 0 },
  { t: 13, v: 0 },
];

const SQUASH: Key[] = [
  { t: 0, v: 1 },
  { t: 2.62, v: 1 },
  { t: 3.02, v: 0.80 }, // 预备压扁（重心明显下沉）
  { t: 3.28, v: 1.22 }, // 起跳拉伸
  { t: 3.44, v: 1.06 },
  { t: 3.74, v: 0.80 }, // 落地压扁
  { t: 3.96, v: 1.12 },
  { t: 4.14, v: 1 },
  { t: 13, v: 1 },
];

const ROT: Key[] = [
  { t: 0, v: 0 },
  { t: 2.62, v: 0 },
  { t: 3.02, v: -10 }, // 预备前倾
  { t: 3.38, v: 9 }, // 空中转体
  { t: 3.74, v: -3 },
  { t: 3.96, v: 2 },
  { t: 4.44, v: 0 },
  { t: 13, v: 0 },
];

const ARM_R: Key[] = [
  { t: 0, v: 8 },
  { t: 2.16, v: 8 },
  { t: 2.34, v: -118 }, // 挥手抬起
  { t: 2.9, v: -118 },
  { t: 3.06, v: 24 }, // 收手 + 后退预备
  { t: 3.4, v: -52 }, // 起跳双手上扬
  { t: 3.86, v: 6 },
  { t: 6.6, v: -72 }, // 深处搭凉棚
  { t: 7.6, v: -72 },
  { t: 7.9, v: -118 }, // 走近镜头时招手
  { t: 8.6, v: -118 },
  { t: 9.1, v: 8 },
  { t: 10.2, v: 8 },
  { t: 10.5, v: -118 },
  { t: 11.1, v: -118 },
  { t: 11.5, v: 8 },
  { t: 13, v: 8 },
];

const ARM_L: Key[] = [
  { t: 0, v: -8 },
  { t: 2.62, v: -8 },
  { t: 3.04, v: 18 },
  { t: 3.4, v: -46 },
  { t: 3.86, v: -6 },
  { t: 6.6, v: 10 },
  { t: 7.6, v: 10 },
  { t: 8.6, v: -6 },
  { t: 9.2, v: -8 },
  { t: 13, v: -8 },
];

/** 眼神：扫视 + 转身时不翻面（靠 scaleX 镜像处理） */
const EYE_X: Key[] = [
  { t: 0, v: 0 },
  { t: 1.2, v: 3 },
  { t: 2.0, v: 3 },
  { t: 2.2, v: 0 },
  { t: 3.0, v: 0 },
  { t: 6.8, v: -3 },
  { t: 7.6, v: -3 },
  { t: 8.4, v: 0 },
  { t: 13, v: 0 },
];

/** 速度线强度（0..1）：起跳和“冲近镜头”时给几条竖向速度线，强化动势 */
const STREAK: Key[] = [
  { t: 0, v: 0 },
  { t: 3.02, v: 0 },
  { t: 3.2, v: 0.85 },
  { t: 3.6, v: 0.95 },
  { t: 3.8, v: 0 },
  { t: 8.2, v: 0 },
  { t: 8.45, v: 0.8 },
  { t: 8.8, v: 0 },
  { t: 13, v: 0 },
];

/** 落地扬尘强度（0..1），用于画几粒方块碎屑 */
export function clawdDust(t: number): number {
  const landing = 3.78;
  const p = (t - landing) / 0.45;
  if (p < 0 || p > 1) return 0;
  return Math.sin(Math.PI * p);
}

const deg = (d: number) => (d * Math.PI) / 180;

export function clawdPose(t: number): ClawdPose {
  const loop = ((t % LOOP_S) + LOOP_S) % LOOP_S;

  // 常驻呼吸与微倾
  const breathe = Math.sin((loop / 2.2) * Math.PI * 2) * 4;
  const sway = Math.sin((loop / 1.3) * Math.PI * 2) * 1.8;

  // 眨眼：3.6s 一轮，7.2s 再补一次，转身那段时间不眨
  const b1 = loop % 3.6;
  const b2 = (loop + 2.9) % 7.2;
  const closing = loop > 9.2 && loop < 11.2;
  const eyeOpen = !closing && ((b1 > 3.32 && b1 < 3.46) || (b2 > 5.34 && b2 < 5.44)) ? 0.12 : 1;

  // 腿部交替踏地
  const legL = Math.max(0, Math.sin((loop / 2.2) * Math.PI * 2)) * 2.4;
  const legR = Math.max(0, Math.sin((loop / 2.2) * Math.PI * 2 + Math.PI)) * 2.4;

  return {
    y: track(loop, DEPTH_Y) + track(loop, JUMP_Y) + breathe,
    x: track(loop, DEPTH_X),
    scale: track(loop, SCALE),
    scaleX: track(loop, SCALEX),
    blur: track(loop, BLUR),
    tint: track(loop, TINT),
    rot: track(loop, ROT) + sway,
    squash: track(loop, SQUASH),
    armL: track(loop, ARM_L),
    armR: track(loop, ARM_R),
    eyeX: track(loop, EYE_X),
    eyeOpen,
    legL,
    legR,
    streak: track(loop, STREAK),
  };
}

export { deg };
