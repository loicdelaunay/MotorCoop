import { Container, Sprite } from 'pixi.js';
import type { AccessoryId } from '@shared/cosmetics';
import type { Pose } from '@shared/types';
import { sprite, stretch, type Atlas, type Parts } from './atlas';
import { at, bolt, cast, clipped, cloth, css, disc, edge, grad, inner, line, lit, luma, metal, mix, painted, rect, rng, rubber, shape, speckle, STEEL, stitch, tube, type Ctx, type Pt } from './paint';
import { clamp, profile, toLocal, toWorld, type Joints, type V } from './pose';
import { Ribbon } from './ribbon';

// ───────────────────────── dessins ─────────────────────────
function scarf(c: Ctx, main: number, alt: number, len: number, w: number): void {
  const s = shape([[0, -w * 0.62], [len * 0.4, -w * 0.9], [len, -w, 0.004], [len, w, 0.004], [len * 0.4, w * 0.9], [0, w * 0.62]], 0.05);
  c.fillStyle = css(main);
  c.fill(s.path);
  clipped(c, s, () => {
    c.fillStyle = css(alt);
    for (const x of [0.22, 0.27, 0.62, 0.67, 0.86]) c.fillRect(len * x, -w, len * 0.03, w * 2);
    c.fillStyle = grad(c, 0, w, 0, -w, [[0, 'rgba(255,246,228,0.34)'], [0.35, 'rgba(255,246,228,0)'], [0.6, 'rgba(6,10,20,0.1)'], [1, 'rgba(6,10,20,0.55)']]);
    c.fillRect(0, -w, len, w * 2);
    // côtes du tricot
    c.lineWidth = 0.0022;
    c.strokeStyle = 'rgba(6,10,20,0.26)';
    for (let i = 1; i < 9; i++) c.stroke(line([[0, -w + (i * w) / 4.5], [len, -w + (i * w) / 4.5]]));
  });
  edge(c, s, 0.005, 0.55);
}
function fringe(c: Ctx, main: number, w: number): void {
  c.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    const y = -w * 0.92 + (i / 8) * w * 1.84;
    for (const [lw, col] of [[0.013, 'rgba(6,10,20,0.7)'], [0.0085, css(lit(main, i % 2 ? 0.12 : -0.18))]] as const) {
      c.lineWidth = lw;
      c.strokeStyle = col;
      c.stroke(line([[-0.004, y], [0.022, y * 1.06], [0.045, y * 1.16]], 0.02));
    }
  }
}
function knot(c: Ctx, main: number, alt: number): void {
  // écharpe enroulée autour du cou
  const s = shape([[-0.095, -0.035], [-0.09, 0.03], [0.0, 0.05], [0.085, 0.035], [0.1, -0.02], [0.05, -0.06], [-0.04, -0.062]], 0.04);
  cloth(c, s, main, { light: 0.1, seed: 301, decal: () => {
    c.fillStyle = css(alt);
    for (const x of [-0.05, 0.03]) c.fill(shape([[x, -0.08], [x + 0.022, -0.08], [x + 0.03, 0.07], [x + 0.008, 0.07]], 0.01).path);
  }, folds: [[[-0.08, 0.0], [0.0, -0.02], [0.085, 0.004]], [[-0.07, -0.03], [0.0, -0.045], [0.06, -0.03]]] });
}
const CAPE = 0.74, CAPE_W = 0.24;
function cape(c: Ctx, main: number, alt: number): void {
  const r = rng(311);
  const hem: Pt[] = [];
  // ourlet effiloché par les chutes
  for (let i = 0; i <= 14; i++) hem.push([CAPE - r() * 0.035 - (i % 5 === 2 ? 0.045 : 0), -CAPE_W + (i / 14) * CAPE_W * 2, 0.004]);
  const s = shape([[0, CAPE_W * 0.99, 0.01], [0, -CAPE_W * 0.99, 0.01], ...hem], 0.01);
  c.fillStyle = css(main);
  c.fill(s.path);
  clipped(c, s, () => {
    c.fillStyle = css(alt);
    c.fillRect(CAPE * 0.84, -1, 0.03, 2);
    c.fillRect(CAPE * 0.795, -1, 0.009, 2);
    // éclair-écusson au centre : deux flèches emboîtées, la marque du chantier
    at(c, CAPE * 0.45, 0, 0, () => {
      const k = shape([[-0.09, 0.0], [0.0, 0.1], [0.09, 0.0], [0.0, -0.1]], 0.012);
      c.fill(k.path);
      c.fillStyle = css(main);
      c.fill(shape([[-0.055, 0.012], [0.012, 0.058], [0.004, 0.012], [0.058, -0.008], [-0.012, -0.058], [-0.002, -0.012]], 0.002).path);
    });
    // plis longs, évasés du col vers l'ourlet
    for (let i = 0; i < 7; i++) {
      const y = -CAPE_W * 0.86 + (i / 6) * CAPE_W * 1.72;
      const p = line([[-0.02, y * 0.9], [CAPE * 0.5, y + (r() - 0.5) * 0.03], [CAPE + 0.02, y * 1.02 + (r() - 0.5) * 0.04]], 0.3);
      for (const [w, col, dy] of [[0.05, 'rgba(6,10,20,0.13)', 0], [0.026, 'rgba(6,10,20,0.17)', 0], [0.01, 'rgba(6,10,20,0.24)', 0], [0.016, 'rgba(255,246,228,0.13)', 0.03]] as const) {
        c.save();
        c.translate(0, dy);
        c.lineWidth = w;
        c.strokeStyle = col;
        c.stroke(p);
        c.restore();
      }
    }
    c.fillStyle = grad(c, 0, 0, CAPE, 0, [[0, 'rgba(6,10,20,0.5)'], [0.25, 'rgba(6,10,20,0.05)'], [1, 'rgba(255,246,228,0.1)']]);
    c.fillRect(0, -1, CAPE, 2);
  });
  edge(c, s, 0.006, 0.6);
}
function backpack(c: Ctx, main: number, alt: number): void {
  // repère du buste : y le long du dos, x vers l'avant ; le sac est derrière (x < 0)
  const roll = shape([[-0.3, 0.435], [-0.13, 0.45], [-0.12, 0.53], [-0.29, 0.52]], 0.045);
  cloth(c, roll, 0x6b7350, { light: 0, seed: 321, folds: [[[-0.29, 0.47], [-0.2, 0.48], [-0.13, 0.485]]] });
  const s = shape([[-0.12, 0.11], [-0.27, 0.105], [-0.33, 0.18], [-0.325, 0.36], [-0.27, 0.45], [-0.13, 0.46], [-0.105, 0.3]], 0.07);
  cloth(c, s, main, { light: -0.3, seed: 322, folds: [[[-0.32, 0.22], [-0.24, 0.2], [-0.16, 0.21]], [[-0.3, 0.38], [-0.22, 0.36], [-0.14, 0.38]]] });
  const pocket = shape([[-0.17, 0.13], [-0.29, 0.13], [-0.35, 0.17], [-0.345, 0.26], [-0.28, 0.285], [-0.17, 0.275]], 0.035);
  cloth(c, pocket, lit(main, -0.12), { light: -0.35, seed: 323 });
  stitch(c, line([[-0.18, 0.258], [-0.28, 0.265], [-0.33, 0.245]], 0.03));
  for (const y of [0.17, 0.33]) {
    rubber(c, shape([[-0.34, y + 0.045], [-0.12, y + 0.05], [-0.12, y + 0.068], [-0.34, y + 0.063]], 0.004), 0x3a2a1c);
    metal(c, rect(-0.265, y + 0.041, 0.026, 0.03, 0.006), 0xc9a35a);
  }
  // gourde et clé à molette
  metal(c, shape([[-0.155, 0.1], [-0.105, 0.1], [-0.1, 0.19], [-0.115, 0.215], [-0.145, 0.215], [-0.16, 0.19]], 0.016), mix(alt, 0x9aa3a8, 0.35), { a: 0 });
  cast(c, rect(-0.142, 0.212, 0.026, 0.02, 0.005), 0x22262a);
  at(c, -0.235, 0.44, 0.25, () => {
    tube(c, line([[0, -0.02], [0, 0.13]]), 0.017, STEEL);
    metal(c, shape([[-0.024, 0.12], [0.02, 0.12], [0.026, 0.165], [0.008, 0.172], [0.004, 0.146], [-0.01, 0.146], [-0.012, 0.172], [-0.03, 0.162]], 0.006), STEEL);
  });
}
function straps(c: Ctx): void {
  c.lineCap = 'round';
  for (const [w, col] of [[0.034, '#0b0d10'], [0.026, '#3a2a1c']] as const) {
    c.lineWidth = w;
    c.strokeStyle = col;
    c.stroke(line([[-0.1, 0.52], [-0.01, 0.575], [0.07, 0.5], [0.06, 0.33], [-0.02, 0.2], [-0.12, 0.16]], 0.09));
  }
  stitch(c, line([[-0.1, 0.52], [-0.01, 0.575], [0.07, 0.5], [0.06, 0.33], [-0.02, 0.2], [-0.12, 0.16]], 0.09), 'rgba(245,220,175,0.5)');
}
function duck(c: Ctx): void {
  const Y = 0xf7c81e;
  const body = shape([[-0.115, 0.075], [-0.08, 0.06], [-0.03, 0.082], [0.03, 0.08], [0.074, 0.05], [0.07, 0.012], [0.03, -0.006], [-0.05, -0.006], [-0.088, 0.022]], 0.05);
  painted(c, body, Y, { gloss: 1.2, seed: 331 });
  const wing = shape([[-0.075, 0.058], [-0.02, 0.066], [0.022, 0.044], [0.0, 0.02], [-0.046, 0.022]], 0.026);
  painted(c, wing, lit(Y, -0.08), { gloss: 1, seed: 332 });
  // cou : raccorde la tête au corps, sinon le jouet a l'air cassé en deux
  painted(c, shape([[0.018, 0.045], [0.074, 0.04], [0.08, 0.1], [0.02, 0.1]], 0.02), Y, { gloss: 0.6, seed: 335, shadow: false });
  const beak = shape([[0.082, 0.128], [0.132, 0.119], [0.14, 0.104], [0.09, 0.094]], 0.012);
  c.fillStyle = grad(c, 0, 0.128, 0, 0.094, [[0, '#ff9a4a'], [1, '#d9561a']]);
  c.fill(beak.path);
  edge(c, beak, 0.004, 0.6);
  painted(c, disc(0.05, 0.112, 0.048), Y, { gloss: 1.3, seed: 334 });
  c.strokeStyle = 'rgba(120,40,10,0.8)';
  c.lineWidth = 0.004;
  c.stroke(line([[0.088, 0.111], [0.13, 0.11]]));
  c.fillStyle = '#ffffff';
  c.fill(disc(0.066, 0.13, 0.0155).path);
  c.fillStyle = '#14181c';
  c.fill(disc(0.071, 0.131, 0.0088).path);
  c.fillStyle = '#ffffff';
  c.fill(disc(0.074, 0.1345, 0.003).path);
  // collier de serrage sur le guidon
  metal(c, rect(-0.03, -0.022, 0.05, 0.016, 0.004), STEEL);
}
function squeak(c: Ctx): void {
  // « couic » : trois arcs et deux gouttes de mouvement
  c.lineCap = 'round';
  for (const [w, col] of [[0.02, 'rgba(14,20,26,0.85)'], [0.011, '#fff6dc']] as const) {
    c.strokeStyle = col;
    c.lineWidth = w;
    for (const [r, a] of [[0.05, 0.42], [0.09, 0.5], [0.13, 0.56]]) {
      c.beginPath();
      c.arc(0, 0, r, -a, a);
      c.stroke();
    }
  }
}
function pennant(c: Ctx, main: number, alt: number): void {
  const s = shape([[0, 0.075, 0.004], [0.25, 0.0, 0.006], [0, -0.075, 0.004]], 0.004);
  c.fillStyle = css(main);
  c.fill(s.path);
  clipped(c, s, () => {
    c.fillStyle = css(alt);
    c.fillRect(0.05, -0.1, 0.036, 0.2);
    c.fillStyle = grad(c, 0, 0.075, 0, -0.075, [[0, 'rgba(255,246,228,0.35)'], [0.5, 'rgba(255,246,228,0)'], [1, 'rgba(6,10,20,0.5)']]);
    c.fillRect(0, -0.09, 0.3, 0.18);
    for (const x of [0.025, 0.11, 0.17]) {
      c.fillStyle = 'rgba(6,10,20,0.2)';
      c.fillRect(x, -0.1, 0.014, 0.2);
    }
  });
  edge(c, s, 0.005, 0.6);
}
function whip(c: Ctx): void {
  // tige : dessinée à plat, la bande l'étire sur toute la longueur
  c.fillStyle = grad(c, 0, 0.012, 0, -0.012, [[0, 'rgba(5,8,12,0)'], [0.18, 'rgba(5,8,12,0.95)'], [0.3, '#f3efe4'], [0.55, '#8d959a'], [0.8, 'rgba(5,8,12,0.95)'], [1, 'rgba(5,8,12,0)']]);
  c.fillRect(0, -0.012, 0.3, 0.024);
}

const SCARF = 0.62, SCARF_W = 0.055;
const ANTENNA = 1.05;
export function addAccessory(atlas: Atlas, id: AccessoryId, main: number, second: number): void {
  const alt = main === second ? mix(main, luma(main) > 0.45 ? 0x10161c : 0xf2ead8, 0.6) : second;
  if (id === 'scarf') {
    atlas.add('scarf', [0, -SCARF_W, SCARF, SCARF_W], (c) => scarf(c, main, alt, SCARF, SCARF_W));
    atlas.add('fringe', [-0.012, -0.075, 0.06, 0.075], (c) => fringe(c, main, SCARF_W));
    atlas.add('knot', [-0.11, -0.075, 0.115, 0.065], (c) => knot(c, main, alt));
  } else if (id === 'cape') {
    atlas.add('cape', [0, -CAPE_W, CAPE, CAPE_W], (c) => cape(c, main, alt));
    atlas.add('knot', [-0.11, -0.075, 0.115, 0.065], (c) => {
      cloth(c, shape([[-0.095, -0.03], [-0.09, 0.03], [0.0, 0.046], [0.085, 0.03], [0.095, -0.02], [0.03, -0.05], [-0.05, -0.05]], 0.04), main, { light: 0.1, seed: 312, folds: [[[-0.08, 0.0], [0.0, -0.016], [0.08, 0.004]]] });
      metal(c, disc(0.06, -0.02, 0.024), 0xd6a24c, { shine: 1 });
      bolt(c, 0.06, -0.02, 0.01, 0xd6a24c);
    });
  } else if (id === 'backpack') {
    atlas.add('pack', [-0.38, 0.06, -0.06, 0.66], (c) => backpack(c, main, alt));
    atlas.add('straps', [-0.16, 0.12, 0.12, 0.62], straps);
  } else if (id === 'duck') {
    atlas.add('duck', [-0.14, -0.04, 0.16, 0.19], duck);
    atlas.add('squeak', [-0.02, -0.1, 0.16, 0.1], squeak);
  } else if (id === 'antenna') {
    atlas.add('whip', [0, -0.012, 0.3, 0.012], whip);
    atlas.add('pennant', [-0.01, -0.085, 0.26, 0.085], (c) => pennant(c, main, alt));
    atlas.add('mount', [-0.04, -0.03, 0.04, 0.06], (c) => {
      rubber(c, shape([[-0.026, -0.02], [0.026, -0.02], [0.012, 0.05], [-0.012, 0.05]], 0.008));
      metal(c, rect(-0.03, -0.026, 0.06, 0.014, 0.004), STEEL);
      speckle(c, rect(-0.03, -0.026, 0.06, 0.014), 341, 0.1);
      inner(c, disc(0, 0.045, 0.012), 'rgba(0,0,0,0.5)', 0, 0.004, 0.006);
    });
  }
}

// ───────────────────────── animation ─────────────────────────
/** Corde de Verlet, en mètres et dans le repère du monde. */
class Chain {
  readonly pts: Float32Array;
  private readonly old: Float32Array;
  private ready = false;
  constructor(readonly n: number, private readonly seg: number) {
    this.pts = new Float32Array(n * 2);
    this.old = new Float32Array(n * 2);
  }
  /** Tout raccrocher d'un coup : première image, réapparition au checkpoint. */
  private snap(a: V, dx: number, dy: number): void {
    for (let i = 0; i < this.n; i++) {
      this.pts[i * 2] = this.old[i * 2] = a.x + dx * i * this.seg;
      this.pts[i * 2 + 1] = this.old[i * 2 + 1] = a.y + dy * i * this.seg;
    }
    this.ready = true;
  }
  /** wind = vitesse de l'air vue du monde (m/s), push repousse un point hors du pilote et de la moto */
  step(a: V, h: number, wind: V, t: number, o: { drag: number; gravity: number; flutter: number; push?: (p: V) => void }): void {
    const { pts, old, n, seg } = this;
    if (!this.ready || Math.hypot(pts[0] - a.x, pts[1] - a.y) > 1.5) this.snap(a, -0.7, -0.7);
    const p: V = { x: 0, y: 0 };
    for (let i = 1; i < n; i++) {
      const k = i * 2;
      const vx = (pts[k] - old[k]) / h, vy = (pts[k + 1] - old[k + 1]) / h;
      const rx = wind.x - vx, ry = wind.y - vy;
      const sp = Math.min(20, Math.hypot(rx, ry));
      // battement perpendiculaire au vent, plus nerveux avec la vitesse
      const f = Math.sin(t * (7 + sp * 0.9) - i * 0.95) * o.flutter * sp;
      const ax = rx * o.drag + (-ry / (sp + 1)) * f;
      const ay = ry * o.drag + (rx / (sp + 1)) * f - o.gravity;
      old[k] = pts[k];
      old[k + 1] = pts[k + 1];
      pts[k] += clamp(vx * 0.995 + ax * h, -40, 40) * h;
      pts[k + 1] += clamp(vy * 0.995 + ay * h, -40, 40) * h;
    }
    pts[0] = old[0] = a.x;
    pts[1] = old[1] = a.y;
    for (let it = 0; it < 6; it++)
      for (let i = 1; i < n; i++) {
        const k = i * 2;
        const dx = pts[k] - pts[k - 2], dy = pts[k + 1] - pts[k - 1];
        const d = Math.hypot(dx, dy) || 1e-6;
        const e = (d - seg) / d;
        const w = i === 1 ? 1 : 0.5;
        pts[k] -= dx * e * w;
        pts[k + 1] -= dy * e * w;
        if (i > 1) {
          pts[k - 2] += dx * e * 0.5;
          pts[k - 1] += dy * e * 0.5;
        }
        if (o.push) {
          p.x = pts[k];
          p.y = pts[k + 1];
          o.push(p);
          pts[k] = p.x;
          pts[k + 1] = p.y;
        }
      }
  }
}
/** Ressort amorti à une dimension. */
export class Spring {
  x = 0;
  v = 0;
  constructor(private readonly k: number, private readonly d: number) {}
  step(target: number, h: number): number {
    this.v += ((target - this.x) * this.k - this.v * this.d) * h;
    this.x += this.v * h;
    return this.x;
  }
}

export interface AccessoryFrame {
  joints: Joints;
  chassis: Pose;
  /** vitesse de la moto */
  vx: number;
  vy: number;
  top: readonly (readonly [number, number])[];
  tail: V;
  duck: V;
  crashed: boolean;
  /** choc ressenti cette image, 0..1 */
  bump: number;
  horn: boolean;
}
const H = 1 / 120;

/** Accessoire vivant : ses pièces se rangent dans les couches fournies par la moto. */
export class Accessory {
  /** derrière le buste */
  readonly behind = new Container();
  /** devant le buste, sous les bras */
  readonly over = new Container();
  /** fixé à la moto, repère châssis */
  readonly mounted = new Container();
  private readonly chain: Chain | null = null;
  private readonly ribbon: Ribbon | null = null;
  private readonly parts: Record<string, Sprite> = {};
  private readonly sway = new Spring(210, 5);
  private readonly squash = new Spring(620, 15);
  private squeakT = 0;
  private acc = 0;
  private prevVx = 0;
  private prevVy = 0;

  constructor(readonly id: AccessoryId, private readonly atlas: Parts) {
    const add = (to: Container, ...names: string[]) => {
      for (const n of names) to.addChild((this.parts[n] = sprite(atlas[n])));
    };
    if (id === 'scarf') {
      this.chain = new Chain(12, SCARF / 11);
      this.ribbon = new Ribbon(atlas.scarf.texture, 12);
      this.over.addChild(this.ribbon.mesh);
      add(this.over, 'fringe', 'knot');
    } else if (id === 'cape') {
      this.chain = new Chain(10, CAPE / 9);
      this.ribbon = new Ribbon(atlas.cape.texture, 10, 2);
      this.behind.addChild(this.ribbon.mesh);
      add(this.over, 'knot');
    } else if (id === 'backpack') {
      add(this.behind, 'pack');
      add(this.over, 'straps');
    } else if (id === 'duck') {
      add(this.mounted, 'duck', 'squeak');
      this.parts.squeak.alpha = 0;
    } else if (id === 'antenna') {
      this.ribbon = new Ribbon(atlas.whip.texture, 9);
      this.mounted.addChild(this.ribbon.mesh);
      add(this.mounted, 'pennant', 'mount');
    }
  }

  update(f: AccessoryFrame, dt: number, t: number): void {
    const { joints: j } = f;
    this.acc = Math.min(this.acc + dt, 0.1);
    const steps = Math.floor(this.acc / H);
    this.acc -= steps * H;
    const ax = dt > 0 ? clamp((f.vx - this.prevVx) / dt, -60, 60) : 0;
    const ay = dt > 0 ? clamp((f.vy - this.prevVy) / dt, -60, 60) : 0;
    this.prevVx = f.vx;
    this.prevVy = f.vy;
    if (this.chain) this.fabric(f, steps, t);
    else if (this.id === 'backpack') {
      // le sac suit le buste avec un temps de retard et saute à la réception
      for (let i = 0; i < steps; i++) this.sway.step(clamp(ay * 0.0009, -0.035, 0.035), H);
      const a = Math.atan2(j.shoulder.y - j.hip.y, j.shoulder.x - j.hip.x) - Math.PI / 2;
      for (const n of ['pack', 'straps']) {
        const s = this.parts[n];
        s.rotation = a + (n === 'pack' ? this.sway.x * 1.6 : 0);
        s.position.set(j.hip.x, j.hip.y);
        if (n === 'pack') s.position.set(j.hip.x - Math.sin(a) * this.sway.x, j.hip.y + Math.cos(a) * this.sway.x);
      }
    } else if (this.id === 'duck') this.quack(f, steps, dt, t);
    else if (this.id === 'antenna') this.whipUpdate(f, steps, ax, ay, t);
  }

  private fabric(f: AccessoryFrame, steps: number, t: number): void {
    const { joints: j } = f;
    const isCape = this.id === 'cape';
    // attache : nuque, juste sous le casque
    const nx = j.head.x - j.shoulder.x, ny = j.head.y - j.shoulder.y;
    const knot = { x: j.shoulder.x + nx * 0.22, y: j.shoulder.y + ny * 0.22 };
    const a = Math.atan2(ny, nx) - Math.PI / 2;
    const back = isCape ? 0.05 : 0.07;
    const anchor = { x: knot.x - Math.cos(a) * back, y: knot.y - Math.sin(a) * back };
    const radius = isCape ? 0.17 : 0.15;
    const push = (p: V): void => {
      // hors du buste (capsule hanche-épaule)
      const dx = j.shoulder.x - j.hip.x, dy = j.shoulder.y - j.hip.y;
      const k = clamp(((p.x - j.hip.x) * dx + (p.y - j.hip.y) * dy) / (dx * dx + dy * dy), 0, 0.86);
      const cx = p.x - (j.hip.x + dx * k), cy = p.y - (j.hip.y + dy * k);
      const d = Math.hypot(cx, cy) || 1e-6;
      // la cape repose sur le dos : un pan passé devant la poitrine est ramené de l'autre côté
      const front = cx * dy - cy * dx > 0;
      if (isCape && front && !f.crashed && d < 0.6) {
        const l = Math.hypot(dx, dy) || 1;
        p.x += -(dy / l) * radius - cx;
        p.y += (dx / l) * radius - cy;
      } else if (d < radius) {
        p.x += (cx / d) * (radius - d);
        p.y += (cy / d) * (radius - d);
      }
      if (f.crashed) return;
      // et posé sur la selle ou le garde-boue plutôt qu'à travers la roue
      const l = toLocal(f.chassis, p.x, p.y);
      if (l.x > -0.95 && l.x < 0.3) {
        const floor = profile(f.top, l.x) + 0.03;
        if (l.y < floor && l.y > floor - 0.4) toWorld(f.chassis, l.x, floor, p);
      }
    };
    for (let i = 0; i < steps; i++)
      this.chain!.step(anchor, H, { x: -0.7 + Math.sin(t * 0.7) * 0.6, y: 0.15 * Math.sin(t * 1.3) }, t, isCape ? { drag: 4.2, gravity: 9, flutter: 1.5, push } : { drag: 3.4, gravity: 8, flutter: 2.1, push });
    const n = this.chain!.n;
    const pts = this.chain!.pts;
    if (isCape) {
      // étroite au col, évasée ensuite ; la houle fait respirer la largeur
      const w = (i: number) => {
        const u = i / (n - 1);
        return (0.055 + 0.15 * Math.sqrt(u) + 0.035 * u) * (1 + 0.1 * Math.sin(t * 5 - i * 0.8));
      };
      this.ribbon!.shape(pts, (i) => w(i) * 0.72, (i) => w(i) * 1.12);
    } else {
      this.ribbon!.shape(pts, (i) => SCARF_W * (0.8 + 0.25 * Math.sin(t * 9 - i * 0.9) * (i / n)));
      const e = (n - 1) * 2;
      const fr = this.parts.fringe;
      fr.position.set(pts[e], pts[e + 1]);
      fr.rotation = Math.atan2(pts[e + 1] - pts[e - 1], pts[e] - pts[e - 2]);
    }
    const k = this.parts.knot;
    k.position.set(knot.x, knot.y);
    k.rotation = a;
  }
  private quack(f: AccessoryFrame, steps: number, dt: number, t: number): void {
    if ((f.bump > 0.25 || f.horn) && this.squeakT <= 0) {
      this.squash.v += 7 + f.bump * 5;
      this.squeakT = 0.45;
    }
    this.squeakT = Math.max(0, this.squeakT - dt);
    for (let i = 0; i < steps; i++) this.squash.step(0, H);
    const q = clamp(this.squash.x, -0.4, 0.55);
    const d = this.parts.duck;
    stretch(d, this.atlas.duck, 1 + q * 0.7, 1 - q);
    d.position.set(f.duck.x, f.duck.y);
    d.rotation = q * 0.35 + Math.sin(t * 13) * 0.02;
    const s = this.parts.squeak;
    const k = this.squeakT / 0.45;
    s.alpha = Math.min(1, k * 2.4);
    s.position.set(f.duck.x + 0.15, f.duck.y + 0.115 * (1 - q));
    stretch(s, this.atlas.squeak, 1.35 - k * 0.7, 1.35 - k * 0.7);
  }

  private whipUpdate(f: AccessoryFrame, steps: number, ax: number, ay: number, t: number): void {
    const c = Math.cos(f.chassis.a), s = Math.sin(f.chassis.a);
    // force d'inertie et vent projetés en travers de la tige (repère châssis)
    const across = -(ax * c + ay * s) * 0.013 - (f.vx * c + f.vy * s) * 0.026 - s * 0.22;
    for (let i = 0; i < steps; i++) this.sway.step(clamp(across, -1.1, 1.1), H);
    const bend = clamp(this.sway.x, -1.5, 1.5);
    const n = this.ribbon!.n;
    const pts: number[] = [];
    let x = f.tail.x, y = f.tail.y + 0.03, a = Math.PI / 2 + 0.12;
    for (let i = 0; i < n; i++) {
      pts.push(x, y);
      x += Math.cos(a) * (ANTENNA / (n - 1));
      y += Math.sin(a) * (ANTENNA / (n - 1));
      // courbure croissante vers la pointe, plus souple
      a -= (bend * (0.5 + i / n)) / (n - 1) + Math.sin(t * 21 + i) * 0.003;
    }
    this.ribbon!.shape(pts, (i) => 0.017 - i * 0.0008);
    this.parts.mount.position.set(f.tail.x, f.tail.y);
    const e = (n - 1) * 2;
    const p = this.parts.pennant;
    p.position.set(pts[e], pts[e + 1] - 0.03);
    // le fanion flotte dos au vent : vers l'arrière quand on roule, tombant à l'arrêt
    const speed = Math.hypot(f.vx, f.vy);
    const wind = Math.atan2(-f.vy - 0.5, -f.vx - 0.8) - f.chassis.a;
    p.rotation = wind + Math.sin(t * (6 + speed)) * 0.16;
    stretch(p, this.atlas.pennant, 0.85 + 0.12 * Math.sin(t * (9 + speed) + 1), 1);
  }

  destroy(): void {
    this.ribbon?.destroy();
    this.behind.destroy({ children: true });
    this.over.destroy({ children: true });
    this.mounted.destroy({ children: true });
  }
}
