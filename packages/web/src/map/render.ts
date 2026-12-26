import type { MapData, MapGeoRegion } from "./types";

export const MAP_W = 1080;
export const MAP_H = 1440;

const X0 = 40;
const TOP = 196;
const BOT = 1092;
const MW = MAP_W - 120;

const PROV: Record<string, string> = {
  jiangsu: "96,140,190",
  zhejiang: "92,160,160",
  anhui: "140,116,180",
  shanghai: "104,150,200",
};

/** 城市名标签的偏移，避免压在点上 */
const OFF: Record<string, [number, number, "left" | "right"]> = {
  上海: [26, 34, "left"],
  苏州: [-12, 22, "right"],
  无锡: [18, -22, "left"],
  常州: [-6, -24, "right"],
  南京: [-16, -30, "right"],
  杭州: [-6, 28, "right"],
  绍兴: [10, 28, "left"],
  宁波: [16, -2, "left"],
  嘉兴: [-14, -2, "right"],
  合肥: [26, -2, "left"],
  台州: [14, -2, "left"],
  连云港: [14, -2, "left"],
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const rgba = (c: number[], a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/** 单位：亿元 */
function fmtMv(v: number): string {
  return v >= 10000 ? `${(v / 10000).toFixed(2)}万亿` : `${Math.round(v)}亿`;
}

function shortName(city: string): string {
  return city.replace(/市$/, "");
}

export interface MapRenderer {
  frameCount: number;
  /** f 为连续帧号 [0, frameCount-1] */
  draw: (ctx: CanvasRenderingContext2D, f: number) => void;
  /** 该帧的事件（用于音效）：月份变化 + 大额冲击城市 */
  events: (f: number) => { monthIndex: number; shocks: string[] };
}

export function createMapRenderer(data: MapData, geo: MapGeoRegion[]): MapRenderer {
  const { bbox, cities, months } = data;
  const N = months.length;
  const CS = Math.cos((31.25 * Math.PI) / 180);
  const lngSpan = (bbox[2] - bbox[0]) * CS;
  const latSpan = bbox[3] - bbox[1];
  const s = Math.min(MW / lngSpan, (BOT - TOP) / latSpan);
  const ox = (MAP_W - lngSpan * s) / 2;
  const oy = TOP + (BOT - TOP - latSpan * s) / 2;
  const P = (lng: number, lat: number): [number, number] => [
    ox + (lng - bbox[0]) * CS * s,
    oy + (bbox[3] - lat) * s,
  ];

  // 每城市每月市值，city 名与 months[].mv 的 key 对齐
  const vals: number[][] = cities.map((c) => months.map((m) => m.mv[c.city] ?? 0));
  const maxAll = Math.max(...vals.flat());

  // 底图（背景 + 省界）预渲染一次，每帧只画点和字
  const base = document.createElement("canvas");
  base.width = MAP_W;
  base.height = MAP_H;
  {
    const b = base.getContext("2d")!;
    b.fillStyle = "#04060a";
    b.fillRect(0, 0, MAP_W, MAP_H);
    const rg = b.createRadialGradient(MAP_W * 0.54, MAP_H * 0.4, 0, MAP_W * 0.54, MAP_H * 0.4, MAP_H * 0.6);
    rg.addColorStop(0, "rgba(20,42,68,0.55)");
    rg.addColorStop(0.6, "rgba(9,16,27,0.3)");
    rg.addColorStop(1, "rgba(4,6,10,0)");
    b.fillStyle = rg;
    b.fillRect(0, 0, MAP_W, MAP_H);

    b.strokeStyle = "rgba(255,255,255,0.024)";
    b.lineWidth = 1;
    for (let x = 0; x < MAP_W; x += 26) {
      b.beginPath();
      b.moveTo(x + 0.5, 0);
      b.lineTo(x + 0.5, MAP_H);
      b.stroke();
    }
    for (let y = 0; y < MAP_H; y += 26) {
      b.beginPath();
      b.moveTo(0, y + 0.5);
      b.lineTo(MAP_W, y + 0.5);
      b.stroke();
    }

    for (const region of geo) {
      const fill = `rgba(${PROV[region.p] ?? "110,140,170"},0.26)`;
      for (const poly of region.g) {
        const path = new Path2D();
        for (const ring of poly) {
          ring.forEach(([lng, lat], i) => {
            const [x, y] = P(lng, lat);
            if (i === 0) path.moveTo(x, y);
            else path.lineTo(x, y);
          });
        }
        b.fillStyle = fill;
        b.fill(path);
        b.strokeStyle = "rgba(140,200,235,0.40)";
        b.lineWidth = 0.8;
        b.stroke(path);
      }
    }
  }

  // 城市光晕贴图（三种色）
  const glowCache = new Map<string, HTMLCanvasElement>();
  const glowOf = (key: string, color: number[]) => {
    const hit = glowCache.get(key);
    if (hit) return hit;
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const g = c.getContext("2d")!;
    const rg = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    rg.addColorStop(0, rgba(color, 0.38));
    rg.addColorStop(0.45, rgba(color, 0.11));
    rg.addColorStop(1, rgba(color, 0));
    g.fillStyle = rg;
    g.fillRect(0, 0, 256, 256);
    glowCache.set(key, c);
    return c;
  };

  const orderBy = (fi: number) =>
    cities.map((_, i) => i).sort((a, b) => vals[b][fi] - vals[a][fi]);

  /** 帧内冲击判定：月度市值跳涨超过 18% 且体量过千亿 */
  const shockRatio = (i0: number, i1: number) => {
    return cities.map((_, i) => {
      const p = vals[i][Math.max(0, i0 - 1)];
      const c = vals[i][i1];
      if (!p || !c || c < 1500) return 0;
      const r = c / p - 1;
      return r > 0.18 ? r : 0;
    });
  };

  const draw = (ctx: CanvasRenderingContext2D, fRaw: number) => {
    const f = Math.max(0, Math.min(N - 1, fRaw));
    const i0 = Math.floor(f);
    const i1 = Math.min(N - 1, i0 + 1);
    const a = f - i0;
    const e = easeInOut(a);

    ctx.drawImage(base, 0, 0);

    // 当期与上期市值（用于颜色与冲击）
    const mvNow = cities.map((_, i) => vals[i][Math.min(i1, N - 1)]);
    const mvPrev = cities.map((_, i) => vals[i][Math.max(0, i1 - 1)]);

    const orderNow = orderBy(i1);
    const orderPrev = orderBy(Math.max(0, i1 - 1));
    const top10 = orderNow.slice(0, 10);
    const shocks = shockRatio(i0, i1);

    // ---- 圆点 ----
    for (let i = 0; i < cities.length; i++) {
      const c = cities[i]!;
      const [x, y] = P(c.x, c.y);
      const mv = lerp(vals[i][i0], vals[i][i1], e);
      const r = 4 + 19 * Math.pow(Math.max(mv, 0) / maxAll, 0.42);

      const p0 = mvPrev[i] || 1;
      const ratio = mv / p0 - 1;
      let col: number[];
      if (Math.abs(ratio) < 0.01) col = [172, 180, 194];
      else {
        const t = Math.min(Math.abs(ratio) / 0.18, 1);
        col = ratio > 0 ? [252, 92 + t * 10, 82] : [46, 198, 152];
      }

      const gl = glowOf(col.join(","), col);
      const gr = r * 2.8;
      ctx.drawImage(gl, x - gr, y - gr, gr * 2, gr * 2);

      ctx.fillStyle = rgba(col, 0.94);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 6.2832);
      ctx.fill();

      // 顶部高光，让球看着有体积
      const hg = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, 0, x - r * 0.35, y - r * 0.4, r * 1.1);
      hg.addColorStop(0, "rgba(255,255,255,0.55)");
      hg.addColorStop(0.45, "rgba(255,255,255,0.1)");
      hg.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 6.2832);
      ctx.fill();

      ctx.strokeStyle = "rgba(255,255,255,0.16)";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(x, y, r - 0.4, 0, 6.2832);
      ctx.stroke();

      // 冲击环：本月市值跳涨，向外推一圈
      if (shocks[i]! > 0) {
        const prog = Math.min(1, a * 1.15);
        const rr = r + 6 + prog * (r * 2.2 + 26);
        ctx.strokeStyle = `rgba(252,140,90,${(1 - prog) * 0.55})`;
        ctx.lineWidth = 2.2 * (1 - prog) + 0.6;
        ctx.beginPath();
        ctx.arc(x, y, rr, 0, 6.2832);
        ctx.stroke();
      }

      // TOP10 金环 + 呼吸
      if (top10.includes(i)) {
        const pulse = 0.72 + 0.18 * a;
        ctx.strokeStyle = `rgba(232,180,81,${0.7 * pulse})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, r * 1.95, 0, 6.2832);
        ctx.stroke();
      }
    }

    // ---- 城市名（只标前 12 名，其余点靠底部榜单读） ----
    orderNow.slice(0, 12).forEach((idx, rank) => {
      const c = cities[idx]!;
      const [x, y] = P(c.x, c.y);
      const nm = shortName(c.city);
      const o = OFF[nm] ?? [16, 0, "left"];
      ctx.font = rank < 3 ? '600 17px "PingFang SC",sans-serif' : '600 13.5px "PingFang SC",sans-serif';
      const tw = ctx.measureText(nm).width;
      let lx = x + o[0];
      const ly = y + o[1];
      if (o[2] === "left" && lx + tw > MAP_W - 14) lx = x - 16;
      ctx.textAlign = o[2];
      ctx.shadowColor = "rgba(0,0,0,0.9)";
      ctx.shadowBlur = 7;
      ctx.fillStyle = rank < 3 ? "rgba(240,196,110,0.95)" : "rgba(226,236,246,0.82)";
      ctx.fillText(nm, lx, ly);
      ctx.shadowBlur = 0;
      ctx.textAlign = "left";
    });

    // ---- 顶部标题 ----
    ctx.textAlign = "left";
    ctx.font = '700 42px "PingFang SC",sans-serif';
    ctx.fillStyle = "#f2f6fa";
    ctx.fillText("长三角", X0, 80);
    const tw1 = ctx.measureText("长三角").width;
    ctx.font = '600 42px "PingFang SC",sans-serif';
    ctx.fillStyle = "#e8b451";
    ctx.fillText("市值迁徙", X0 + tw1 + 10, 80);
    ctx.font = '400 12px "PingFang SC",sans-serif';
    ctx.fillStyle = "rgba(150,175,200,0.65)";
    ctx.fillText("DELTA MARKET CAP · 2026 MONTHLY", X0, 104);

    ctx.strokeStyle = "rgba(232,180,81,0.32)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(X0, 122.5);
    ctx.lineTo(MAP_W - X0, 122.5);
    ctx.stroke();

    ctx.textAlign = "right";
    ctx.font = '700 30px "DM Mono","Geist Mono",monospace';
    ctx.fillStyle = "#f2f6fa";
    ctx.fillText(months[i0]!.date, MAP_W - X0, 86);
    ctx.font = '400 12px "PingFang SC",sans-serif';
    ctx.fillStyle = "rgba(150,175,200,0.6)";
    ctx.fillText("A 股市值 · 注册地归集", MAP_W - X0, 106);

    // ---- 进度条 ----
    const bw = MAP_W - 80;
    const by = 140;
    ctx.fillStyle = "rgba(255,255,255,0.09)";
    ctx.fillRect(X0, by, bw, 2);
    ctx.fillStyle = "rgba(232,180,81,0.9)";
    ctx.fillRect(X0, by, bw * (f / (N - 1)), 2);
    // 月份刻度
    for (let m = 0; m < N; m++) {
      const mx = X0 + (bw * m) / (N - 1);
      ctx.fillStyle = m <= i1 ? "rgba(232,180,81,0.55)" : "rgba(255,255,255,0.12)";
      ctx.fillRect(mx - 0.5, by + 5, 1, 4);
    }

    // ---- 底部 TOP10 ----
    const TY = 1120;
    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(X0, TY + 0.5);
    ctx.lineTo(MAP_W - X0, TY + 0.5);
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.font = '600 19px "PingFang SC",sans-serif';
    ctx.fillStyle = "#f2f6fa";
    ctx.fillText("城市市值 TOP 10", X0, TY + 32);
    ctx.textAlign = "right";
    ctx.font = '400 12px "PingFang SC",sans-serif';
    ctx.fillStyle = "rgba(148,172,196,0.6)";
    const total = mvNow.reduce((acc, v) => acc + v, 0);
    ctx.fillText(`长三角合计 ${(total / 10000).toFixed(2)} 万亿`, MAP_W - X0, TY + 32);

    const posOf = (rank: number): [number, number] => [X0 + (rank < 5 ? 0 : 505), TY + 72 + (rank % 5) * 32];

    // 榜单换位：位置在上一帧排名与本帧排名之间插值
    top10.forEach((idx, rank) => {
      const c = cities[idx]!;
      const prevRank = orderPrev.indexOf(idx);
      const from = posOf(prevRank < 0 ? rank : prevRank);
      const to = posOf(rank);
      const x = lerp(from[0], to[0], e);
      const y = lerp(from[1], to[1], e);
      const alpha = prevRank >= 10 || prevRank < 0 ? Math.min(1, a * 1.6) : 1;

      ctx.globalAlpha = alpha;
      ctx.textAlign = "left";
      ctx.font = '600 12px "DM Mono","Geist Mono",monospace';
      ctx.fillStyle = rank < 3 ? `rgba(232,180,81,${0.92 * alpha})` : `rgba(140,160,180,${0.66 * alpha})`;
      ctx.fillText(String(rank + 1).padStart(2, "0"), x, y);

      ctx.font = '600 15px "PingFang SC",sans-serif';
      ctx.fillStyle = `rgba(238,244,250,${0.94 * alpha})`;
      ctx.fillText(shortName(c.city), x + 34, y);

      ctx.textAlign = "right";
      ctx.font = '600 14px "DM Mono","Geist Mono",monospace';
      ctx.fillStyle = rank < 3 ? `rgba(232,180,81,${0.9 * alpha})` : `rgba(200,214,228,${0.76 * alpha})`;
      ctx.fillText(fmtMv(lerp(vals[idx]![i0]!, vals[idx]![i1]!, e)), x + 470, y);
      ctx.textAlign = "left";
      ctx.globalAlpha = 1;
    });

    // ---- 底部脚注 ----
    ctx.font = '400 10px "PingFang SC",sans-serif';
    ctx.fillStyle = "rgba(120,140,160,0.5)";
    ctx.fillText("色 = 月度市值变化（含新股上市 / 增发），非股价涨跌幅", X0, MAP_H - 22);
    ctx.textAlign = "right";
    ctx.fillText(`${cities.length} 城 · ${cities.reduce((s2, c) => s2 + c.n, 0)} 只 A 股`, MAP_W - X0, MAP_H - 22);
    ctx.textAlign = "left";
  };

  const events = (fRaw: number) => {
    const f = Math.max(0, Math.min(N - 1, fRaw));
    const i0 = Math.floor(f);
    const i1 = Math.min(N - 1, i0 + 1);
    const sh = shockRatio(i0, i1);
    const shocks: string[] = [];
    sh.forEach((v, i) => {
      if (v > 0) shocks.push(cities[i]!.city);
    });
    return { monthIndex: i1, shocks };
  };

  return { frameCount: N, draw, events };
}
