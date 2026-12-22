export type RGBStop = { t: number; rgb: readonly [number, number, number] };

/** 256-step RGB LUT. Built once; sampled with integer indexing in the render loop. */
export function buildLUT(stops: readonly RGBStop[]): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  const ordered = [...stops].sort((a, b) => a.t - b.t);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < ordered.length - 2 && ordered[k + 1].t < t) k++;
    const a = ordered[k];
    const b = ordered[Math.min(k + 1, ordered.length - 1)];
    const span = b.t - a.t || 1;
    const u = Math.max(0, Math.min(1, (t - a.t) / span));
    const s = u * u * (3 - 2 * u);
    const o = i * 3;
    lut[o] = (a.rgb[0] + (b.rgb[0] - a.rgb[0]) * s) | 0;
    lut[o + 1] = (a.rgb[1] + (b.rgb[1] - a.rgb[1]) * s) | 0;
    lut[o + 2] = (a.rgb[2] + (b.rgb[2] - a.rgb[2]) * s) | 0;
  }
  return lut;
}

function hsv(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const hp = (h % 1) * 6;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; }
  else if (hp < 2) { r = x; g = c; }
  else if (hp < 3) { g = c; b = x; }
  else if (hp < 4) { g = x; b = c; }
  else if (hp < 5) { r = x; b = c; }
  else { r = c; b = x; }
  const m = v - c;
  return [((r + m) * 255) | 0, ((g + m) * 255) | 0, ((b + m) * 255) | 0];
}

/** 360 hues at full saturation. Angle 0° → red. */
export function buildHueLUT(): Uint8Array {
  const lut = new Uint8Array(360 * 3);
  for (let d = 0; d < 360; d++) {
    const [r, g, b] = hsv(d / 360, 1, 1);
    lut[d * 3] = r;
    lut[d * 3 + 1] = g;
    lut[d * 3 + 2] = b;
  }
  return lut;
}

export const LUTS = {
  pressure: buildLUT([
    { t: 0, rgb: [7, 8, 12] },
    { t: 0.07, rgb: [18, 22, 48] },
    { t: 0.18, rgb: [22, 58, 130] },
    { t: 0.34, rgb: [14, 122, 138] },
    { t: 0.5, rgb: [36, 168, 112] },
    { t: 0.66, rgb: [196, 206, 72] },
    { t: 0.8, rgb: [240, 154, 64] },
    { t: 0.92, rgb: [255, 214, 150] },
    { t: 1, rgb: [255, 248, 236] },
  ]),
  temperature: buildLUT([
    { t: 0, rgb: [8, 10, 28] },
    { t: 0.18, rgb: [36, 32, 120] },
    { t: 0.38, rgb: [150, 40, 92] },
    { t: 0.55, rgb: [220, 72, 36] },
    { t: 0.72, rgb: [245, 164, 48] },
    { t: 0.88, rgb: [255, 220, 140] },
    { t: 1, rgb: [255, 250, 240] },
  ]),
  speed: buildLUT([
    { t: 0, rgb: [7, 8, 10] },
    { t: 0.12, rgb: [10, 36, 40] },
    { t: 0.32, rgb: [12, 110, 104] },
    { t: 0.55, rgb: [48, 186, 130] },
    { t: 0.75, rgb: [230, 196, 78] },
    { t: 1, rgb: [255, 248, 230] },
  ]),
  // Diverging: 0 = negative (acceleration / cooling), 0.5 = neutral, 1 = positive.
  friction: buildLUT([
    { t: 0, rgb: [150, 236, 255] },
    { t: 0.28, rgb: [46, 120, 140] },
    { t: 0.5, rgb: [22, 26, 24] },
    { t: 0.72, rgb: [176, 96, 42] },
    { t: 1, rgb: [255, 78, 40] },
  ]),
  heat: buildLUT([
    { t: 0, rgb: [120, 198, 255] },
    { t: 0.3, rgb: [40, 78, 130] },
    { t: 0.5, rgb: [24, 22, 20] },
    { t: 0.7, rgb: [196, 64, 36] },
    { t: 1, rgb: [255, 214, 120] },
  ]),
  hue: buildHueLUT(),
};
