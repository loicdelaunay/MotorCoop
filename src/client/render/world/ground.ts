import type { Skin, SolidDef } from '@shared/types';

/** pas de calcul d'une trajectoire de chute (s) */
const STEP = 1 / 30;

/** Index des solides fixes : « quel est le sol sous ce point ? », pour les ombres, étais, câbles, étincelles et le décor. */
export class Ground {
  private readonly buckets = new Map<number, number[]>();
  private readonly boxes: { x0: number; x1: number; y0: number; y1: number; p: number[]; skin: Skin }[] = [];

  constructor(solids: readonly SolidDef[]) {
    for (const s of solids) {
      if (s.ghost) continue;
      const p = s.pts;
      const n = p.length / 2;
      const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, p, skin: s.skin };
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const x = p[i * 2];
        const y = p[i * 2 + 1];
        b.x0 = Math.min(b.x0, x);
        b.x1 = Math.max(b.x1, x);
        b.y0 = Math.min(b.y0, y);
        b.y1 = Math.max(b.y1, y);
        const ax = Math.min(p[j * 2], x);
        const bx = Math.max(p[j * 2], x);
        if (bx - ax < 1e-4) continue;
        for (let k = Math.floor(ax); k <= Math.floor(bx); k++) {
          let l = this.buckets.get(k);
          if (!l) this.buckets.set(k, (l = []));
          if (p[j * 2] < x) l.push(p[j * 2], p[j * 2 + 1], x, y);
          else l.push(x, y, p[j * 2], p[j * 2 + 1]);
        }
      }
      this.boxes.push(b);
    }
  }
  /** altitude de la première surface sous (x, y), ou -Infinity au-dessus du vide */
  below(x: number, y: number): number {
    const l = this.buckets.get(Math.floor(x));
    let best = -Infinity;
    if (l)
      for (let i = 0; i < l.length; i += 4) {
        if (x < l[i] || x > l[i + 2]) continue;
        const h = l[i + 1] + ((l[i + 3] - l[i + 1]) * (x - l[i])) / (l[i + 2] - l[i]);
        if (h <= y && h > best) best = h;
      }
    return best;
  }
  /** surface la plus haute en x */
  top(x: number): number {
    return this.below(x, Infinity);
  }
  /** altitude du sol que rencontrera un corps en chute libre lancé de (x, y), ou -Infinity s'il ne touche rien d'ici `ahead` secondes */
  landing(x: number, y: number, vx: number, vy: number, g: number, ahead: number): number {
    // les roues touchent quand le châssis est encore à 0,6 m du sol
    let from = y - 0.6;
    for (let t = STEP; t <= ahead; t += STEP) {
      const to = y - 0.6 + vy * t - (g * t * t) / 2;
      if (to < from) {
        const h = this.below(x + vx * t, from);
        if (h >= to) return h;
      }
      from = to;
    }
    return -Infinity;
  }
  /** matière du solide qui contient ce point */
  skinAt(x: number, y: number): Skin | null {
    return this.at(x, y)?.skin ?? null;
  }
  inside(x: number, y: number, skip?: number[]): boolean {
    return this.at(x, y, skip) !== null;
  }
  private at(x: number, y: number, skip?: number[]): { skin: Skin } | null {
    for (const b of this.boxes) {
      if (b.p === skip || x <= b.x0 || x >= b.x1 || y <= b.y0 || y >= b.y1) continue;
      let c = false;
      const p = b.p;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
        if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c;
      if (c) return b;
    }
    return null;
  }
  /** part de ciel visible depuis un point d'une face : 1 à découvert, ~0,4 dans un recoin */
  occlusion(x: number, y: number, nx: number, ny: number): number {
    let hit = 0;
    for (const [t, d, w] of SAMPLES) if (this.inside(x + nx * d - ny * t, y + ny * d + nx * t)) hit += w;
    return Math.max(0.3, 1 - hit);
  }
}
/** écart le long de la face, distance devant elle, poids */
const SAMPLES: [number, number, number][] = [
  [0, 0.12, 0.34],
  [-0.3, 0.15, 0.17],
  [0.3, 0.15, 0.17],
  [-0.65, 0.4, 0.1],
  [0.65, 0.4, 0.1],
  [0, 1, 0.12],
  [0, 2.2, 0.08],
];
