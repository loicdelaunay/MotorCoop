import { Container } from 'pixi.js';
import type { LevelDef, WorldId } from '@shared/types';
import type { Bank } from './bank';
import type { View } from './camera';
import { Quads, type Cell, type Scene } from './core';
import { rgb, type Theme } from './theme';

/** parallaxe : part du déplacement de la caméra transmise à chaque bande */
const LAYERS = [
  { key: 'far', px: 0.055, py: 0.035, base: -0.045 },
  { key: 'mid', px: 0.15, py: 0.085, base: 0.0 },
  { key: 'near', px: 0.36, py: 0.2, base: 0.055 },
] as const;
/** hauteur des bandes, en part de l'écran : les images sont cadrées au plus près de leur sujet, pas les dessins de secours */
const DRAWN = [0.46, 0.6, 0.36];
const PAINTED: Record<WorldId, number[]> = { docks: [0.44, 0.48, 0.28], foundry: [0.58, 0.64, 0.36], skyline: [0.44, 0.56, 0.34] };

/** Ciel, trois bandes en parallaxe et la brume qui les sépare ; en pixels écran, derrière le monde. */
export class Backdrop {
  readonly view = new Container();
  private readonly sky: Quads;
  private readonly strips: Quads[];
  private readonly hazes: Quads[];
  private readonly mist: Quads;
  private readonly fill: Quads;
  private readonly skyAspect: number;
  private readonly aspects: number[];
  private readonly heights: number[];
  private readonly hz: [number, number, number];
  private readonly ab: [number, number, number];
  private readonly refY: number;
  /** ligne d'eau, en pixels depuis le haut de la vue : le plan liquide s'arrête au pied du dernier plan */
  shore = 0;

  constructor(scene: Scene, private readonly bank: Bank, level: LevelDef, private readonly theme: Theme) {
    const w = level.world;
    const grad = bank.custom('haze', 4, 256, (g) => {
      const q = g.createLinearGradient(0, 0, 0, 256);
      for (const [t, a] of [[0, 0], [0.35, 0.12], [0.62, 0.45], [0.86, 0.95], [1, 1]]) q.addColorStop(t, `rgba(255,255,255,${a})`);
      g.fillStyle = q;
      g.fillRect(0, 0, 4, 256);
    });
    const sky = bank.sky(w);
    this.skyAspect = sky.width / sky.height;
    this.sky = new Quads(scene, sky, 2, false);
    this.fill = new Quads(scene, bank.fx, 2, false);
    this.mist = new Quads(scene, bank.mist(), 4, false);
    const tex = LAYERS.map((l) => bank.strip(w, l.key));
    this.aspects = tex.map((t) => t.width / t.height);
    this.heights = LAYERS.map((l, i) => (bank.hasImage(`bg/${w}-${l.key}`) ? PAINTED[w] : DRAWN)[i]);
    this.strips = tex.map((t) => new Quads(scene, t, 1, false));
    this.hazes = LAYERS.map(() => new Quads(scene, grad, 2, false));
    this.hz = rgb(theme.haze);
    this.ab = rgb(theme.abyss);
    // altitude de référence de l'horizon : la piste au départ
    this.refY = level.spawn[1] + 1.5;
    this.view.addChild(this.sky.mesh, this.strips[0].mesh, this.hazes[0].mesh, this.strips[1].mesh, this.hazes[1].mesh, this.mist.mesh, this.fill.mesh, this.strips[2].mesh, this.hazes[2].mesh);
  }

  /** recalcule les rectangles pour une vue ; flash = éclair 0..1 */
  update(v: View, time: number, flash: number, quality: 'low' | 'medium' | 'high'): void {
    const W = v.sw;
    const H = v.sh;
    const u = H / 11;
    const dy = (v.y - this.refY) * u;
    const zoom = v.ppm / u;
    const base0 = H * 0.655;
    // position à l'écran du point de fuite : c'est autour de lui que défile la parallaxe
    const cx = W / 2 + (v.ex - v.x) * v.ppm;
    const rect = (q: Quads, x: number, y: number, w: number, h: number, c: Cell, r: number, g: number, b: number, a: number, add = 0) => q.sprite(x + w / 2, y + h / 2, 0, w / 2, 0, 0, -h / 2, c, r, g, b, a, add);

    // ciel : couvre l'écran, son horizon (80 % de l'image) posé derrière la bande lointaine
    const line = base0 + H * LAYERS[0].base + Math.max(-0.12 * H, Math.min(0.3 * H, dy * 0.03));
    const sh = Math.max((line / 0.8) * 1.02, (v.fw * 1.12) / this.skyAspect, H * 0.9);
    const sw = sh * this.skyAspect;
    const pan = Math.max(-1, Math.min(1, v.ex * 0.0022 - 0.4)) * ((sw - v.fw) / 2);
    const l = 1 + flash * 0.9;
    this.sky.begin();
    rect(this.sky, cx - sw / 2 - pan, line - sh * 0.8, sw, sh, [0, 0, 1, 1], 1, 1, 1, 1);
    if (flash > 0.01) rect(this.sky, cx - sw / 2 - pan, line - sh * 0.8, sw, sh, [0, 0, 1, 1], l - 1, l - 1, l - 1, 1, 1);
    this.sky.end();

    const [hr, hg, hb] = this.hz;
    const [ar, ag, ab] = this.ab;
    this.fill.begin();
    LAYERS.forEach((L, i) => {
      const z = 1 + (zoom - 1) * L.px * 0.8;
      const h = H * this.heights[i] * z;
      const w = h * this.aspects[i];
      const y = base0 + H * L.base + Math.max(-0.5 * H, Math.min(0.75 * H, dy * L.py));
      // répétition en miroir : la période couvre deux fois l'image
      const u0 = (v.ex * u * L.px * z - cx) / w + i * 0.37;
      const q = this.strips[i];
      q.begin();
      rect(q, 0, y - h, W, h, [u0, 0, u0 + W / w, 1], 1, 1, 1, 1);
      q.end();
      const hz = this.hazes[i];
      hz.begin();
      const a = this.theme.hazeAlpha * [1, 0.85, 0.3][i];
      rect(hz, 0, y - H * 0.42, W, H * 0.42, [0, 0, 1, 1], hr, hg, hb, a);
      if (i === 2) {
        this.shore = y;
        // le vide s'assombrit vers le bas : il a une profondeur, même quand rien n'y brille
        const top = this.shore - H * 0.05;
        if (top < H) rect(hz, 0, top, W, H - top, [0, 0, 1, 1], ar, ag, ab, 0.9);
      }
      hz.end();
      if (i === 1) {
        // sous l'horizon : un fond plein, que la brume du monde viendra fondre
        rect(this.fill, 0, y - 1, W, Math.max(2, H - y + 2), this.bank.cell.white, hr * 0.5 + ar * 0.5, hg * 0.5 + ag * 0.5, hb * 0.5 + ab * 0.5, 1);
        this.mist.begin();
        if (quality !== 'low')
          for (let k = 0; k < 2; k++) {
            const mh = H * (0.3 + k * 0.12);
            const mw = mh * 5;
            const m0 = (v.ex * u * (0.2 + k * 0.1) - cx) / mw + time * (0.006 + k * 0.005) + k * 0.4;
            rect(this.mist, 0, y - mh * 0.72 + k * H * 0.05, W, mh, [m0, 0, m0 + W / mw, 1], hr * 1.15, hg * 1.15, hb * 1.15, 0.34);
          }
        this.mist.end();
      }
    });
    this.fill.end();
  }
  destroy(): void {
    for (const q of [this.sky, this.fill, this.mist, ...this.strips, ...this.hazes]) q.destroy();
    this.view.destroy();
  }
}
