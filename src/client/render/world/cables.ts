import type { LevelDef, MechDef } from '@shared/types';
import { signalNames, spark, type Actor, type Stage } from './actors';
import { SIGNAL_HOT } from './theme';

/** Point d'attache d'un mécanisme commandé. */
function anchor(m: MechDef): [number, number] | null {
  if (m.kind === 'mover') {
    let y = Infinity;
    for (let i = 1; i < m.shape.length; i += 2) y = Math.min(y, m.shape[i]);
    return [m.path[0][0], m.path[0][1] + y];
  }
  if (m.kind === 'rotor') return [m.x, m.y];
  if (m.kind === 'hazard') return [m.x + m.w / 2, m.dir === 'down' ? m.y + m.h : m.y];
  return null;
}
const expr = (m: MechDef) => (m.kind === 'mover' || m.kind === 'rotor' ? (m.drive.type === 'cycle' ? null : m.drive.signal) : m.kind === 'hazard' ? (m.disable ?? null) : null);

/** Câble entre une commande et ce qu'elle commande : il court sous l'arête du sol et s'illumine avec le signal. */
export class Cable implements Actor {
  private readonly p: number[] = [];
  private readonly at: number[] = [0];
  private readonly len: number;

  constructor(private readonly signal: string, from: [number, number], to: [number, number], s: Stage, lane: number) {
    const Z = -0.93 - lane * 0.012;
    // chaque commande a sa hauteur : deux câbles voisins ne se confondent pas
    const drop = 0.44 + lane * 0.14;
    const n = Math.max(2, Math.ceil(Math.abs(to[0] - from[0]) / 0.55));
    const ys: number[] = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const x = from[0] + (to[0] - from[0]) * t;
      const ref = from[1] + (to[1] - from[1]) * t;
      const g = s.ground.below(x, Math.max(ref, from[1]) + 0.6);
      ys.push(g > ref - 3 ? g - drop : NaN);
    }
    if (Number.isNaN(ys[0])) ys[0] = from[1] - drop;
    if (Number.isNaN(ys[n])) ys[n] = to[1] - 0.3;
    // au-dessus d'un trou, le câble pend entre les deux bords
    for (let k = 1; k < n; k++) {
      if (!Number.isNaN(ys[k])) continue;
      let e = k;
      while (Number.isNaN(ys[e])) e++;
      const a = ys[k - 1];
      const l = e - k + 1;
      for (let j = 0; k + j < e; j++) {
        const t = (j + 1) / l;
        ys[k + j] = a + (ys[e] - a) * t - 4 * t * (1 - t) * Math.min(1.6, l * 0.05);
      }
    }
    this.p.push(from[0], from[1] + 0.02, Z);
    for (let k = 0; k <= n; k++) this.p.push(from[0] + ((to[0] - from[0]) * k) / n, ys[k], Z);
    this.p.push(to[0], to[1], Z + 0.15);
    let l = 0;
    for (let i = 3; i < this.p.length; i += 3) this.at.push((l += Math.hypot(this.p[i] - this.p[i - 3], this.p[i + 1] - this.p[i - 2])));
    this.len = l;
  }
  static forLevel(level: LevelDef, s: Stage): Cable[] {
    const out: Cable[] = [];
    const src = level.mechs.filter((m) => m.kind === 'plate' || m.kind === 'dyno');
    for (const m of level.mechs) {
      const e = expr(m);
      const to = anchor(m);
      if (!e || !to) continue;
      for (const name of signalNames(e)) for (const p of src) if (p.signal === name) out.push(new Cable(name, [p.x, p.y], to, s, src.findIndex((q) => q.signal === name) % 4));
    }
    return out;
  }
  update(s: Stage): void {
    const v = s.cur.signals[this.signal] ?? 0;
    const c = s.bank.cell.cable;
    const p = this.p;
    const r = 0.2 + 0.36 * v;
    const g = 0.27 + 0.73 * v;
    const b = 0.24 + 0.4 * v;
    for (let i = 3; i < p.length; i += 3) {
      if (Math.max(p[i], p[i - 3]) < s.x0 || Math.min(p[i], p[i - 3]) > s.x1) continue;
      s.lines.line(p[i - 3], p[i - 2], p[i - 1], p[i], p[i + 1], p[i + 2], 0.085, c, r, g, b, 1, 0);
      if (v > 0.05) s.glows.line(p[i - 3], p[i - 2], p[i - 1] - 0.01, p[i], p[i + 1], p[i + 2] - 0.01, 0.5, s.bank.cell.cable, 0.18, 0.55, 0.26, 0.2 * v, 1);
    }
    if (v < 0.05) return;
    // impulsions qui filent vers la machine : on voit ce que la plaque commande
    const gap = 3.2;
    for (let d = (s.time * 9) % gap; d < this.len; d += gap) {
      let k = 1;
      while (k < this.at.length - 1 && this.at[k] < d) k++;
      const t = (d - this.at[k - 1]) / Math.max(1e-3, this.at[k] - this.at[k - 1]);
      const o = (k - 1) * 3;
      const x = p[o] + (p[o + 3] - p[o]) * t;
      if (x < s.x0 || x > s.x1) continue;
      spark(s.glows, s.bank, x, p[o + 1] + (p[o + 4] - p[o + 1]) * t, -0.96, 0.32, SIGNAL_HOT, 0.9 * v);
    }
  }
  destroy(): void {
    this.p.length = 0;
  }
}
