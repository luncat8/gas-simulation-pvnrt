/**
 * A whole run squeezed into a fixed number of columns. Each column keeps the minimum, maximum and
 * sum of `stride` consecutive samples. When all columns are used, neighbours merge and the stride
 * doubles: nothing scrolls away, old data only gets coarser, and an oscillation still shows as a
 * thick line, because minimum and maximum survive every merge.
 */
export class History {
  stride = 1; // samples per column
  length = 0; // columns in use
  readonly time: Float32Array; // simulated time of the newest sample in each column, s
  private readonly lo: Float32Array;
  private readonly hi: Float32Array;
  private readonly sum: Float64Array;
  private readonly count: Uint32Array;
  private filled = 0; // samples in the newest column

  constructor(
    readonly channels: number,
    readonly capacity = 512, // even, so that columns merge in pairs
  ) {
    this.time = new Float32Array(capacity);
    this.lo = new Float32Array(capacity * channels);
    this.hi = new Float32Array(capacity * channels);
    this.sum = new Float64Array(capacity * channels);
    this.count = new Uint32Array(capacity * channels);
  }

  clear() {
    this.stride = 1;
    this.length = this.filled = 0;
  }

  /** Forget one channel, e.g. when it starts to describe something else. */
  erase(channel: number) {
    for (let k = 0; k < this.length; k++) this.count[k * this.channels + channel] = 0;
  }

  /** One value per channel. NaN means no reading and leaves a gap. */
  push(time: number, sample: ArrayLike<number>) {
    if (this.length === 0 || this.filled === this.stride) this.open();
    const k = this.length - 1;
    this.time[k] = time;
    this.filled++;
    for (let c = 0; c < this.channels; c++) {
      const v = sample[c], j = k * this.channels + c;
      if (Number.isNaN(v)) continue;
      if (this.count[j] === 0) {
        this.lo[j] = this.hi[j] = v;
        this.sum[j] = 0;
      } else if (v < this.lo[j]) this.lo[j] = v;
      else if (v > this.hi[j]) this.hi[j] = v;
      this.sum[j] += v;
      this.count[j]++;
    }
  }

  /** NaN where the column has no reading. */
  min(channel: number, column: number) {
    const j = column * this.channels + channel;
    return this.count[j] ? this.lo[j] : NaN;
  }

  max(channel: number, column: number) {
    const j = column * this.channels + channel;
    return this.count[j] ? this.hi[j] : NaN;
  }

  mean(channel: number, column: number) {
    const j = column * this.channels + channel;
    return this.count[j] ? this.sum[j] / this.count[j] : NaN;
  }

  private open() {
    if (this.length === this.capacity) this.merge();
    const from = this.length++ * this.channels;
    this.count.fill(0, from, from + this.channels);
    this.filled = 0;
  }

  private merge() {
    const { channels, lo, hi, sum, count, time } = this;
    for (let k = 0; k < this.capacity / 2; k++) {
      for (let c = 0; c < channels; c++) {
        const to = k * channels + c, a = 2 * k * channels + c, b = a + channels;
        const na = count[a], nb = count[b];
        // Read both before writing: `to` can be the same slot as `a`.
        const min = na && nb ? Math.min(lo[a], lo[b]) : na ? lo[a] : lo[b];
        const max = na && nb ? Math.max(hi[a], hi[b]) : na ? hi[a] : hi[b];
        const total = (na ? sum[a] : 0) + (nb ? sum[b] : 0);
        lo[to] = min;
        hi[to] = max;
        sum[to] = total;
        count[to] = na + nb;
      }
      time[k] = time[2 * k + 1];
    }
    this.length = this.capacity / 2;
    this.stride *= 2;
  }
}
