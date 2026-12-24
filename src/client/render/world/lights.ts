import type { Bank } from './bank';
import type { Quads, Scene } from './core';
import { MAX_LIGHTS } from './glsl';
import type { RGB } from './theme';

export interface Lamp {
  x: number;
  y: number;
  z: number;
  /** portée en mètres */
  r: number;
  col: RGB;
  /** intensité de l'éclairage du relief */
  i: number;
  /** 0..1 : allumage courant, piloté par les mécanismes */
  on: number;
  /** rayon du halo visible en mètres (0 = pas de halo), et sa profondeur (celle de l'ampoule dessinée) */
  halo: number;
  hz: number;
  /** 0 = fixe, 1 = flamme */
  flicker: number;
  phase: number;
  /** projecteur : direction unitaire du faisceau et cosinus de l'ouverture */
  dx: number;
  dy: number;
  cos: number;
  spot: boolean;
  /** longueur du cône de lumière dessiné dans l'air */
  beam: number;
}
export const lamp = (o: Partial<Lamp> & { x: number; y: number }): Lamp => ({
  z: -0.6, r: 7, col: [1, 0.7, 0.4], i: 1, on: 1, halo: 1.6, flicker: 0, phase: 0, dx: 0, dy: -1, cos: 0, spot: false, beam: 0, ...o, hz: o.hz ?? o.z ?? -0.6,
});

/** Toutes les lampes du niveau. Le nuanceur n'en reçoit que les plus utiles à la vue courante. */
export class Lights {
  readonly list: Lamp[] = [];
  /** réglage « secousses et flashs » coupé : les flammes éclairent sans vaciller */
  steady = false;
  private readonly pick: (Lamp | null)[] = new Array<Lamp | null>(MAX_LIGHTS).fill(null);
  private readonly score = new Float32Array(MAX_LIGHTS);

  add(l: Lamp): Lamp {
    this.list.push(l);
    return l;
  }
  level(l: Lamp, t: number): number {
    if (l.flicker <= 0 || this.steady) return l.on;
    const f = Math.sin(t * 13.1 + l.phase * 7) * 0.5 + Math.sin(t * 23.7 + l.phase * 3) * 0.3 + Math.sin(t * 5.3 + l.phase) * 0.4;
    return l.on * (1 - l.flicker * 0.16 * (1 + f));
  }
  select(scene: Scene, cx: number, cy: number, hw: number, hh: number, max: number, time: number): void {
    const n = Math.min(max, MAX_LIGHTS);
    this.score.fill(0);
    this.pick.fill(null);
    for (const l of this.list) {
      if (l.on < 0.02) continue;
      const ox = Math.max(0, Math.abs(l.x - cx) - hw);
      const oy = Math.max(0, Math.abs(l.y - cy) - hh);
      const d = Math.sqrt(ox * ox + oy * oy);
      if (d > l.r) continue;
      const near = 1 / (1 + (Math.abs(l.x - cx) + Math.abs(l.y - cy)) * 0.045);
      const s = l.i * l.on * l.r * (1 - d / l.r) * near;
      for (let k = 0; k < n; k++)
        if (s > this.score[k]) {
          for (let q = n - 1; q > k; q--) {
            this.score[q] = this.score[q - 1];
            this.pick[q] = this.pick[q - 1];
          }
          this.score[k] = s;
          this.pick[k] = l;
          break;
        }
    }
    const { uLP, uLC, uLD, uMisc } = scene.u;
    let c = 0;
    for (let k = 0; k < n; k++) {
      const l = this.pick[k];
      if (!l) break;
      // la dernière lampe retenue s'éteint en douceur : pas de saut quand une autre prend sa place
      const i = l.i * this.level(l, time) * (k === n - 1 ? Math.min(1, this.score[k]) : 1);
      const o = c++ * 4;
      uLP[o] = l.x;
      uLP[o + 1] = l.y;
      uLP[o + 2] = l.z;
      uLP[o + 3] = l.r;
      uLC[o] = l.col[0] * i;
      uLC[o + 1] = l.col[1] * i;
      uLC[o + 2] = l.col[2] * i;
      uLD[o] = l.dx;
      uLD[o + 1] = l.dy;
      uLD[o + 2] = l.cos;
      uLD[o + 3] = l.spot ? 1 : 0;
    }
    uMisc[0] = c;
  }
  /** halos et faisceaux additifs */
  halos(q: Quads, bank: Bank, x0: number, x1: number, y0: number, y1: number, time: number): void {
    const { glow, cone } = bank.cell;
    for (const l of this.list) {
      const k = this.level(l, time);
      if (k < 0.02 || l.x < x0 - l.beam - 4 || l.x > x1 + l.beam + 4 || l.y < y0 - 4 || l.y > y1 + l.beam + 4) continue;
      const [r, g, b] = l.col;
      if (l.halo > 0) {
        q.sprite(l.x, l.y, l.hz, l.halo, 0, 0, l.halo, glow, r, g, b, 0.75 * k, 1);
        q.sprite(l.x, l.y, l.hz, l.halo * 0.28, 0, 0, l.halo * 0.28, glow, 0.6 + r * 0.4, 0.6 + g * 0.4, 0.6 + b * 0.4, 0.9 * k, 1);
      }
      if (l.beam > 0) {
        const h = l.beam / 2;
        const w = l.beam * 0.55;
        q.sprite(l.x + l.dx * h, l.y + l.dy * h, l.hz, l.dx * h, l.dy * h, -l.dy * w, l.dx * w, cone, r, g, b, 0.3 * k * Math.min(1.4, l.i), 1);
      }
    }
  }
}
