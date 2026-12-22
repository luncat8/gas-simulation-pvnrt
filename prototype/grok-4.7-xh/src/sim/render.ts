import type { GasSim, ViewMode } from "./gas";
import { BRUSH_RADIUS, FLAG_SNK, FLAG_SRC, OCCUPIED } from "./gas";
import { LUTS } from "./palette";

const WALL_GHOST = 3.8;

function clamp01(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t;
}

export function renderField(img: ImageData, sim: GasSim, mode: ViewMode): void {
  const data = img.data;
  const size = sim.size;
  const n = sim.n;
  const T = sim.T;
  const vx = sim.vx;
  const vy = sim.vy;
  const friction = sim.friction;
  const heat = sim.heat;
  const flags = sim.flags;
  const pSpan = sim.viewPMax - sim.viewPMin || 1;
  const tSpan = sim.viewTMax - sim.viewTMin || 1;
  const sSpan = sim.viewSMax - sim.viewSMin || 1;
  const fMag = sim.viewFMag || 1;
  const hMag = sim.viewHMag || 1;
  const sMax = sim.viewSMax > 1e-6 ? sim.viewSMax : 1e-6;
  const pressure = LUTS.pressure;
  const temperature = LUTS.temperature;
  const speed = LUTS.speed;
  const fricLut = LUTS.friction;
  const heatLut = LUTS.heat;
  const hue = LUTS.hue;

  for (let i = 0; i < size; i++) {
    const o = i << 2;
    const ni = n[i];
    const ti = T[i];
    const flag = flags[i];
    let r = 8;
    let g = 10;
    let b = 9;

    if (mode === "pressure") {
      const t = (ni * ti - sim.viewPMin) / pSpan;
      const pi = (clamp01(t) * 255 + 0.5) | 0;
      const p = pi * 3;
      r = pressure[p];
      g = pressure[p + 1];
      b = pressure[p + 2];
      if (ni < OCCUPIED && friction[i] > WALL_GHOST) {
        r = 48;
        g = 42;
        b = 34;
      }
    } else if (mode === "temperature") {
      if (ni > OCCUPIED) {
        const t = (ti - sim.viewTMin) / tSpan;
        const pi = (clamp01(t) * 255 + 0.5) | 0;
        const p = pi * 3;
        r = temperature[p];
        g = temperature[p + 1];
        b = temperature[p + 2];
      } else if (friction[i] > WALL_GHOST) {
        r = 48;
        g = 42;
        b = 34;
      } else {
        r = 9;
        g = 11;
        b = 14;
      }
    } else if (mode === "speed") {
      const sp = Math.hypot(vx[i], vy[i]);
      const t = (sp - sim.viewSMin) / sSpan;
      const pi = (clamp01(t) * 255 + 0.5) | 0;
      const p = pi * 3;
      r = speed[p];
      g = speed[p + 1];
      b = speed[p + 2];
      if (ni < OCCUPIED && friction[i] > WALL_GHOST) {
        r = 48;
        g = 42;
        b = 34;
      }
    } else if (mode === "direction") {
      const sp = Math.hypot(vx[i], vy[i]);
      let ang = (Math.atan2(-vy[i], vx[i]) * 180) / Math.PI;
      if (ang < 0) ang += 360;
      if (ang >= 360) ang = 0;
      const hi = (ang | 0) * 3;
      const sn = sp / sMax;
      const bright = sn / (sn + 0.18);
      r = (8 + (hue[hi] - 8) * bright) | 0;
      g = (10 + (hue[hi + 1] - 10) * bright) | 0;
      b = (12 + (hue[hi + 2] - 12) * bright) | 0;
      if (ni < OCCUPIED && friction[i] > WALL_GHOST) {
        r = 42;
        g = 38;
        b = 32;
      }
    } else if (mode === "friction") {
      const u = friction[i] / fMag;
      const t = 0.5 + 0.5 * (u < -1 ? -1 : u > 1 ? 1 : u);
      const pi = (t * 255 + 0.5) | 0;
      const p = pi * 3;
      r = fricLut[p];
      g = fricLut[p + 1];
      b = fricLut[p + 2];
    } else {
      const u = heat[i] / hMag;
      const t = 0.5 + 0.5 * (u < -1 ? -1 : u > 1 ? 1 : u);
      const pi = (t * 255 + 0.5) | 0;
      const p = pi * 3;
      r = heatLut[p];
      g = heatLut[p + 1];
      b = heatLut[p + 2];
    }

    if (flag === FLAG_SRC) {
      r = (r + (223 - r) * 0.72) | 0;
      g = (g + (242 - g) * 0.72) | 0;
      b = (b + (90 - b) * 0.55) | 0;
    } else if (flag === FLAG_SNK) {
      r = (r + (255 - r) * 0.7) | 0;
      g = (g + (61 - g) * 0.7) | 0;
      b = (b + (110 - b) * 0.7) | 0;
    }

    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = 255;
  }
}

export function drawSparkline(
  canvas: HTMLCanvasElement,
  data: Float32Array,
  count: number,
  cursor: number,
  color: string,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(232,236,214,0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, (h * 0.75) | 0);
  ctx.lineTo(w, (h * 0.75) | 0);
  ctx.stroke();
  if (count < 2) return;
  const len = data.length;
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < count; i++) {
    const idx = count < len ? i : (cursor + i) % len;
    const v = data[idx];
    if (v !== v) continue;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  if (!isFinite(mn)) return;
  const pad = (mx - mn) * 0.12 + 1e-4;
  mn -= pad;
  mx += pad;
  const span = mx - mn || 1;
  ctx.beginPath();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = color;
  for (let i = 0; i < count; i++) {
    const idx = count < len ? i : (cursor + i) % len;
    const v = data[idx];
    const x = (i / (count - 1)) * (w - 2) + 1;
    const y = h - 3 - ((v - mn) / span) * (h - 8);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

export function drawOverlay(
  canvas: HTMLCanvasElement,
  sim: GasSim,
  mode: ViewMode,
  brush: { x: number; y: number; active: boolean; right: boolean } | null,
  showTracers: boolean,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 2) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const bw = Math.max(1, Math.round(rect.width * dpr));
  const bh = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  ctx.clearRect(0, 0, bw, bh);
  const sx = bw / sim.width;
  const sy = bh / sim.height;

  if (showTracers) {
    ctx.fillStyle = "rgba(255, 244, 214, 0.85)";
    const count = sim.tracerCount;
    const px = sim.tracerX;
    const py = sim.tracerY;
    const r = Math.max(1.1, dpr);
    for (let i = 0; i < count; i++) {
      ctx.fillRect(px[i] * sx - r * 0.5, py[i] * sy - r * 0.5, r, r);
    }
  }

  if (sim.sourceCount + sim.sinkCount > 0 && sim.sourceCount + sim.sinkCount < 800) {
    const mark = Math.max(sx * 0.85, 3.5 * dpr);
    ctx.fillStyle = "rgba(223, 242, 90, 0.95)";
    for (let k = 0; k < sim.sourceCount; k++) {
      const i = sim.sourceList[k];
      const x = (i % sim.width) * sx + sx * 0.5;
      const y = ((i / sim.width) | 0) * sy + sy * 0.5;
      ctx.fillRect(x - mark * 0.5, y - 0.6 * dpr, mark, 1.2 * dpr);
      ctx.fillRect(x - 0.6 * dpr, y - mark * 0.5, 1.2 * dpr, mark);
    }
    ctx.fillStyle = "rgba(255, 77, 120, 0.95)";
    for (let k = 0; k < sim.sinkCount; k++) {
      const i = sim.sinkList[k];
      const x = (i % sim.width) * sx + sx * 0.5;
      const y = ((i / sim.width) | 0) * sy + sy * 0.5;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1.6 * dpr, sx * 0.22), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.font = `${11 * dpr}px ui-monospace, monospace`;
  ctx.fillStyle = "rgba(232,236,214,0.72)";
  ctx.fillText(`${sim.width}²`, 8 * dpr, 16 * dpr);

  if (!brush || !brush.active) return;
  const radius = mode === "pressure" ? 0 : mode === "speed" || mode === "direction" ? -1 : BRUSH_RADIUS;
  ctx.strokeStyle = brush.right ? "rgba(255, 90, 120, 0.95)" : "rgba(223, 242, 90, 0.95)";
  ctx.lineWidth = 1.5 * dpr;
  if (radius < 0) return;
  if (radius === 0) {
    const x = (brush.x | 0) * sx;
    const y = (brush.y | 0) * sy;
    ctx.strokeRect(x + 0.5, y + 0.5, sx - 1, sy - 1);
  } else {
    ctx.beginPath();
    ctx.arc((brush.x + 0.5) * sx, (brush.y + 0.5) * sy, radius * sx, 0, Math.PI * 2);
    ctx.stroke();
  }
}

export function legendLabel(sim: GasSim, mode: ViewMode): string {
  if (mode === "pressure") return `${sim.viewPMin.toFixed(0)} – ${sim.viewPMax.toFixed(0)}`;
  if (mode === "temperature") return `${sim.viewTMin.toFixed(0)} – ${sim.viewTMax.toFixed(0)}`;
  if (mode === "speed") return `${sim.viewSMin.toFixed(2)} – ${sim.viewSMax.toFixed(2)}`;
  if (mode === "direction") return "0° east → 360° hue";
  if (mode === "friction") return `±${sim.viewFMag.toFixed(2)}`;
  return `±${sim.viewHMag.toFixed(1)}`;
}
