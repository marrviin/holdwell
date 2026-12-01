import { useEffect, useRef } from "react";
import { clawdDust, clawdPose } from "@/lib/clawd-motion";

/**
 * Clawd —— Claude Code 的橙色方块吉祥物，挂在排行卡下面当“值班同事”。
 * 动作编排在 @/lib/clawd-motion（页面与导出共用）：小跳、挥手、后退进景深、
 * 走近镜头（虚焦→对焦）、转身翻面、落地扬尘。
 */

const BODY = "#E1612F";
const BODY_HI = "#F4804A";
const BODY_LO = "#B84A1D";
const EYE = "#141416";

const W = 132;
const H = 70;
const LEG = 16;
const DUST = [0, 1, 2, 3, 4, 5, 6, 7];
/** 整体画幅倍率：卡片里 132px 的方块偏小，整体放大约 1.2 倍更有存在感 */
const ART = 1.18;

export default function Clawd() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const armLRef = useRef<HTMLDivElement | null>(null);
  const armRRef = useRef<HTMLDivElement | null>(null);
  const eyeLRef = useRef<HTMLDivElement | null>(null);
  const eyeRRef = useRef<HTMLDivElement | null>(null);
  const legLRef = useRef<HTMLDivElement | null>(null);
  const legRRef = useRef<HTMLDivElement | null>(null);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const dustRef = useRef<HTMLDivElement | null>(null);
  const streakRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      const p = clawdPose(t);
      const dust = clawdDust(t);

      if (stageRef.current) {
        stageRef.current.style.transform = `translateX(${p.x}px) scale(${p.scale * ART})`;
        stageRef.current.style.filter = `${p.blur > 0.05 ? `blur(${p.blur}px) ` : ""}brightness(${p.tint})`;
      }
      if (bodyRef.current) {
        bodyRef.current.style.transform = `translateY(${p.y}px) rotate(${p.rot}deg) scaleY(${p.squash}) scaleX(${p.scaleX})`;
      }
      if (armLRef.current) armLRef.current.style.transform = `rotate(${p.armL}deg)`;
      if (armRRef.current) armRRef.current.style.transform = `rotate(${p.armR}deg)`;
      for (const el of [eyeLRef.current, eyeRRef.current]) {
        if (el) el.style.transform = `translateX(${p.eyeX}px) scaleY(${p.eyeOpen})`;
      }
      if (legLRef.current) legLRef.current.style.transform = `translateY(${-p.legL}px)`;
      if (legRRef.current) legRRef.current.style.transform = `translateY(${-p.legR}px)`;
      if (shadowRef.current) {
        const far = Math.max(0, 1 - p.scale) * 1.6 + Math.max(0, -p.y) / 60;
        shadowRef.current.style.transform = `translateX(-50%) scale(${1 - far * 0.35}, ${1 - far * 0.3})`;
        shadowRef.current.style.opacity = String(Math.max(0.12, 0.45 - far * 0.5));
      }
      if (streakRef.current) {
        const nodes = streakRef.current.children;
        for (let i = 0; i < nodes.length; i++) {
          const el = nodes[i] as HTMLElement;
          const dir = i % 2 === 0 ? -1 : 1;
          const base = 6 + (i % 3) * 9;
          el.style.opacity = String(p.streak * (i % 3 === 0 ? 0.85 : 0.55));
          el.style.transform = `translateX(${dir * (70 + (1 - p.streak) * 22 + base)}px) scaleY(${0.5 + p.streak * 0.9})`;
        }
      }
      if (dustRef.current) {
        const nodes = dustRef.current.children;
        for (let i = 0; i < nodes.length; i++) {
          const el = nodes[i] as HTMLElement;
          if (dust <= 0) {
            el.style.opacity = "0";
            continue;
          }
          const dir = i % 2 === 0 ? -1 : 1;
          const spread = (i % 4) * 5 + 6;
          const px = dir * spread * (1 - dust) * 1.9;
          const py = -12 * (1 - dust) * (0.5 + (i % 3) * 0.4);
          el.style.transform = `translate(${px}px, ${py}px) rotate(${(1 - dust) * 120 * dir}deg)`;
          el.style.opacity = String(dust * 0.75);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="glass-card relative h-full overflow-hidden">
      {/* 地面橙色辉光 */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(62%_52%_at_50%_64%,rgba(225,97,47,0.20),transparent_74%)]" />

      <div className="absolute left-1/2 top-[58%] -translate-x-1/2 -translate-y-1/2">
        <div
          ref={stageRef}
          className="relative"
          style={{ willChange: "transform, filter", transformOrigin: "50% 62%" }}
        >
          {/* 速度线：起跳/冲近镜头时出现在身体两侧 */}
          <div ref={streakRef} className="pointer-events-none absolute inset-0" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="absolute rounded-full"
                style={{
                  left: "50%",
                  top: 8 + (i % 2) * 26,
                  width: 2,
                  height: 26 + (i % 3) * 14,
                  marginLeft: i % 2 === 0 ? -(W / 2) : W / 2,
                  background: "linear-gradient(180deg, rgba(244,128,74,0), rgba(244,128,74,0.85))",
                  opacity: 0,
                }}
              />
            ))}
          </div>

          <div
            ref={shadowRef}
            className="absolute left-1/2 rounded-[50%] bg-black/45 blur-[3px]"
            style={{ top: H + LEG - 2, width: W + 34, height: 14, transform: "translateX(-50%)" }}
            aria-hidden
          />

          <div
            ref={bodyRef}
            className="relative"
            style={{ width: W, height: H + LEG, transformOrigin: "50% 100%", willChange: "transform" }}
          >
            <div ref={legLRef} className="absolute" style={{ left: 16, top: H - 2, width: 12, height: LEG, background: BODY_LO }} />
            <div className="absolute" style={{ left: 44, top: H - 2, width: 12, height: LEG, background: BODY_LO }} />
            <div className="absolute" style={{ left: 76, top: H - 2, width: 12, height: LEG, background: BODY_LO }} />
            <div ref={legRRef} className="absolute" style={{ left: 104, top: H - 2, width: 12, height: LEG, background: BODY_LO }} />

            <div ref={armLRef} className="absolute" style={{ left: -13, top: 20, width: 15, height: 26, background: BODY_LO, transformOrigin: "50% 10%" }} />
            <div ref={armRRef} className="absolute" style={{ left: W - 2, top: 20, width: 15, height: 26, background: BODY_LO, transformOrigin: "50% 10%" }} />

            <div
              className="absolute overflow-hidden"
              style={{
                left: 0,
                top: 0,
                width: W,
                height: H,
                background: `linear-gradient(180deg, ${BODY_HI} 0%, ${BODY} 42%, ${BODY} 72%, ${BODY_LO} 100%)`,
                boxShadow:
                  "inset 0 1px 0 rgba(255,255,255,0.35), inset 0 -2px 0 rgba(0,0,0,0.18), 0 10px 22px rgba(0,0,0,0.45)",
              }}
            >
              <div
                className="absolute"
                style={{
                  left: 8,
                  top: 6,
                  width: W - 16,
                  height: 12,
                  background: "linear-gradient(180deg, rgba(255,255,255,0.35), rgba(255,255,255,0))",
                  opacity: 0.35,
                }}
              />
              <div ref={eyeLRef} className="absolute" style={{ left: 34, top: 22, width: 12, height: 24, background: EYE }} />
              <div ref={eyeRRef} className="absolute" style={{ left: 86, top: 22, width: 12, height: 24, background: EYE }} />
            </div>
          </div>

          {/* 落地扬尘：几粒橙色碎块 */}
          <div ref={dustRef} className="pointer-events-none absolute inset-x-0" style={{ top: H + LEG - 8 }}>
            {DUST.map((i) => (
              <div
                key={i}
                className="absolute rounded-[2px]"
                style={{
                  left: W / 2 + (i % 2 === 0 ? -10 - (i % 4) * 6 : 10 + (i % 4) * 6),
                  top: (i % 3) * 3,
                  width: 4 + (i % 3),
                  height: 4,
                  background: i % 3 === 0 ? "#F4804A" : BODY_LO,
                  opacity: 0,
                }}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-2.5 w-full text-center font-mono text-[9px] tracking-[0.34em] text-white/30">
        CLAWD
      </div>
    </div>
  );
}
