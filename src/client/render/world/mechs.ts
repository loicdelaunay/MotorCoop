import type { BalanceDef, BridgeDef, DynoDef, HazardDef, LevelDef, MechDef, MechView, MoverDef, PendulumDef, PlateDef, RotorDef, SeesawDef, Vec } from '@shared/types';
import { evalSignal, smoothTo, spark, type Actor, type Stage } from './actors';
import { Cable } from './cables';
import { frame, LIT, Panel, ROUND, type Geo } from './core';
import { lamp, type Lamp } from './lights';
import { Mold, type Rig } from './mold';
import { disc, extrude, ibeam, solid, strut } from './shapes';
import { DANGER, DANGER_HOT, mixHex, PLAYER_COLORS, SIGNAL, SIGNAL_HOT, SKIN_LOOK } from './theme';

const STEEL = 0xd2dadc;
const DARK = 0x8e999e;

/** Base commune : maillages, élagage, libération. */
abstract class Machine implements Actor {
  protected readonly fixed: Rig;
  protected readonly rigs: Rig[] = [];
  protected readonly lamps: Lamp[] = [];
  constructor(protected readonly s: Stage, protected readonly view: MechView, base: Mold) {
    this.fixed = this.cast(base);
  }
  protected cast(m: Mold): Rig {
    const r = m.cast(this.s.scene, this.s.bank).addTo(this.s.solids);
    this.rigs.push(r);
    return r;
  }
  protected light(l: Lamp): Lamp {
    this.lamps.push(l);
    return this.s.lights.add(l);
  }
  update(s: Stage): void {
    this.move(s);
    for (const r of this.rigs) r.cull(s.x0, s.x1, s.y0, s.y1);
  }
  protected abstract move(s: Stage): void;
  destroy(): void {
    for (const r of this.rigs) r.destroy();
  }
}
/** visible dans la vue ? (évite de remplir les tampons d'effets hors champ) */
const seen = (s: Stage, x: number, y: number, r: number) => x + r > s.x0 && x - r < s.x1 && y + r > s.y0 && y - r < s.y1;

/** pied jusqu'au sol, ou jusque dans la brume au-dessus du vide */
function leg(g: Geo, s: Stage, x: number, y: number, z: number, r: number, color: number): number {
  const at = s.ground.below(x, y - 0.05);
  const y0 = Number.isFinite(at) ? at : s.level.killY - 7;
  strut(g, x, y0, x, y, z, r, color, 0.95, y - y0, 0);
  if (Number.isFinite(at)) g.box(frame(x, y0), -r * 2.4, 0, z - r * 2.4, r * 2.4, 0.07, z + r * 2.4, color, 1.5);
  return y0;
}
/** bande lumineuse, posée par-dessus un volume : teinte pilotée par setTint */
const strip = (m: Mold, x0: number, y0: number, x1: number, y1: number, z: number): void =>
  m.geo('plain').box(frame(), x0, y0, z - 0.012, x1, y1, z, 0xffffff, 1, { kind: LIT });

// ───────────────────────── plaque de pression ─────────────────────────
class Plate extends Machine {
  private readonly pad: Rig;
  private readonly led: Rig;
  private readonly on: Lamp;
  private readonly px: number;
  private readonly py: number;
  private readonly bulbs: number;
  private lit = 0;
  constructor(s: Stage, v: MechView, private readonly d: PlateDef) {
    const base = new Mold();
    const f = frame(d.x, d.y, d.angle ?? 0);
    const hw = d.w / 2;
    const g = base.geo('metal');
    g.box(f, -hw - 0.14, -0.1, -0.9, hw + 0.14, 0.025, -0.62, DARK, 1.5);
    g.box(f, -hw - 0.14, -0.1, 0.62, hw + 0.14, 0.025, 0.74, DARK, 1.5);
    for (const u of [-1, 1]) g.box(f, u > 0 ? hw : -hw - 0.14, -0.1, -0.9, u > 0 ? hw + 0.14 : -hw, 0.025, 0.74, DARK, 1.5);
    // potelet à voyants : une ampoule par moto attendue
    const n = d.weight ?? 1;
    const px = d.x - hw - 0.42;
    const y = s.ground.below(px, d.y + 0.8);
    const y0 = Number.isFinite(y) && d.y - y < 1.5 ? y : d.y;
    strut(g, px, y0, px, y0 + 1.25, 1.05, 0.045, STEEL);
    g.box(frame(px, y0 + 1.25), -0.16 * n - 0.05, -0.02, 0.92, 0.16 * n + 0.05, 0.36, 1.1, 0x6a767c, 1.5);
    for (let k = 0; k < n; k++) base.geo('plain').disc(px + (k - (n - 1) / 2) * 0.32, y0 + 1.42, 0.915, 0, 0.115, 0x0c1012, 1, { kind: LIT, seg: 16 });
    super(s, v, base);
    this.px = px;
    this.py = y0 + 1.42;
    this.bulbs = n;
    const pad = new Mold();
    pad.geo('plain').box(frame(), -hw, -0.02, -0.62, hw, 0.09, 0.62, SIGNAL, 1.6, { glow: 1 });
    // chevrons en creux : on lit « appuie ici » même éteinte
    for (let k = 0; k < Math.max(1, Math.floor(d.w / 0.8)); k++) {
      const u = -hw + 0.4 + k * 0.8;
      if (u + 0.2 < hw) pad.geo('metal').box(frame(), u, 0.09, -0.5, u + 0.12, 0.1, 0.5, 0x23352a, 1.5);
    }
    this.pad = this.cast(pad);
    const led = new Mold();
    strip(led, -hw - 0.1, -0.075, hw + 0.1, -0.03, -0.905);
    this.led = this.cast(led);
    this.on = this.light(lamp({ x: d.x, y: d.y + 0.5, z: -0.9, r: 4.2, col: [0.36, 1, 0.48], i: 0.9, halo: 0, on: 0 }));
  }
  protected move(s: Stage): void {
    const d = this.d;
    const a = d.angle ?? 0;
    const on = (s.cur.signals[d.signal] ?? 0) >= 0.5 && this.view.value > 0.3;
    this.lit = smoothTo(this.lit, on ? 1 : 0, 14, s.dt);
    const k = this.lit;
    const sink = 0.085 * Math.min(1, this.view.value * 1.2);
    this.pad.set(d.x + Math.sin(a) * sink, d.y - Math.cos(a) * sink, a);
    this.pad.glow(SIGNAL_HOT, 0.05 + 0.55 * k);
    this.led.set(d.x, d.y, a);
    const idle = 0.3 + 0.12 * Math.sin(s.time * 2.4);
    for (const b of this.led.bodies) b.setTint(SIGNAL_HOT, idle * (1 - k) + k);
    this.on.on = k;
    if (!seen(s, d.x, d.y, 4)) return;
    if (k > 0.05) s.glows.sprite(d.x, d.y + 0.1, -0.2, d.w * 0.75, 0, 0, 0.7, s.bank.cell.glow, 0.36, 1, 0.48, 0.5 * k, 1);
    for (let i = 0; i < this.bulbs; i++) {
      const x = this.px + (i - (this.bulbs - 1) / 2) * 0.32;
      // chaque ampoule prend la couleur du pilote présent, puis tout passe au vert quand c'est gagné
      let hex = SIGNAL_HOT;
      let v = Math.max(k, 0.12);
      if (this.bulbs > 1 && k < 0.5 && this.rides(s, i)) {
        hex = PLAYER_COLORS[i];
        v = 0.95;
      }
      spark(s.glows, s.bank, x, this.py, 0.9, 0.42, hex, v * 0.8);
      spark(s.glows, s.bank, x, this.py, 0.9, 0.16, hex, v);
    }
  }
  private rides(s: Stage, player: number): boolean {
    const b = s.cur.bikes[player];
    if (!b) return false;
    const h = this.d.w / 2 + 0.05;
    const hit = (w: { x: number; y: number }) => Math.abs(w.x - this.d.x) < h && w.y - this.d.y > 0 && w.y - this.d.y < 0.6;
    return hit(b.rear) || hit(b.front);
  }
}

// ───────────────────────── dynamo ─────────────────────────
class Dyno extends Machine {
  private readonly rolls: [Rig, Rig];
  private readonly glow: Lamp;
  private readonly gx: number;
  private readonly gy: number;
  private spin = 0;
  constructor(s: Stage, v: MechView, private readonly d: DynoDef) {
    const base = new Mold();
    const g = base.geo('metal');
    const f = frame(d.x, d.y);
    // fosse ouverte vers nous : on voit les rouleaux tourner
    base.geo('plain').box(f, -0.62, -0.5, -0.9, 0.62, -0.02, -0.86, 0x07090b, 1, { kind: LIT });
    g.box(f, -0.74, -0.58, -0.99, 0.74, -0.46, -0.86, DARK, 1.5);
    for (const u of [-0.74, 0.62]) g.box(f, u, -0.58, -0.99, u + 0.12, 0.0, 0.7, DARK, 1.5);
    // génératrice au fond et colonne de charge
    const art = s.bank.art('generator');
    const gy = Number.isFinite(s.ground.below(d.x + 1.9, d.y + 0.6)) ? s.ground.below(d.x + 1.9, d.y + 0.6) : d.y;
    base.geo('obj/generator').card(d.x + 1.45, gy, art.w, art.h, 1.12, [0, 0, 1, 1]);
    strut(g, d.x + 1.05, gy, d.x + 1.05, gy + 2.3, 1.15, 0.05, STEEL);
    g.box(frame(d.x + 1.05, gy + 0.78), -0.2, 0, 1.0, 0.2, 1.62, 1.12, 0x5a666c, 1.5);
    super(s, v, base);
    this.gx = d.x + 1.05;
    this.gy = gy + 0.88;
    const mk = (): Rig => {
      const m = new Mold();
      disc(m.geo('obj/roller'), 0, 0, -0.96, 0.22);
      m.geo('metal').rim(0, 0, -0.96, 0.55, 0.22, STEEL, 0.6, 20);
      return this.cast(m);
    };
    this.rolls = [mk(), mk()];
    this.glow = this.light(lamp({ x: d.x + 0.9, y: d.y + 1.6, z: 0.3, r: 5, col: [0.36, 1, 0.48], i: 1, halo: 0, on: 0 }));
  }
  protected move(s: Stage): void {
    const d = this.d;
    const a = this.view.pose2?.a ?? 0;
    let da = a - this.spin;
    da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2;
    this.spin = a;
    this.rolls[0].set(d.x - 0.3, d.y - 0.16, a);
    this.rolls[1].set(d.x + 0.3, d.y - 0.16, a);
    const q = this.view.value;
    this.glow.on = q;
    if (!seen(s, d.x, d.y, 4)) return;
    const w = s.bank.cell.white;
    const full = q > 0.985 ? 0.75 + 0.25 * Math.sin(s.time * 14) : 1;
    for (let k = 0; k < 8; k++) {
      const v = Math.max(0, Math.min(1, q * 8 - k)) * full;
      const y = this.gy + 0.08 + k * 0.18;
      s.lines.sprite(this.gx, y, 0.99, 0.14, 0, 0, 0.065, w, 0.1 + 0.4 * v, 0.17 + 0.83 * v, 0.13 + 0.47 * v, 1, 0);
      if (v > 0.02) spark(s.glows, s.bank, this.gx, y, 0.98, 0.3, SIGNAL_HOT, 0.4 * v);
    }
    if (Math.abs(da) / Math.max(s.dt, 1e-3) > 9 && Math.random() < 0.5)
      s.dust.emit({ x: d.x + (Math.random() - 0.5) * 0.4, y: d.y + 0.08, vx: -Math.sign(da) * (1 + Math.random() * 2), vy: 1 + Math.random() * 2, life: 0.35, size: 0.02, cell: 'streak', color: 0xbfffd0, add: 1, stretch: 0.12, gravity: 9 });
  }
}

// ───────────────────────── plateforme sur rails / presse ─────────────────────────
class Mover extends Machine {
  private readonly body: Rig;
  private readonly led: Rig;
  private readonly bb: { x0: number; x1: number; y0: number; y1: number };
  private readonly warm: Lamp;
  private readonly top: number;
  private readonly mast: boolean;
  private readonly mx: number;
  private power = 0;
  private lx = 0;
  private ly = 0;
  constructor(s: Stage, v: MechView, private readonly d: MoverDef) {
    const bb = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    for (let i = 0; i < d.shape.length; i += 2) {
      bb.x0 = Math.min(bb.x0, d.shape[i]);
      bb.x1 = Math.max(bb.x1, d.shape[i]);
      bb.y0 = Math.min(bb.y0, d.shape[i + 1]);
      bb.y1 = Math.max(bb.y1, d.shape[i + 1]);
    }
    const base = new Mold();
    const g = base.geo('metal');
    const xs = d.path.map((p) => p[0]);
    const ys = d.path.map((p) => p[1]);
    const lo: Vec = [Math.min(...xs), Math.min(...ys)];
    const hi: Vec = [Math.max(...xs), Math.max(...ys)];
    const vertical = hi[1] - lo[1] > hi[0] - lo[0];
    const top = hi[1] + bb.y1 + (d.hazard ? 1.9 : 1.1);
    const mx = (bb.x0 + bb.x1) / 2;
    // vérin ou vantail : plus haut que large, il sort du sol ou coulisse entre deux montants
    const slim = vertical && !d.hazard && bb.y1 - bb.y0 > (bb.x1 - bb.x0) * 1.3;
    const mast = vertical && !slim && hi[1] - lo[1] > 0.8;
    if (slim) {
      const at = s.ground.below(d.path[0][0] + mx, d.path[0][1] + bb.y1 + 0.4);
      const y = Number.isFinite(at) ? at : lo[1] + bb.y0;
      const f = frame(d.path[0][0], y);
      for (const [u0, u1] of [[bb.x0 - 0.2, bb.x0], [bb.x1, bb.x1 + 0.2]]) g.box(f, u0, -0.05, -0.62, u1, 0.16, 0.95, DARK, 1.5);
      g.box(f, bb.x0 - 0.2, -0.05, 0.75, bb.x1 + 0.2, 0.16, 0.95, DARK, 1.5);
      if (d.skin !== 'pipe') for (const u of [bb.x0 - 0.14, bb.x1 + 0.02]) g.box(f, u, 0, 0.72, u + 0.12, hi[1] + bb.y1 - y, 0.9, DARK, 1.5);
    } else if (mast) {
      // mât-élévateur : deux rails, une traverse, un treuil
      const zr = 1.18;
      for (const x of [bb.x0 + 0.18, bb.x1 - 0.18]) {
        const at = s.ground.below(d.path[0][0] + x, lo[1] + bb.y0 + 0.3);
        const foot = Number.isFinite(at) ? at : lo[1] + bb.y0 - 1.2;
        const X = d.path[0][0] + x;
        g.box(frame(X, 0), -0.07, foot, zr, 0.07, top, zr + 0.1, DARK, 1.5);
        for (let y = foot + 0.35; y < top; y += 0.7) g.box(frame(X, y), -0.12, -0.05, zr - 0.02, 0.12, 0.05, zr, STEEL, 1.5);
      }
      ibeam(base, frame(d.path[0][0] + mx, top), bb.x1 - bb.x0 + 0.5, 0.34, zr - 0.25, zr + 0.35, s.theme.beamPaint);
      g.tube(frame(d.path[0][0] + mx, top + 0.35), -0.4, 0.4, 0, zr, 0.2, STEEL, 1, 14);
      if (d.hazard) {
        // presse : potence au premier rang pour que la menace vienne d'en haut
        ibeam(base, frame(d.path[0][0] + mx, top + 0.05), bb.x1 - bb.x0 + 0.9, 0.5, -0.5, 0.6, DANGER);
        g.tube({ x: d.path[0][0] + mx, y: top - 0.75, c: 0, s: 1 }, 0, 0.75, 0, 0, 0.34, DARK, 1, 18);
      }
    } else if (!vertical) {
      // chemin de roulement sous la plateforme, butées aux deux bouts
      for (let k = 1; k < d.path.length; k++) {
        const [x0, y0] = d.path[k - 1];
        const [x1, y1] = d.path[k];
        const l = Math.hypot(x1 - x0, y1 - y0);
        const f = frame((x0 + x1) / 2, (y0 + y1) / 2 + bb.y0 - 0.32, Math.atan2(y1 - y0, x1 - x0));
        ibeam(base, f, l + bb.x1 - bb.x0, 0.26, 0.35, 0.75, s.theme.beamPaint);
      }
      const e = [d.path[0], d.path[d.path.length - 1]];
      for (const [i, q] of e.entries()) {
        const x = q[0] + (i === 0 ? bb.x0 - 0.12 : bb.x1 + 0.12);
        g.box(frame(x, q[1] + bb.y0 - 0.2), -0.1, 0, 0.25, 0.1, 0.42, 0.85, DANGER, 1.5);
      }
      for (let x = lo[0] + bb.x0 + 0.4; x < hi[0] + bb.x1; x += 4) {
        const t = (x - lo[0]) / Math.max(0.1, hi[0] - lo[0]);
        const y = d.path[0][1] + (d.path[d.path.length - 1][1] - d.path[0][1]) * (d.path[0][0] <= d.path[d.path.length - 1][0] ? t : 1 - t);
        leg(g, s, x, y + bb.y0 - 0.45, 0.55, 0.08, DARK);
      }
    }
    super(s, v, base);
    this.bb = bb;
    this.top = top;
    this.mast = mast;
    this.mx = mx;
    const m = new Mold();
    solid(m, d.shape, d.skin, { paint: d.hazard ? undefined : d.paint, beamPaint: s.theme.beamPaint });
    const z0 = SKIN_LOOK[d.skin].z0;
    if (d.hazard) {
      const h = Math.min(0.36, (bb.y1 - bb.y0) * 0.3);
      const down = d.path.length < 2 || d.path[1][1] <= d.path[0][1] || d.drive.type === 'cycle';
      const y = down ? bb.y0 : bb.y1 - h;
      m.geo('hazard').box(frame(), bb.x0 - 0.04, y - 0.02, z0 - 0.05, bb.x1 + 0.04, y + h, 0.9, 0xffffff, 1.4);
      const n = Math.max(3, Math.round((bb.x1 - bb.x0) / 0.32));
      for (let k = 0; k < n; k++) {
        // dents d'acier : la forme dit le danger avant la couleur
        const x = bb.x0 + ((bb.x1 - bb.x0) * (k + 0.5)) / n;
        const w = ((bb.x1 - bb.x0) / n) * 0.42;
        const t = down ? -0.2 : 0.2;
        const yb = down ? bb.y0 : bb.y1;
        extrude(m.geo('metal'), [x - w, yb, x + w, yb, x, yb + t], z0, 0.6, 1.5, STEEL, {});
      }
    } else if (!slim) for (const x of [bb.x0 + 0.05, bb.x1 - 0.23]) m.geo('metal').box(frame(), x, bb.y0 - 0.16, z0 + 0.05, x + 0.18, bb.y0, 0.9, DARK, 1.5);
    this.body = this.cast(m);
    const led = new Mold();
    const yl = bb.y1 - Math.min(0.16, (bb.y1 - bb.y0) * 0.55);
    strip(led, bb.x0 + 0.12, yl - 0.04, bb.x1 - 0.12, yl + 0.02, z0 - 0.06);
    this.led = this.cast(led);
    this.warm = this.light(lamp({ x: 0, y: 0, z: -1, r: 4, col: d.hazard ? [1, 0.25, 0.12] : [0.36, 1, 0.48], i: 0.7, halo: 0, on: 0 }));
    this.lx = v.pose.x;
    this.ly = v.pose.y;
  }
  protected move(s: Stage): void {
    const { x, y } = this.view.pose;
    const { bb, d } = this;
    this.body.set(x, y);
    this.led.set(x, y);
    const speed = Math.hypot(x - this.lx, y - this.ly) / Math.max(s.dt, 1e-3);
    this.lx = x;
    this.ly = y;
    const asked = d.drive.type === 'cycle' ? 0 : evalSignal(d.drive.signal, s.cur.signals);
    this.power = smoothTo(this.power, d.hazard ? 0.45 + 0.55 * Math.min(1, speed) : d.drive.type === 'cycle' ? 0 : Math.max(asked, Math.min(1, speed)), 10, s.dt);
    const hex = d.hazard ? DANGER_HOT : d.drive.type === 'cycle' ? 0xdfe6e2 : SIGNAL_HOT;
    const k = d.drive.type === 'cycle' && !d.hazard ? 0.35 : 0.22 + 0.78 * this.power;
    for (const b of this.led.bodies) b.setTint(hex, k);
    this.warm.x = x + (bb.x0 + bb.x1) / 2;
    this.warm.y = y + bb.y0;
    this.warm.on = d.drive.type === 'cycle' && !d.hazard ? 0 : this.power;
    if (!seen(s, x, y, 12)) return;
    const c = s.bank.cell.cable;
    const { mx } = this;
    if (this.mast && !d.hazard) {
      for (const u of [bb.x0 + 0.5, bb.x1 - 0.5]) s.lines.line(x + u, y + bb.y1, 1.05, x + mx + (u - mx) * 0.5, this.top + 0.3, 1.16, 0.05, c, 0.62, 0.68, 0.7, 1, 0);
      for (const u of [bb.x0 + 0.18, bb.x1 - 0.18]) s.lines.line(x + u, y + bb.y0, 1.1, x + u, y + bb.y1 + 0.35, 1.12, 0.22, c, 0.4, 0.46, 0.5, 1, 0);
    } else if (d.hazard && this.mast) s.lines.line(x + mx, y + bb.y1, 0, x + mx, this.top - 0.7, 0, 0.3, c, 0.85, 0.9, 0.92, 1, 0);
    if (this.power > 0.1 && !d.hazard) for (const u of [bb.x0 + 0.12, bb.x1 - 0.12]) spark(s.glows, s.bank, x + u, y + bb.y1 - 0.12, -0.9, 0.34, hex, 0.6 * this.power);
  }
}

// ───────────────────────── pont levant ─────────────────────────
class Rotor extends Machine {
  private readonly deck: Rig;
  private readonly led: Rig;
  private readonly reach: number;
  private readonly side: number;
  private readonly mast: number;
  private power = 0;
  private last: number;
  constructor(s: Stage, v: MechView, private readonly d: RotorDef) {
    let far = 0;
    let top = -Infinity;
    for (let i = 0; i < d.shape.length; i += 2) {
      if (Math.abs(d.shape[i]) > Math.abs(far)) far = d.shape[i];
      top = Math.max(top, d.shape[i + 1]);
    }
    const reach = Math.abs(far);
    const side = Math.sign(far) || 1;
    const base = new Mold();
    const g = base.geo('metal');
    const mast = Math.min(7.5, 1.8 + reach * 0.75);
    // portique d'arrière-plan : c'est lui qui porte les haubans
    const x = d.x - side * 0.35;
    const y0 = leg(g, s, x, d.y + mast, 1.25, 0.12, mixHex(s.theme.beamPaint, 0xffffff, 0.15));
    strut(g, x - side * 1.5, Math.max(y0, d.y - 2), x, d.y + mast * 0.8, 1.35, 0.075, DARK);
    g.box(frame(x, d.y + mast), -0.3, -0.12, 1.0, 0.3, 0.22, 1.5, DARK, 1.5);
    g.rim(x, d.y + mast + 0.05, 0.95, 1.2, 0.26, STEEL, 1, 18);
    g.disc(x, d.y + mast + 0.05, 0.95, 0.06, 0.26, STEEL, 1, { seg: 18, bevel: 0.4 });
    // palier de charnière
    g.box(frame(d.x, d.y), -0.3, -0.42, -0.86, 0.3, -0.05, 0.9, DARK, 1.5);
    super(s, v, base);
    this.reach = reach;
    this.side = side;
    this.mast = mast;
    this.last = v.pose.a;
    const m = new Mold();
    solid(m, d.shape, d.skin, { paint: d.paint, beamPaint: s.theme.beamPaint });
    const h = m.geo('metal');
    h.rim(0, 0, -0.95, 0.9, 0.24, STEEL, 1, 22);
    h.disc(0, 0, -0.95, 0.08, 0.24, STEEL, 1, { seg: 22, bevel: 0.45, kind: ROUND });
    for (let k = 0; k < 6; k++) h.disc(0.16 * Math.cos(k * 1.047), 0.16 * Math.sin(k * 1.047), -0.965, 0, 0.026, 0x2b3236, 1, { seg: 8 });
    const e = far - side * 0.42;
    m.geo('hazard').box(frame(), Math.min(e, far), top - 0.26, SKIN_LOOK[d.skin].z0 - 0.012, Math.max(e, far), top - 0.01, SKIN_LOOK[d.skin].z0, 0xffffff, 1);
    this.deck = this.cast(m);
    const led = new Mold();
    strip(led, Math.min(side * 0.4, far - side * 0.5), top - 0.12, Math.max(side * 0.4, far - side * 0.5), top - 0.06, SKIN_LOOK[d.skin].z0 - 0.02);
    this.led = this.cast(led);
  }
  protected move(s: Stage): void {
    const { d } = this;
    const a = this.view.pose.a;
    this.deck.set(d.x, d.y, a);
    this.led.set(d.x, d.y, a);
    const moving = Math.min(1, Math.abs(a - this.last) / Math.max(s.dt, 1e-3) / 0.1);
    this.last = a;
    const asked = d.drive.type === 'cycle' ? moving * 0.5 : evalSignal(d.drive.signal, s.cur.signals);
    this.power = smoothTo(this.power, Math.max(asked, moving * 0.6), 9, s.dt);
    for (const b of this.led.bodies) b.setTint(d.drive.type === 'cycle' ? 0xdfe6e2 : SIGNAL_HOT, 0.2 + 0.8 * this.power);
    if (!seen(s, d.x, d.y, this.reach + 6)) return;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const mx = d.x - this.side * 0.35;
    const my = d.y + this.mast + 0.1;
    for (const [t, z] of [[0.62, 0.85], [0.94, 0.85]] as const) {
      const u = this.side * this.reach * t;
      s.lines.line(mx, my, 1.15, d.x + u * ca, d.y + u * sa, z, 0.055, s.bank.cell.cable, 0.62, 0.68, 0.7, 1, 0);
    }
    if (this.power > 0.1) spark(s.glows, s.bank, mx, my, 0.9, 0.5, d.drive.type === 'cycle' ? 0xdfe6e2 : SIGNAL_HOT, 0.6 * this.power);
  }
}

// ───────────────────────── bascule ─────────────────────────
class Seesaw extends Machine {
  private readonly beam: Rig;
  constructor(s: Stage, v: MechView, private readonly d: SeesawDef) {
    const base = new Mold();
    const g = base.geo('metal');
    const at = s.ground.below(d.x, d.y - 0.05);
    const y0 = Number.isFinite(at) ? at : s.level.killY - 7;
    const h = Math.min(2.4, d.y - y0);
    const paint = mixHex(s.theme.beamPaint, 0xffffff, 0.1);
    // chevalet en A devant et derrière, réuni par l'axe
    for (const z of [-0.78, 0.98]) {
      strut(g, d.x - 0.28 - h * 0.32, d.y - h, d.x, d.y, z, 0.085, paint);
      strut(g, d.x + 0.28 + h * 0.32, d.y - h, d.x, d.y, z, 0.085, paint);
      if (h > 0.7) strut(g, d.x - 0.14 - h * 0.17, d.y - h * 0.55, d.x + 0.14 + h * 0.17, d.y - h * 0.55, z, 0.05, paint);
      if (d.y - h > y0 + 0.05) strut(g, d.x, y0, d.x, d.y - h, z, 0.13, paint, 0.95, d.y - y0, h);
      else g.box(frame(d.x, y0), -0.5 - h * 0.32, 0, z - 0.14, 0.5 + h * 0.32, 0.08, z + 0.14, DARK, 1.5);
    }
    super(s, v, base);
    const t = d.thick ?? 0.22;
    const ox = (d.offset ?? 0) * d.len;
    const hl = d.len / 2;
    const m = new Mold();
    solid(m, [ox - hl, -t / 2, ox + hl, -t / 2, ox + hl, t / 2, ox - hl, t / 2], d.skin ?? 'steel', { z: [-0.66, 0.86], beamPaint: s.theme.beamPaint });
    const e = m.geo('hazard');
    for (const x of [ox - hl, ox + hl - 0.4]) e.box(frame(), x, -t / 2 - 0.01, -0.675, x + 0.4, t / 2 + 0.006, 0.86, 0xffffff, 1);
    const k = m.geo('metal');
    k.rim(0, 0, -0.9, 1.05, 0.17, STEEL, 1, 20);
    k.disc(0, 0, -0.9, 0.05, 0.17, STEEL, 1, { seg: 20, bevel: 0.45, kind: ROUND });
    k.disc(0, 0, -0.91, 0, 0.05, 0x20262a, 1, { seg: 10 });
    this.beam = this.cast(m);
  }
  protected move(): void {
    this.beam.set(this.d.x, this.d.y, this.view.pose.a);
  }
}

// ───────────────────────── nacelles à poulies ─────────────────────────
class Balance extends Machine {
  private readonly cages: [Rig, Rig];
  private readonly wheels: [Rig, Rig];
  private readonly top: number;
  private readonly led: [Rig, Rig];
  constructor(s: Stage, v: MechView, private readonly d: BalanceDef) {
    const base = new Mold();
    const top = Math.max(d.a[1], d.b[1]) + d.travel + 3.7;
    const cx = (d.a[0] + d.b[0]) / 2;
    const span = Math.abs(d.b[0] - d.a[0]);
    ibeam(base, frame(cx, top + 0.55), span + 1.6, 0.42, 0.45, 1.05, s.theme.beamPaint);
    const g = base.geo('metal');
    leg(g, s, cx - 0.28, top + 0.4, 1.35, 0.11, DARK);
    leg(g, s, cx + 0.28, top + 0.4, 1.35, 0.11, DARK);
    for (const p of [d.a, d.b]) for (const z of [0.5, 0.95]) g.box(frame(p[0], top), -0.06, 0, z - 0.03, 0.06, 0.4, z + 0.03, DARK, 1.5);
    super(s, v, base);
    this.top = top;
    const wheel = (): Rig => {
      const m = new Mold();
      m.geo('metal').rim(0, 0, 0.55, 0.92, 0.42, STEEL, 1, 26);
      m.geo('plain').disc(0, 0, 0.55, 0.29, 0.42, SIGNAL, 1, { seg: 26, bevel: 0.4, kind: ROUND });
      for (let k = 0; k < 4; k++) m.geo('plain').box(frame(0, 0, (k * Math.PI) / 4), -0.31, -0.035, 0.56, 0.31, 0.035, 0.62, SIGNAL, 1);
      m.geo('metal').disc(0, 0, 0.54, 0, 0.09, 0x2b3236, 1, { seg: 12 });
      return this.cast(m);
    };
    this.wheels = [wheel(), wheel()];
    const cage = (): Rig => {
      const m = new Mold();
      const h = d.w / 2;
      solid(m, [-h, -0.2, h, -0.2, h, 0, -h, 0], 'grate', { z: [-0.66, 0.86] });
      const q = m.geo('plain');
      // garde-corps au fond et étrier : la moto roule devant, rien ne la masque
      for (const x of [-h + 0.05, h - 0.05]) strut(q, x, 0, x, 2.15, 0.8, 0.045, SIGNAL);
      for (const y of [0.55, 1.1]) strut(q, -h + 0.05, y, h - 0.05, y, 0.8, 0.03, SIGNAL);
      strut(q, -h, 2.15, h, 2.15, 0.8, 0.06, SIGNAL);
      strut(q, -h + 0.05, 2.15, 0, 2.75, 0.75, 0.04, SIGNAL);
      strut(q, h - 0.05, 2.15, 0, 2.75, 0.75, 0.04, SIGNAL);
      m.geo('metal').box(frame(), -0.12, 2.6, 0.62, 0.12, 2.85, 0.88, DARK, 1.5);
      return this.cast(m);
    };
    this.cages = [cage(), cage()];
    const led = (): Rig => {
      const m = new Mold();
      strip(m, -d.w / 2 + 0.08, -0.13, d.w / 2 - 0.08, -0.07, -0.67);
      return this.cast(m);
    };
    this.led = [led(), led()];
  }
  protected move(s: Stage): void {
    const { d } = this;
    const a = this.view.pose;
    const b = this.view.pose2 ?? a;
    this.cages[0].set(a.x, a.y);
    this.cages[1].set(b.x, b.y);
    this.led[0].set(a.x, a.y);
    this.led[1].set(b.x, b.y);
    for (const r of this.led) for (const q of r.bodies) q.setTint(SIGNAL_HOT, 0.6);
    const turn = (a.y - d.a[1]) / 0.42;
    const dir = Math.sign(d.b[0] - d.a[0]) || 1;
    this.wheels[0].set(d.a[0], this.top, -turn * dir);
    this.wheels[1].set(d.b[0], this.top, -turn * dir);
    if (!seen(s, (a.x + b.x) / 2, (a.y + b.y) / 2, 16)) return;
    const c = s.bank.cell.rope;
    const L = (x0: number, y0: number, x1: number, y1: number) => s.lines.line(x0, y0, 0.7, x1, y1, 0.7, 0.075, c, 0.82, 0.8, 0.72, 1, 0);
    L(a.x, a.y + 2.8, d.a[0], this.top + 0.05);
    L(b.x, b.y + 2.8, d.b[0], this.top + 0.05);
    L(d.a[0], this.top + 0.42, d.b[0], this.top + 0.42);
  }
}

// ───────────────────────── pont suspendu ─────────────────────────
class Bridge extends Machine {
  private readonly planks: Rig[] = [];
  private readonly hang = 1.05;
  constructor(s: Stage, v: MechView, private readonly d: BridgeDef) {
    const base = new Mold();
    const g = base.geo('metal');
    for (const [p, o] of [[d.from, -0.12], [d.to, 0.12]] as const)
      for (const z of [-0.62, 0.92]) {
        strut(g, p[0] + o, p[1] - 0.3, p[0] + o, p[1] + (z < 0 ? 0.34 : 1.35), z, 0.085, 0x8a7356);
        g.box(frame(p[0] + o, p[1]), -0.18, -0.06, z - 0.18, 0.18, 0.05, z + 0.18, DARK, 1.5);
      }
    super(s, v, base);
    const l = Math.hypot(d.to[0] - d.from[0], d.to[1] - d.from[1]) / d.links;
    for (let k = 0; k < d.links; k++) {
      const m = new Mold();
      const n = 2 + (k % 2);
      for (let q = 0; q < n; q++) {
        // planches inégales, un peu de jour entre elles
        const u0 = -l / 2 + (q * l) / n + 0.012;
        const e = ((k * 7 + q * 3) % 5) * 0.02;
        solid(m, [u0, -0.07, u0 + l / n - 0.024, -0.07, u0 + l / n - 0.024, 0.05, u0, 0.05], d.skin ?? 'wood', { z: [-0.6 - e, 0.84 + e] });
      }
      this.planks.push(this.cast(m));
    }
  }
  protected move(s: Stage): void {
    const { d } = this;
    const L = this.view.links;
    if (!L) return;
    for (let k = 0; k < L.length; k++) this.planks[k]?.set(L[k].x, L[k].y, L[k].a);
    if (!seen(s, (d.from[0] + d.to[0]) / 2, (d.from[1] + d.to[1]) / 2, Math.abs(d.to[0] - d.from[0]))) return;
    const c = s.bank.cell.rope;
    const n = L.length;
    for (const [z, w, r, gg, b] of [[0.9, 0.055, 0.72, 0.62, 0.46], [-0.64, 0.05, 0.55, 0.47, 0.35]] as const) {
      const back = z > 0;
      const h = back ? this.hang : 0.06;
      let x = d.from[0] - 0.12;
      let y = d.from[1] + (back ? 1.3 : 0.28);
      for (let k = 0; k <= n; k++) {
        // la main courante suit le tablier avec un peu moins de flèche que lui
        const e = k === n;
        const nx = e ? d.to[0] + 0.12 : L[k].x;
        const t = (k + 0.5) / n;
        const flat = d.from[1] + (d.to[1] - d.from[1]) * t;
        const ny = e ? d.to[1] + (back ? 1.3 : 0.28) : L[k].y * 0.8 + flat * 0.2 + h;
        s.lines.line(x, y, z, nx, ny, z, w, c, r, gg, b, 1, 0);
        if (!e && back && k % 2 === 0) s.lines.line(nx, ny, z, L[k].x, L[k].y, z - 0.06, 0.03, c, r * 0.8, gg * 0.8, b * 0.8, 1, 0);
        x = nx;
        y = ny;
      }
    }
  }
}

// ───────────────────────── boule de démolition ─────────────────────────
class Pendulum extends Machine {
  private readonly ball: Rig;
  private readonly red: Lamp | null = null;
  constructor(s: Stage, v: MechView, private readonly d: PendulumDef) {
    const base = new Mold();
    ibeam(base, frame(d.x, d.y + 0.45), 5, 0.42, -0.35, 0.45, s.theme.beamPaint);
    const g = base.geo('metal');
    g.box(frame(d.x, d.y), -0.34, 0, -0.42, 0.34, 0.26, 0.5, DARK, 1.5);
    g.rim(d.x, d.y, -0.46, 0.4, 0.17, STEEL, 1, 18);
    g.disc(d.x, d.y, -0.46, 0.05, 0.17, STEEL, 1, { seg: 18, bevel: 0.4, kind: ROUND });
    super(s, v, base);
    const m = new Mold();
    if (s.bank.hasImage('obj/ball')) disc(m.geo('obj/ball'), 0, 0, -d.r * 0.6, d.r, 0xffffff, 40, [0.5, 0.614, 0.49, 0.379]);
    else m.geo('steel').sphere(0, 0, d.r, 0x8d979c, 2.4, 36);
    m.geo('metal').box(frame(), -0.12, d.r - 0.06, -0.14, 0.12, d.r + 0.2, 0.14, STEEL, 1);
    if (d.hazard) {
      // couronne de pointes : la version mortelle ne se confond pas avec la boule qui pousse
      const n = Math.max(8, Math.round(d.r * 11));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + 0.2;
        if (Math.abs(a - Math.PI / 2) < 0.3) continue;
        const c = Math.cos(a);
        const q = Math.sin(a);
        const w = 0.09;
        const r = d.r * 0.96;
        extrude(m.geo('metal'), [c * r - q * w, q * r + c * w, c * (d.r + 0.17), q * (d.r + 0.17), c * r + q * w, q * r - c * w], -0.12, 0.12, 1, 0xc9857a, {});
      }
      this.red = this.light(lamp({ x: 0, y: 0, z: -1.4, r: d.r + 3, col: [1, 0.22, 0.1], i: 0.8, halo: 0, on: 0.6 }));
    }
    this.ball = this.cast(m);
  }
  protected move(s: Stage): void {
    const { d } = this;
    const p = this.view.pose;
    const a = Math.atan2(p.x - d.x, d.y - p.y);
    this.ball.set(p.x, p.y, a);
    if (this.red) {
      this.red.x = p.x;
      this.red.y = p.y;
    }
    if (!seen(s, p.x, p.y, d.len + 4)) return;
    const c = s.bank.cell.chain;
    const sx = Math.sin(a);
    const cy = Math.cos(a);
    const l = d.len - d.r - 0.15;
    const n = Math.max(1, Math.round(l / 0.3));
    for (let k = 0; k < n; k++) {
      const t0 = (k / n) * l;
      const t1 = ((k + 1.05) / n) * l;
      s.lines.line(d.x + sx * t0, d.y - cy * t0, 0, d.x + sx * t1, d.y - cy * t1, 0, 0.17, c, 0.55, 0.6, 0.62, 1, 0);
    }
    // câbles de levage au-dessus de la poutre
    for (const u of [-1.9, 1.9]) s.lines.line(d.x + u, d.y + 0.65, 0.05, d.x + u * 0.2, d.y + 13, 0.05, 0.06, s.bank.cell.cable, 0.5, 0.55, 0.57, 1, 0);
    // arc balayé, en pointillés : le danger se lit avant d'arriver
    const hex = d.hazard ? DANGER_HOT : 0xdce4e0;
    const m = Math.max(6, Math.round((d.amp * 2 * d.len) / 0.6));
    const [r, gg, b] = [(hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
    for (let k = 0; k < m; k++) {
      const q = -d.amp + (2 * d.amp * k) / m;
      const e = q + d.amp / m;
      s.glows.line(d.x + d.len * Math.sin(q), d.y - d.len * Math.cos(q), 0.2, d.x + d.len * Math.sin(e), d.y - d.len * Math.cos(e), 0.2, 0.055, s.bank.cell.white, r, gg, b, d.hazard ? 0.34 : 0.14, 1);
    }
  }
}

// ───────────────────────── bain de métal en fusion ─────────────────────────
/** Danger « metal » étalé qui monte du sol : ce n'est plus une coulée mais une cuve, dessinée comme une nappe. */
class Bath extends Machine {
  private readonly top: Panel;
  private readonly face: Panel;
  private readonly glow: Lamp[];
  constructor(s: Stage, v: MechView, private readonly d: HazardDef) {
    super(s, v, new Mold());
    const { x, y, w } = d;
    const h = y + d.h * 0.62;
    this.top = new Panel(s.scene, 'pool', [x, h, -0.78, x + w, h, -0.78, x + w, h, 1.4, x, h, 1.4], [0, 0, 0, 0, 0, 0, 0, 0], [1, 400, h, 1e4]);
    this.face = new Panel(s.scene, 'jet', [x, y - 0.4, -0.785, x + w, y - 0.4, -0.785, x + w, h, -0.785, x, h, -0.785], [0, 0, w, 0, w, 1, 0, 1], [1, 4, w, 0]);
    s.jets.addChild(this.top.mesh, this.face.mesh);
    const n = Math.max(1, Math.round(w / 7));
    this.glow = Array.from({ length: n }, (_, k) => this.light(lamp({ x: x + (w * (k + 0.5)) / n, y: h + 0.6, z: -0.6, r: 8, col: [1, 0.46, 0.12], i: 1.5, halo: 0, flicker: 1, phase: k * 2.1 })));
  }
  protected move(s: Stage): void {
    const { d } = this;
    const on = this.view.value;
    const vis = on > 0.02 && d.x < s.x1 && d.x + d.w > s.x0;
    this.top.mesh.visible = this.face.mesh.visible = vis;
    this.face.u[0] = on;
    for (const l of this.glow) l.on = on;
    if (!vis) return;
    const y = d.y + d.h * 0.62;
    const a = Math.max(d.x, s.x0);
    const b = Math.min(d.x + d.w, s.x1);
    s.glows.sprite((a + b) / 2, y + 0.5, 0.2, (b - a) * 0.62, 0, 0, 1.8, s.bank.cell.glow, 1, 0.42, 0.1, 0.55 * on, 1);
    // bulles qui crèvent en surface
    if (Math.random() < s.dt * (b - a) * 1.1) {
      const x = a + Math.random() * (b - a);
      for (let k = 0; k < 4; k++) s.front.emit({ x, y, z: Math.random() - 0.5, vx: (Math.random() - 0.5) * 1.8, vy: 1.5 + Math.random() * 3, life: 0.6 + Math.random() * 0.4, size: 0.03 + Math.random() * 0.025, cell: 'glow', color: 0xffc050, add: 1, gravity: 9 });
    }
  }
  override destroy(): void {
    super.destroy();
    this.top.destroy();
    this.face.destroy();
  }
}

// ───────────────────────── jets mortels ─────────────────────────
const LOOKS = { fire: 0, steam: 1, metal: 2, electric: 3 } as const;
const GLOW = { fire: [1, 0.5, 0.16], steam: [0.75, 0.85, 0.95], metal: [1, 0.5, 0.14], electric: [0.45, 0.65, 1] } as const;
/** buse, électrodes, marquage au sol et gyrophare d'un jet */
function nozzle(base: Mold, s: Stage, d: HazardDef, D: NonNullable<HazardDef['dir']>, from: Vec, dir: Vec, len: number, half: number, bx: number, by: number): void {
  const g = base.geo('metal');
  // repère de buse : u = sens du jet
  const f = { x: from[0], y: from[1], c: dir[0], s: dir[1] };
  const hot = d.look === 'fire' || d.look === 'metal';
  const body = d.look === 'steam' ? 0x8fa0a6 : hot ? 0x7a5546 : 0x55657a;
  if (d.look === 'electric') {
    for (const e of [0, len]) {
      const q = { x: from[0] + dir[0] * e, y: from[1] + dir[1] * e, c: dir[0], s: dir[1] };
      const o = e ? 1 : -1;
      g.tube(q, Math.min(0, o * 0.5), Math.max(0, o * 0.5), 0, 0, Math.min(0.34, half * 0.8), body, 1, 16);
      for (let k = 0; k < 3; k++) g.tube(q, o * (0.08 + k * 0.14) - 0.035, o * (0.08 + k * 0.14) + 0.035, 0, 0, Math.min(0.42, half), 0xb9785a, 1, 16);
      g.box(q, o > 0 ? 0.4 : -0.75, -half - 0.1, -0.35, o > 0 ? 0.75 : -0.4, half + 0.1, 0.5, DARK, 1.5);
    }
  } else {
    const w = Math.max(0.28, half * 0.7);
    g.box(f, -0.62, -w * 1.25, -0.55, -0.3, w * 1.25, 0.6, body, 1.5);
    g.tube(f, -0.34, 0.03, 0, 0, w, body, 1, 18);
    g.tube(f, -0.06, 0.06, 0, 0, w * 1.12, STEEL, 1, 18);
    base.geo('hazard').box(f, -0.66, -w * 1.25 - 0.01, -0.565, -0.5, w * 1.25 + 0.01, 0.6, 0xffffff, 1);
    // au ras du sol, la buse disparaît : le marquage peint prend le relais
    const floor = s.ground.below(from[0], from[1] + 0.3);
    if (D === 'up' && from[1] - floor < 0.25) {
      const hz = base.geo('hazard');
      hz.box(frame(from[0], floor), -half - 0.35, 0.002, -0.72, half + 0.35, 0.012, 1.05, 0xffffff, 1.3, { noFront: true });
      base.geo('plain').box(frame(from[0], floor), -half * 0.8, 0.01, -0.42, half * 0.8, 0.018, 0.6, 0x101416, 1, { kind: LIT, noFront: true });
      for (let k = 0; k < 5; k++) g.box(frame(from[0], floor), -half * 0.8 + (k * half * 1.6) / 5 + 0.03, 0.016, -0.42, -half * 0.8 + ((k + 0.45) * half * 1.6) / 5 + 0.03, 0.04, 0.6, DARK, 1.5, {});
    }
    if (d.look === 'metal') for (const u of [-1, 1]) strut(g, from[0] + u * w, from[1] + 0.4, from[0] + u * w * 0.6, from[1] + 9, 0.2, 0.06, DARK);
  }
  // gyrophare sur potelet, au pied du danger
  strut(g, bx, by, bx, by + 1.35, 1.0, 0.045, STEEL);
  g.box(frame(bx, by + 1.35), -0.14, 0, 0.86, 0.14, 0.08, 1.14, DARK, 1.5);
  base.geo('plain').box(frame(bx, by + 1.43), -0.09, 0, 0.91, 0.09, 0.2, 1.09, 0x5a1c12, 1);
}
class Jet extends Machine {
  private readonly panel: Panel;
  private readonly beacon: Lamp;
  private readonly glow: Lamp;
  private readonly dir: Vec;
  private readonly from: Vec;
  private readonly len: number;
  private readonly half: number;
  private readonly minor: boolean;
  constructor(s: Stage, v: MechView, private readonly d: HazardDef) {
    const D = d.dir ?? (d.look === 'metal' ? 'down' : 'up');
    const dir: Vec = D === 'up' ? [0, 1] : D === 'down' ? [0, -1] : D === 'left' ? [-1, 0] : [1, 0];
    const vert = dir[0] === 0;
    const len = vert ? d.h : d.w;
    const half = (vert ? d.w : d.h) / 2;
    const cx = d.x + d.w / 2;
    const cy = d.y + d.h / 2;
    const from: Vec = [cx - (dir[0] * len) / 2, cy - (dir[1] * len) / 2];
    const base = new Mold();
    // un jet minuscule n'est que le crachotement d'un plus grand au même endroit : ni buse ni gyrophare à lui
    const minor = len < 0.8;
    const bx = vert ? cx - half - 0.75 : from[0] - dir[0] * 0.95;
    const gy = s.ground.below(bx, cy + 0.5);
    const by = Number.isFinite(gy) && cy - gy < 6 ? gy : from[1] - 0.8;
    if (!minor) nozzle(base, s, d, D, from, dir, len, half, bx, by);
    super(s, v, base);
    this.dir = dir;
    this.from = from;
    this.len = len;
    this.half = half;
    const wide = d.look === 'electric' ? half * 1.5 : half * 1.75;
    const over = d.look === 'fire' || d.look === 'steam' ? 1.12 : 1;
    const [ux, uy] = dir;
    const px = -uy * wide;
    const py = ux * wide;
    const ex = from[0] + ux * len * over;
    const ey = from[1] + uy * len * over;
    this.panel = new Panel(s.scene, 'jet', [from[0] - px, from[1] - py, -0.15, from[0] + px, from[1] + py, -0.15, ex + px, ey + py, -0.15, ex - px, ey - py, -0.15], [-1, 0, 1, 0, 1, 1, -1, 1], [0, LOOKS[d.look], len * over, wide]);
    s.jets.addChild(this.panel.mesh);
    const [r, gg, b] = GLOW[d.look];
    this.glow = this.light(lamp({ x: cx, y: cy, z: -1.3, r: 4 + Math.max(d.w, d.h), col: [r, gg, b], i: d.look === 'steam' ? 0.35 : 1.7, halo: 0, on: 0, flicker: d.look === 'steam' ? 0 : 1, phase: d.x }));
    this.beacon = this.light(lamp({ x: bx, y: by + 1.55, z: 0.85, r: 3.4, col: [1, 0.2, 0.08], i: 0.9, halo: minor ? 0 : 0.75, on: 0 }));
    this.minor = minor;
  }
  protected move(s: Stage): void {
    const { d, dir, from, len, half } = this;
    const on = d.on ?? 1.2;
    const off = d.off ?? 1.6;
    const dead = d.disable !== undefined && evalSignal(d.disable, s.cur.signals) >= 0.5;
    const T = on + off;
    let t = s.tick / 60 / T + (d.phase ?? 0);
    t = (t - Math.floor(t)) * T;
    const v = this.view.value;
    // annonce : pendant 0,75 s la buse crachote et le gyrophare s'affole
    const warn = !dead && off > 0 && t >= on ? Math.max(0, 1 - (T - t) / Math.min(0.75, off)) : 0;
    const u = this.panel.u;
    u[0] = Math.max(v, warn * (d.look === 'steam' ? 0.3 : 0.2) * (s.flashes ? 0.7 + 0.3 * Math.sin(s.time * 47) : 0.85));
    if (d.look === 'electric') u[1] = LOOKS.electric + (s.flashes ? 0 : 0.3);
    const vis = u[0] > 0.01 && seen(s, d.x + d.w / 2, d.y + d.h / 2, len + 2);
    if (this.panel.mesh.visible !== vis) this.panel.mesh.visible = vis;
    this.glow.on = Math.max(v, warn * 0.25);
    // sans flashs, l'annonce reste aussi claire : le gyrophare s'allume fixe au lieu de clignoter
    const blink = warn > 0 ? (!s.flashes || Math.sin(s.time * 26) > 0 ? 1 : 0.15) : v > 0.5 ? 1 : 0.1 + 0.12 * Math.max(0, Math.sin(s.time * 3));
    this.beacon.on = this.minor ? 0 : dead ? 0.55 : blink;
    this.beacon.col = dead ? [0.36, 1, 0.48] : [1, 0.2, 0.08];
    if (!vis) return;
    const ex = from[0] + dir[0] * len;
    const ey = from[1] + dir[1] * len;
    if (v > 0.4 && d.look === 'metal') {
      s.glows.sprite(ex, ey + 0.15, -0.5, half * 2.4, 0, 0, 0.9, s.bank.cell.glow, 1, 0.55, 0.15, 0.8 * v, 1);
      if (Math.random() < 0.8) {
        const a = (Math.random() - 0.5) * 2.4;
        s.front.emit({ x: ex + (Math.random() - 0.5) * half, y: ey + 0.1, z: -0.3, vx: a * 3, vy: 2 + Math.random() * 4.5, life: 0.5 + Math.random() * 0.5, size: 0.035, cell: 'streak', color: 0xffb84a, add: 1, gravity: 13, stretch: 0.1, bounce: 0.35 });
      }
    } else if (v > 0.4 && d.look === 'fire' && Math.random() < 0.5)
      s.front.emit({ x: from[0] + dir[0] * len * Math.random(), y: from[1] + dir[1] * len * Math.random(), vx: dir[0] * 4 + (Math.random() - 0.5) * 2, vy: dir[1] * 4 + 1 + Math.random() * 2, life: 0.7, size: 0.025, cell: 'glow', color: 0xffb060, add: 1, drag: 1.5 });
    else if (v > 0.4 && d.look === 'steam' && Math.random() < 0.3)
      s.front.emit({ x: ex, y: ey, vx: dir[0] * 1.5 + (Math.random() - 0.5), vy: dir[1] * 1.5 + 0.8, life: 1.3, size: half * 0.8, grow: 0.8, cell: 'puff', color: 0xdfe8ee, alpha: 0.16, drag: 1 });
    else if (v > 0.4 && d.look === 'electric' && Math.random() < 0.35) {
      const e = Math.random() < 0.5 ? 0 : len;
      s.front.emit({ x: from[0] + dir[0] * e, y: from[1] + dir[1] * e, vx: (Math.random() - 0.5) * 6, vy: Math.random() * 5, life: 0.35, size: 0.025, cell: 'streak', color: 0xbfd8ff, add: 1, gravity: 12, stretch: 0.12, bounce: 0.3 });
    }
  }
  override destroy(): void {
    super.destroy();
    this.panel.destroy();
  }
}

const make = (s: Stage, m: MechDef, v: MechView): Actor => {
  switch (m.kind) {
    case 'plate':
      return new Plate(s, v, m);
    case 'dyno':
      return new Dyno(s, v, m);
    case 'mover':
      return new Mover(s, v, m);
    case 'rotor':
      return new Rotor(s, v, m);
    case 'seesaw':
      return new Seesaw(s, v, m);
    case 'balance':
      return new Balance(s, v, m);
    case 'bridge':
      return new Bridge(s, v, m);
    case 'pendulum':
      return new Pendulum(s, v, m);
    case 'hazard':
      return m.look === 'metal' && m.dir === 'up' && m.w >= 2.4 ? new Bath(s, v, m) : new Jet(s, v, m);
  }
};
/** views : tableau interpolé, mis à jour en place par le moteur de rendu avant chaque update(). */
export const buildMechs = (level: LevelDef, s: Stage, views: MechView[]): Actor[] => [...level.mechs.map((m, i) => make(s, m, views[i])), ...Cable.forLevel(level, s)];
