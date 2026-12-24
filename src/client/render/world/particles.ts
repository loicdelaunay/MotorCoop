import type { Bank, FxName } from './bank';
import type { Quads } from './core';
import type { Ground } from './ground';

export interface Spawn {
  x: number;
  y: number;
  z?: number;
  vx?: number;
  vy?: number;
  life: number;
  size: number;
  /** m/s ajoutés à la taille */
  grow?: number;
  cell: FxName;
  color: number;
  alpha?: number;
  /** 0 = mat, 1 = additif */
  add?: number;
  gravity?: number;
  drag?: number;
  spin?: number;
  /** étirement le long de la vitesse (étincelles, gouttes) */
  stretch?: number;
  /** rebond sur le sol : fraction de vitesse gardée ; absent = traverse */
  bounce?: number;
}

const F = 18;
const enum K { X, Y, Z, VX, VY, Life, Max, Size, Grow, Rot, Spin, R, G, B, A, Add, Grav, Drag }

/** Réserve fixe de particules : tableaux typés, aucune allocation par image, les plus vieilles cèdent la place. */
export class Particles {
  private readonly d: Float32Array;
  private readonly cell: Uint8Array;
  private readonly stretch: Float32Array;
  private readonly bounce: Float32Array;
  private head = 0;
  private readonly names: FxName[];
  /** part des émissions réellement créées selon la qualité */
  density = 1;

  constructor(private readonly cap: number, private readonly bank: Bank) {
    this.d = new Float32Array(cap * F);
    this.cell = new Uint8Array(cap);
    this.stretch = new Float32Array(cap);
    this.bounce = new Float32Array(cap);
    this.names = Object.keys(bank.cell) as FxName[];
  }
  clear(): void {
    this.d.fill(0);
  }
  emit(s: Spawn): void {
    if (this.density < 1 && Math.random() > this.density) return;
    const i = this.head;
    this.head = (i + 1) % this.cap;
    const d = this.d;
    const o = i * F;
    d[o + K.X] = s.x;
    d[o + K.Y] = s.y;
    d[o + K.Z] = s.z ?? 0;
    d[o + K.VX] = s.vx ?? 0;
    d[o + K.VY] = s.vy ?? 0;
    d[o + K.Life] = d[o + K.Max] = s.life;
    d[o + K.Size] = s.size;
    d[o + K.Grow] = s.grow ?? 0;
    d[o + K.Rot] = Math.random() * 6.283;
    d[o + K.Spin] = s.spin ?? 0;
    d[o + K.R] = ((s.color >> 16) & 255) / 255;
    d[o + K.G] = ((s.color >> 8) & 255) / 255;
    d[o + K.B] = (s.color & 255) / 255;
    d[o + K.A] = s.alpha ?? 1;
    d[o + K.Add] = s.add ?? 0;
    d[o + K.Grav] = s.gravity ?? 0;
    d[o + K.Drag] = s.drag ?? 0;
    this.cell[i] = this.names.indexOf(s.cell);
    this.stretch[i] = s.stretch ?? 0;
    this.bounce[i] = s.bounce ?? -1;
  }
  update(dt: number, ground: Ground | null, wind: number): void {
    const d = this.d;
    for (let i = 0, o = 0; i < this.cap; i++, o += F) {
      if (d[o + K.Life] <= 0) continue;
      d[o + K.Life] -= dt;
      const k = Math.exp(-d[o + K.Drag] * dt);
      d[o + K.VX] = (d[o + K.VX] - wind) * k + wind;
      d[o + K.VY] = d[o + K.VY] * k - d[o + K.Grav] * dt;
      const y = d[o + K.Y];
      d[o + K.X] += d[o + K.VX] * dt;
      d[o + K.Y] += d[o + K.VY] * dt;
      d[o + K.Size] += d[o + K.Grow] * dt;
      d[o + K.Rot] += d[o + K.Spin] * dt;
      const b = this.bounce[i];
      if (b >= 0 && ground && d[o + K.VY] < 0) {
        const g = ground.below(d[o + K.X], y + 0.06);
        if (d[o + K.Y] < g + 0.02) {
          d[o + K.Y] = g + 0.02;
          d[o + K.VY] *= -b;
          d[o + K.VX] *= 0.7;
          d[o + K.Spin] *= 0.6;
        }
      }
    }
  }
  draw(q: Quads, x0: number, x1: number, y0: number, y1: number): void {
    const d = this.d;
    for (let i = 0, o = 0; i < this.cap; i++, o += F) {
      const life = d[o + K.Life];
      if (life <= 0) continue;
      const x = d[o + K.X];
      const y = d[o + K.Y];
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const t = life / d[o + K.Max];
      const cell = this.bank.cell[this.names[this.cell[i]]];
      const s = d[o + K.Size];
      // apparition en 8 % de la vie, disparition douce
      const a = d[o + K.A] * Math.min(1, t * 1.8) * Math.min(1, (1 - t) * 12 + 0.25);
      const st = this.stretch[i];
      let ax: number;
      let ay: number;
      let bx: number;
      let by: number;
      if (st > 0) {
        const vx = d[o + K.VX];
        const vy = d[o + K.VY];
        const v = Math.sqrt(vx * vx + vy * vy) || 1;
        const l = s * (1 + v * st);
        ax = (vx / v) * l;
        ay = (vy / v) * l;
        bx = (-vy / v) * s;
        by = (vx / v) * s;
      } else {
        const c = Math.cos(d[o + K.Rot]) * s;
        const n = Math.sin(d[o + K.Rot]) * s;
        ax = c;
        ay = n;
        bx = -n;
        by = c;
      }
      q.sprite(x, y, d[o + K.Z], ax, ay, bx, by, cell, d[o + K.R], d[o + K.G], d[o + K.B], a, d[o + K.Add]);
    }
  }
}
