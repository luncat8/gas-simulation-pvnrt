/** Seeded RNG and smooth value noise. Used only when building scenes — never in the step loop. */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fractal value noise in 0..1, written into `dst` (must already be allocated). */
export function writeFbm(
  dst: Float32Array,
  w: number,
  h: number,
  seed: number,
  period: number,
  octaves = 3,
): void {
  dst.fill(0);
  let amp = 1;
  let ampSum = 0;
  for (let o = 0; o < octaves; o++) {
    const p = Math.max(2, period / (1 << o));
    const rng = mulberry32((seed + o * 1013) >>> 0);
    const gw = Math.ceil(w / p) + 2;
    const gh = Math.ceil(h / p) + 2;
    const g = new Float32Array(gw * gh);
    for (let i = 0; i < g.length; i++) g[i] = rng();
    for (let y = 0; y < h; y++) {
      const gy = y / p;
      const y0 = gy | 0;
      const ty = gy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const row = y * w;
      const yBase = y0 * gw;
      for (let x = 0; x < w; x++) {
        const gx = x / p;
        const x0 = gx | 0;
        const tx = gx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const i00 = yBase + x0;
        const v00 = g[i00];
        const v10 = g[i00 + 1];
        const v01 = g[i00 + gw];
        const v11 = g[i00 + gw + 1];
        const v0 = v00 + (v10 - v00) * sx;
        const v1 = v01 + (v11 - v01) * sx;
        dst[row + x] += (v0 + (v1 - v0) * sy) * amp;
      }
    }
    ampSum += amp;
    amp *= 0.5;
  }
  const inv = 1 / ampSum;
  for (let i = 0; i < dst.length; i++) dst[i] *= inv;
}

export function writeScaledNoise(
  dst: Float32Array,
  w: number,
  h: number,
  seed: number,
  min: number,
  max: number,
  period: number,
): void {
  writeFbm(dst, w, h, seed, period, 3);
  const span = max - min;
  for (let i = 0; i < dst.length; i++) dst[i] = min + span * dst[i];
}
