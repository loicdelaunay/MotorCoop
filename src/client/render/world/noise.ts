/** Hasard reproductible : un même niveau a toujours le même aspect. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hashText = (t: string): number => {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
  return h >>> 0;
};

export const FIELD = 512;
/** Bruit fractal raccordable FIELD × FIELD, étalé sur 0..1. */
export function fbm(freq: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(FIELD * FIELD);
  const r = rng(seed);
  let amp = 1;
  for (let o = 0; o < octaves; o++, freq *= 2, amp *= 0.52) {
    if (freq > FIELD) break;
    const g = new Float32Array(freq * freq);
    for (let i = 0; i < g.length; i++) g[i] = r();
    const step = FIELD / freq;
    for (let y = 0; y < FIELD; y++) {
      const fy = y / step;
      const iy = Math.floor(fy);
      let ty = fy - iy;
      ty = ty * ty * (3 - 2 * ty);
      const r0 = (iy % freq) * freq;
      const r1 = ((iy + 1) % freq) * freq;
      for (let x = 0; x < FIELD; x++) {
        const fx = x / step;
        const ix = Math.floor(fx);
        let tx = fx - ix;
        tx = tx * tx * (3 - 2 * tx);
        const a = ix % freq;
        const b = (ix + 1) % freq;
        const p = g[r0 + a] + (g[r0 + b] - g[r0 + a]) * tx;
        const q = g[r1 + a] + (g[r1 + b] - g[r1 + a]) * tx;
        out[y * FIELD + x] += (p + (q - p) * ty) * amp;
      }
    }
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of out) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const k = 1 / (hi - lo);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) * k;
  return out;
}

/** Trois champs suffisent à toutes les matières : ils sont relus à d'autres échelles et décalages. */
export class Fields {
  readonly soft = fbm(4, 6, 11);
  readonly mid = fbm(10, 5, 23);
  readonly fine = fbm(64, 3, 37);
  /** lecture au plus proche, avec répétition */
  at(f: Float32Array, x: number, y: number): number {
    return f[((y | 0) & (FIELD - 1)) * FIELD + ((x | 0) & (FIELD - 1))];
  }
  /** lecture étirée et interpolée ; la coordonnée est repliée en miroir pour rester raccordable */
  stretch(f: Float32Array, x: number, y: number, kx: number, ky: number, ox = 0, oy = 0): number {
    const mx = (Number.isInteger(kx) ? x * kx : Math.abs((x & (FIELD - 1)) - FIELD / 2) * kx) + ox;
    const my = (Number.isInteger(ky) ? y * ky : Math.abs((y & (FIELD - 1)) - FIELD / 2) * ky) + oy;
    const ix = Math.floor(mx);
    const iy = Math.floor(my);
    const tx = mx - ix;
    const ty = my - iy;
    const a = this.at(f, ix, iy) * (1 - tx) + this.at(f, ix + 1, iy) * tx;
    if (ty === 0) return a;
    return a * (1 - ty) + (this.at(f, ix, iy + 1) * (1 - tx) + this.at(f, ix + 1, iy + 1) * tx) * ty;
  }
}

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return [c, c.getContext('2d')!];
}
