import type { CheckpointDef, LevelDef } from '@shared/types';
import { register, t } from '../../i18n';
import { smoothTo, spark, type Actor, type Stage } from './actors';
import { Body, frame, Geo, LIT } from './core';
import { lamp, type Lamp } from './lights';
import { Mold, type Rig } from './mold';
import { strut } from './shapes';
import { mixHex, PLAYER_COLORS, SIGNAL, SIGNAL_HOT } from './theme';

register({ fr: { 'render.finish': 'Arrivée' }, en: { 'render.finish': 'Finish' } });

const POST = 0x98a4a9;
/** couleur vive d'un pilote pour ses ampoules */
const HOT = PLAYER_COLORS.map((c) => mixHex(c, 0xffffff, 0.25));

/** Portique de checkpoint : un voyant par pilote ; tout passe au vert quand le passage est acquis. */
class Checkpoint implements Actor {
  private readonly rig: Rig;
  private readonly tubes: Rig;
  private readonly plate: Body;
  private readonly glow: Lamp;
  private readonly y: number;
  private ok = 0;
  private readonly seen: number[];
  private pulse = 0;

  constructor(s: Stage, private readonly c: CheckpointDef, private readonly index: number, private readonly players: number) {
    const g0 = s.ground.below(c.x, c.y + 1.2);
    const y = Number.isFinite(g0) ? Math.max(g0, c.y - 1.5) : c.y;
    this.y = y;
    this.seen = new Array<number>(players).fill(0);
    const m = new Mold();
    const g = m.geo('metal');
    const zb = 1.22;
    // montant au fond, potence qui avance au-dessus de la piste et porte la boîte à voyants
    ibeamPost(m, c.x, y, 3.6, zb);
    g.box(frame(c.x, y), -0.34, 0, zb - 0.3, 0.34, 0.12, zb + 0.3, POST, 1.5);
    g.box(frame(c.x, y), -0.09, 3.5, -0.35, 0.09, 3.68, zb, POST, 1.5);
    const w = 0.34 * players + 0.14;
    g.box(frame(c.x, y), -w - 0.07, 3.16, -0.62, w + 0.07, 3.98, -0.2, 0x49555b, 1.5);
    g.box(frame(c.x, y), -w - 0.13, 3.98, -0.74, w + 0.13, 4.05, -0.14, POST, 1.5);
    for (let k = 0; k < players; k++) {
      const x = c.x + (k - (players - 1) / 2) * 0.68;
      m.geo('plain').disc(x, y + 3.57, -0.63, 0, 0.27, 0x0b0f11, 1, { kind: LIT, seg: 24 });
      g.disc(x, y + 3.57, -0.64, 0.255, 0.3, 0x7d888d, 1, { seg: 24, bevel: 0.4 });
    }
    // plaque numérotée au pochoir, suspendue sous la boîte
    g.box(frame(c.x, y), -0.4, 2.42, -0.5, 0.4, 3.12, -0.44, 0x8d989c, 1.5);
    const no = String(index + 1);
    const tex = s.bank.custom(`cp:${no}`, 160, 140, (q) => {
      q.fillStyle = '#e9e4d3';
      q.fillRect(0, 0, 160, 140);
      q.strokeStyle = '#1b262c';
      q.lineWidth = 7;
      q.strokeRect(8, 8, 144, 124);
      q.fillStyle = '#1b262c';
      q.font = '900 122px "Big Shoulders Stencil", sans-serif';
      q.textAlign = 'center';
      q.textBaseline = 'middle';
      q.fillText(no, 80, 77);
    });
    const card = new Geo();
    card.card(c.x - 0.38, y + 2.44, 0.76, 0.66, -0.51, [0, 0, 1, 1], 0xffffff, { glow: 1 });
    this.plate = new Body(s.scene, card, tex, { relief: 0, gloss: 0.1 }, true);
    s.cards.addChild(this.plate.mesh);
    this.rig = m.cast(s.scene, s.bank).addTo(s.solids);
    const q = new Mold();
    // tube lumineux le long du montant et seuil au sol, visibles de loin
    q.geo('plain').box(frame(c.x, y), -0.055, 0.25, zb - 0.17, 0.055, 3.45, zb - 0.14, 0xffffff, 1, { kind: LIT });
    q.geo('plain').box(frame(c.x, y), -w - 0.09, 3.985, -0.75, w + 0.09, 4.035, -0.745, 0xffffff, 1, { kind: LIT });
    q.geo('plain').box(frame(c.x, y), -0.045, 0.006, -0.7, 0.045, 0.02, zb - 0.3, 0xffffff, 1, { kind: LIT });
    this.tubes = q.cast(s.scene, s.bank).addTo(s.solids);
    this.glow = s.lights.add(lamp({ x: c.x, y: y + 2.9, z: -0.4, r: 6.5, col: [0.9, 0.92, 0.9], i: 0.55, halo: 0, on: 1 }));
  }
  /** éclat bref au passage */
  flash(): void {
    this.pulse = 1;
  }
  update(s: Stage): void {
    const { c, y } = this;
    this.rig.cull(s.x0, s.x1, s.y0, s.y1);
    this.tubes.cull(s.x0, s.x1, s.y0, s.y1);
    const v = s.cur;
    const coop = s.level.kind !== 'race' && v.bikes.length > 1;
    const all = coop ? v.teamCheckpoint >= this.index : v.bikes.every((b) => b.checkpoint >= this.index || b.status === 'finished');
    this.ok = smoothTo(this.ok, all ? 1 : 0, 8, s.dt);
    this.pulse = Math.max(0, this.pulse - s.dt * 1.6);
    const next = !all && (coop ? v.teamCheckpoint : Math.max(...v.bikes.map((b) => b.checkpoint))) === this.index - 1;
    const wait = next ? 0.86 + 0.14 * Math.sin(s.time * 3) : 0.5;
    const k = Math.min(1.6, (this.ok > 0.5 ? 1 : wait) + this.pulse);
    for (const b of this.tubes.bodies) b.setTint(this.ok > 0.5 ? SIGNAL_HOT : 0xe4ebe6, k);
    const g = this.glow;
    g.col = this.ok > 0.5 ? [0.36, 1, 0.48] : [0.86, 0.92, 0.9];
    g.on = this.ok > 0.5 ? 1 : wait;
    g.i = 0.8 + this.pulse * 2;
    this.plate.cull(s.x0, s.x1, s.y0, s.y1);
    this.plate.setGlow(this.ok > 0.5 ? SIGNAL_HOT : 0xfff2d8, (this.ok > 0.5 ? 0.3 : 0.12 + 0.1 * wait) + this.pulse * 0.4);
    if (c.x < s.x0 - 4 || c.x > s.x1 + 4) return;
    const { bank } = s;
    s.glows.sprite(c.x, y + 1.8, 1.05, 0.55, 0, 0, 2.3, bank.cell.glow, g.col[0], g.col[1], g.col[2], 0.3 * k, 1);
    for (let i = 0; i < this.players; i++) {
      const b = v.bikes[i];
      const passed = !!b && (b.checkpoint >= this.index || b.status === 'finished');
      this.seen[i] = smoothTo(this.seen[i], passed ? 1 : 0, 12, s.dt);
      const x = c.x + (i - (this.players - 1) / 2) * 0.68;
      const hex = this.ok > 0.5 ? SIGNAL_HOT : HOT[i];
      const e = Math.max(this.seen[i], this.ok, next ? 0.46 + 0.14 * Math.sin(s.time * 3) : 0.34);
      const r = 0.24;
      s.over.sprite(x, y + 3.57, -0.65, r, 0, 0, r, bank.cell.glow, ((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, e, 0.4);
      spark(s.over, bank, x, y + 3.57, -0.65, 0.95, hex, 0.55 * e + 0.5 * this.pulse);
      spark(s.over, bank, x, y + 3.57, -0.65, 0.3, 0xffffff, 0.55 * this.seen[i]);
    }
  }
  destroy(): void {
    this.rig.destroy();
    this.tubes.destroy();
    this.plate.destroy();
  }
}
function ibeamPost(m: Mold, x: number, y: number, h: number, z: number): void {
  const g = m.geo('metal');
  g.box(frame(x, y), -0.14, 0, z - 0.14, -0.1, h, z + 0.14, POST, 1.5);
  g.box(frame(x, y), 0.1, 0, z - 0.14, 0.14, h, z + 0.14, POST, 1.5);
  g.box(frame(x, y), -0.1, 0, z - 0.02, 0.1, h, z + 0.02, 0x5c686e, 1.5);
}

/** Portique d'arrivée : treillis, damier et enseigne au pochoir, un voyant par pilote. */
class Finish implements Actor {
  private readonly rig: Rig;
  private readonly tubes: Rig;
  private readonly sign: Body;
  private readonly glow: Lamp;
  private readonly x: number;
  private readonly y: number;
  private readonly top: number;
  private party = 0;
  constructor(s: Stage, level: LevelDef, private readonly players: number) {
    const f = level.finish;
    const x0 = f.x + 0.4;
    const x1 = f.x + Math.max(4, f.w) - 0.4;
    const cx = (x0 + x1) / 2;
    const at = [x0, cx, x1].map((x) => s.ground.below(x, f.y + f.h)).filter(Number.isFinite);
    const y = at.length ? Math.max(...at) : f.y;
    this.x = cx;
    this.y = y;
    const top = y + 5.1;
    this.top = top;
    const m = new Mold();
    const g = m.geo('metal');
    const z = 1.35;
    for (const x of [x0, x1]) {
      const b = s.ground.below(x, f.y + f.h);
      const y0 = Number.isFinite(b) ? b : y;
      for (const d of [-0.24, 0.24]) strut(g, x + d, y0, x + d, top + 0.5, z, 0.07, 0x7f8b90);
      for (let k = 0; k < 9; k++) {
        const a = y0 + ((top - y0) * k) / 9;
        const e = y0 + ((top - y0) * (k + 1)) / 9;
        strut(g, x + (k % 2 ? 0.24 : -0.24), a, x + (k % 2 ? -0.24 : 0.24), e, z + 0.02, 0.035, 0x66727a);
      }
      g.box(frame(x, y0), -0.45, 0, z - 0.4, 0.45, 0.16, z + 0.4, 0x4d5960, 1.5);
    }
    for (const h of [0, 0.62]) strut(g, x0 - 0.3, top + h, x1 + 0.3, top + h, z, 0.075, 0x7f8b90);
    // damier peint sur le bandeau, et au sol sur la ligne
    const pl = m.geo('plain');
    const n = Math.round((x1 - x0 + 0.6) / 0.31);
    const w = (x1 - x0 + 0.6) / n;
    for (let k = 0; k < n; k++) for (let r = 0; r < 2; r++) pl.box(frame(x0 - 0.3 + k * w, top - 0.02 + r * 0.31), 0, 0, z - 0.14, w, 0.31, z - 0.1, (k + r) % 2 ? 0xe9e6da : 0x15191c, 1.4);
    for (let k = 0; k < 7; k++) for (let r = 0; r < 2; r++) pl.box(frame(cx - 0.3 + r * 0.3, y), 0, 0.004, -0.8 + k * 0.29, 0.3, 0.012, -0.8 + (k + 1) * 0.29, (k + r) % 2 ? 0xe9e6da : 0x15191c, 1.4, { noFront: true });
    // boîte à voyants, comme aux checkpoints
    const bw = 0.34 * players + 0.14;
    g.box(frame(cx, top + 0.72), -bw, 1.02, z - 0.35, bw, 1.72, z, 0x2a3338, 1.5);
    for (let k = 0; k < players; k++) {
      const x = cx + (k - (players - 1) / 2) * 0.68;
      pl.disc(x, top + 2.09, z - 0.36, 0, 0.25, 0x0b0f11, 1, { kind: LIT, seg: 24 });
      g.disc(x, top + 2.09, z - 0.37, 0.24, 0.29, 0x7d888d, 1, { seg: 24, bevel: 0.4 });
    }
    this.rig = m.cast(s.scene, s.bank).addTo(s.solids);
    const label = t('render.finish').toUpperCase();
    const tex = s.bank.custom(`finish:${label}`, 640, 144, (q) => {
      q.fillStyle = '#9c3a28';
      q.fillRect(0, 0, 640, 144);
      q.fillStyle = 'rgba(0,0,0,.18)';
      for (let k = 0; k < 40; k++) q.fillRect(k * 16, 0, 6, 144);
      q.strokeStyle = 'rgba(236,230,212,.55)';
      q.lineWidth = 5;
      q.strokeRect(9, 9, 622, 126);
      q.fillStyle = '#efe9da';
      q.font = '900 112px "Big Shoulders Stencil", sans-serif';
      q.textAlign = 'center';
      q.textBaseline = 'middle';
      q.fillText(label, 320, 79);
    });
    const c = new Geo();
    const sw = Math.min(x1 - x0, 4.6);
    c.card(cx - sw / 2, top + 0.7, sw, (sw * 144) / 640, z - 0.16, [0, 0, 1, 1], 0xffffff, { glow: 1 });
    this.sign = new Body(s.scene, c, tex, { relief: 0, gloss: 0.1 }, true);
    s.cards.addChild(this.sign.mesh);
    const q = new Mold();
    for (const x of [x0, x1]) q.geo('plain').box(frame(x, y), -0.045, 0.3, z - 0.12, 0.045, top - y, z - 0.09, 0xffffff, 1, { kind: LIT });
    this.tubes = q.cast(s.scene, s.bank).addTo(s.solids);
    this.glow = s.lights.add(lamp({ x: cx, y: top - 0.5, z: -0.5, r: 11, col: [1, 0.94, 0.82], i: 1.5, halo: 0 }));
  }
  update(s: Stage): void {
    this.rig.cull(s.x0, s.x1, s.y0, s.y1);
    this.tubes.cull(s.x0, s.x1, s.y0, s.y1);
    this.sign.cull(s.x0, s.x1, s.y0 - 4, s.y1 + 4);
    const v = s.cur;
    const done = v.bikes.every((b) => b.status === 'finished');
    this.party = smoothTo(this.party, done ? 1 : 0, 6, s.dt);
    for (const b of this.tubes.bodies) b.setTint(mixHex(0xf1eee2, SIGNAL_HOT, this.party), 0.85 + 0.15 * Math.sin(s.time * 3));
    this.sign.setGlow(0xffb080, 0.07 + 0.03 * Math.sin(s.time * 2));
    this.glow.col = this.party > 0.5 ? [0.45, 1, 0.55] : [1, 0.94, 0.82];
    if (this.x < s.x0 - 8 || this.x > s.x1 + 8) return;
    for (let i = 0; i < this.players; i++) {
      const on = v.bikes[i]?.status === 'finished';
      const hex = this.party > 0.5 ? SIGNAL_HOT : HOT[i];
      const x = this.x + (i - (this.players - 1) / 2) * 0.68;
      spark(s.glows, s.bank, x, this.top + 2.09, 0.95, on ? 1 : 0.5, hex, on ? 0.95 : 0.3);
      spark(s.glows, s.bank, x, this.top + 2.09, 0.95, 0.26, hex, on ? 1 : 0.25);
    }
  }
  /** pluie de boulons et d'écrous : on est sur un chantier, pas à un mariage */
  confetti(s: Stage): void {
    const c = [0xf2b91d, 0x3fa7d6, SIGNAL, 0xe6dfcf, 0xb9c3c8, 0xb8622b];
    for (let i = 0; i < 130; i++) {
      const side = i % 2 ? 1 : -1;
      s.front.emit({
        x: this.x + side * 2.6 + (Math.random() - 0.5), y: this.y + 0.6 + Math.random() * 1.2, z: -0.4 + Math.random() * 0.9,
        vx: -side * (0.6 + Math.random() * 4.5), vy: 8 + Math.random() * 7, life: 2.4 + Math.random() * 1.8, size: 0.1 + Math.random() * 0.08,
        cell: Math.random() < 0.55 ? 'nut' : 'bolt', color: c[Math.floor(Math.random() * c.length)], gravity: 11, drag: 0.35, spin: (Math.random() - 0.5) * 22, bounce: 0.38,
      });
    }
    for (let i = 0; i < 40; i++) s.front.emit({ x: this.x + (Math.random() - 0.5) * 5, y: this.top, z: 0, vx: (Math.random() - 0.5) * 7, vy: Math.random() * 5, life: 1, size: 0.04, cell: 'streak', color: 0xbfffc8, add: 1, gravity: 9, stretch: 0.1, bounce: 0.3 });
  }
  destroy(): void {
    this.rig.destroy();
    this.tubes.destroy();
    this.sign.destroy();
  }
}

export interface Gates {
  checkpoints: Checkpoint[];
  finish: Finish;
}
export const buildGates = (level: LevelDef, s: Stage, players: number): Gates => ({
  checkpoints: level.checkpoints.map((c, i) => new Checkpoint(s, c, i, players)),
  finish: new Finish(s, level, players),
});
export type { Checkpoint, Finish };
