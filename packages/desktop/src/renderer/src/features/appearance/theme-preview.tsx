import { useId } from "react";

/**
 * 主题预览插图：微缩桌面窗口（红绿灯 + sidebar + 文本行 + 图表），WorkBuddy 外观页式。
 * 颜色是固定的插图色板——浅色预览在深色模式下也必须保持浅色——属于插画内容，
 * 与品牌图标同类，是 design.md 语义 token 规则的豁免项，不要改成 token。
 */

interface Palette {
  bg: string;
  side: string;
  line: string;
  text: string;
  accent: string;
  border: string;
  dot: string;
}

const LIGHT: Palette = {
  bg: "#ffffff",
  side: "#f4f4f5",
  line: "#e4e4e7",
  text: "#a1a1aa",
  accent: "#0d9488",
  border: "#e4e4e7",
  dot: "#d4d4d8",
};

const DARK: Palette = {
  bg: "#18181b",
  side: "#27272a",
  line: "#3f3f46",
  text: "#71717a",
  accent: "#2dd4bf",
  border: "#3f3f46",
  dot: "#52525b",
};

function Scene({ p }: { p: Palette }) {
  return (
    <g>
      <rect width="200" height="132" rx="10" fill={p.bg} />
      {/* 标题栏红绿灯 */}
      <circle cx="16" cy="14" r="3" fill={p.dot} />
      <circle cx="27" cy="14" r="3" fill={p.dot} />
      <circle cx="38" cy="14" r="3" fill={p.dot} />
      {/* 侧栏 */}
      <rect x="10" y="26" width="46" height="96" rx="6" fill={p.side} />
      <rect x="18" y="36" width="30" height="5" rx="2.5" fill={p.line} />
      <rect x="18" y="48" width="24" height="5" rx="2.5" fill={p.line} />
      <rect x="18" y="60" width="27" height="5" rx="2.5" fill={p.line} />
      {/* 内容区：标题 + 文本行 */}
      <rect x="66" y="30" width="52" height="7" rx="3" fill={p.text} />
      <rect x="66" y="46" width="120" height="5" rx="2.5" fill={p.line} />
      <rect x="66" y="57" width="104" height="5" rx="2.5" fill={p.line} />
      {/* 图表卡片 */}
      <rect x="66" y="72" width="124" height="50" rx="6" fill={p.side} />
      <polyline
        points="74,110 96,96 116,103 138,86 160,92 182,80"
        fill="none"
        stroke={p.accent}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="138" cy="86" r="3" fill={p.accent} />
      {/* 窗口描边 */}
      <rect
        x="0.5"
        y="0.5"
        width="199"
        height="131"
        rx="9.5"
        fill="none"
        stroke={p.border}
      />
    </g>
  );
}

export function ThemePreview({ mode }: { mode: "light" | "dark" | "system" }) {
  const uid = useId().replace(/:/g, "");
  if (mode === "system") {
    // 左浅右深各半，中缝分隔（WorkBuddy「跟随系统」式）
    return (
      <svg viewBox="0 0 200 132" className="block h-auto w-full" aria-hidden>
        <defs>
          <clipPath id={`${uid}-l`}>
            <rect width="100" height="132" />
          </clipPath>
          <clipPath id={`${uid}-r`}>
            <rect x="100" width="100" height="132" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${uid}-l)`}>
          <Scene p={LIGHT} />
        </g>
        <g clipPath={`url(#${uid}-r)`}>
          <Scene p={DARK} />
        </g>
        <line x1="100" y1="1" x2="100" y2="131" stroke="#a1a1aa" strokeWidth="1" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 200 132" className="block h-auto w-full" aria-hidden>
      <Scene p={mode === "dark" ? DARK : LIGHT} />
    </svg>
  );
}