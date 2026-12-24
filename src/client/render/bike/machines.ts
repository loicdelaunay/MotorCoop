import type { BikeId } from '@shared/types';
import { GEO } from '@shared/bikes';
import { PAINTS, type PlayerLook } from '@shared/cosmetics';
import type { Atlas } from './atlas';
import { drawDecal, numberPlate, pinstripe, type DecalArea, type DecalInk } from './decals';
import { drawExhaust, drawFlap, exhaustTip, type Pipes } from './exhausts';
import {
  ALLOY, at, bolt, cast, CHROME, clipped, css, DARK, disc, drop, edge, glow, GOLD, grad, grime, inner, line, lit, luma, metal, mix, painted, rect, rng, rubber,
  shape, STEEL, stitch, tube, type Ctx, type Pt,
} from './paint';

/** Points d'attache dans le repère châssis : l'animation s'appuie dessus, le dessin aussi. */
export interface Machine {
  /** bras oscillant : axe sur le cadre ; il tourne autour et suit l'axe de roue */
  pivot: Vec2;
  /** amortisseur : haut fixé au cadre, bas à cette fraction du bras (et décalage vers le haut) */
  shock: { top: Vec2; along: number; up: number; len: number; front: boolean };
  /** fourche : distances le long de l'axe de débattement depuis l'axe de roue au repos */
  fork: { low: number; clamp: number; top: number; usd: boolean; /** longueur de repos du soufflet, 0 = aucun */ gaiter: number };
  headlight: Vec2 & { a: number };
  taillight: Vec2 & { a: number };
  /** profil du dessus (selle, réservoir, garde-boue) : le bassin ne passe pas au travers */
  top: readonly (readonly [number, number])[];
  /** support d'antenne et de canard */
  tail: Vec2;
  duck: Vec2;
  /** amplitude des vibrations du moteur */
  shake: number;
  pipes: Pipes;
  /** bout du pot et direction du souffle */
  tip(kind: PlayerLook['exhaust']): { x: number; y: number; a: number };
}
interface Vec2 {
  x: number;
  y: number;
}

export const FORK_DIR = { x: GEO.frontAxis.x, y: GEO.frontAxis.y };
/** Inclinaison de la fourche par rapport à la verticale du châssis. */
export const RAKE = Math.atan2(FORK_DIR.y, FORK_DIR.x) - Math.PI / 2;
/** Point de l'axe de direction, à la distance t de l'axe de roue au repos. */
export const onFork = (t: number, side = 0): [number, number] => [
  GEO.front.x + FORK_DIR.x * t + FORK_DIR.y * side,
  GEO.front.y + FORK_DIR.y * t - FORK_DIR.x * side,
];

const GAITER = 0.3;
const PARTS: Record<BikeId, Omit<Machine, 'tip'>> = {
  puce: {
    pivot: { x: -0.14, y: -0.11 },
    shock: { top: { x: -0.17, y: 0.13 }, along: 0.34, up: 0.03, len: 0.27, front: false },
    fork: { low: 0.33, clamp: 0.63, top: 0.79, usd: false, gaiter: 0 },
    headlight: { x: 0.553, y: 0.415, a: -0.12 },
    taillight: { x: -0.965, y: 0.44, a: Math.PI - 0.1 },
    top: [[0.4, 0.47], [0.2, 0.41], [0, 0.32], [-0.2, 0.31], [-0.5, 0.33], [-0.95, 0.44]],
    tail: { x: -0.86, y: 0.425 },
    duck: { x: 0.45, y: 0.55 },
    shake: 0.8,
    pipes: { port: { x: 0.17, y: 0.07 }, bend: 0.1, hanger: { x: -0.2, y: 0.09 }, a: 2.72, size: 0.85, stack: { x: -0.62, y: 0.3 } },
  },
  mistral: {
    pivot: { x: -0.14, y: -0.11 },
    shock: { top: { x: -0.16, y: 0.16 }, along: 0.4, up: 0.035, len: 0.31, front: false },
    fork: { low: 0.27, clamp: 0.6, top: 0.8, usd: true, gaiter: 0 },
    headlight: { x: 0.592, y: 0.405, a: -0.12 },
    taillight: { x: -0.99, y: 0.462, a: Math.PI - 0.1 },
    top: [[0.4, 0.5], [0.2, 0.5], [0, 0.41], [-0.15, 0.34], [-0.34, 0.315], [-0.55, 0.345], [-0.98, 0.46]],
    tail: { x: -0.84, y: 0.43 },
    duck: { x: 0.46, y: 0.585 },
    shake: 1,
    pipes: { port: { x: 0.2, y: 0.13 }, bend: 0.13, hanger: { x: -0.24, y: 0.1 }, a: 2.74, size: 1, stack: { x: -0.64, y: 0.3 } },
  },
  mule: {
    pivot: { x: -0.15, y: -0.12 },
    shock: { top: { x: -0.42, y: 0.25 }, along: 0.86, up: 0.02, len: 0.46, front: true },
    fork: { low: 0.29, clamp: 0.6, top: 0.8, usd: false, gaiter: GAITER },
    headlight: { x: 0.637, y: 0.425, a: -0.1 },
    taillight: { x: -0.955, y: 0.245, a: Math.PI + 0.1 },
    top: [[0.4, 0.5], [0.3, 0.55], [0.1, 0.53], [-0.08, 0.4], [-0.34, 0.33], [-0.6, 0.345], [-0.95, 0.25]],
    tail: { x: -0.74, y: 0.34 },
    duck: { x: 0.47, y: 0.58 },
    shake: 1.7,
    pipes: { port: { x: 0.27, y: 0.18 }, bend: 0.12, hanger: { x: -0.22, y: 0.1 }, a: 2.95, size: 1.2, stack: { x: -0.7, y: 0.3 } },
  },
};

const withTip = (b: BikeId): Machine => ({ ...PARTS[b], tip: (k) => exhaustTip(k, PARTS[b].pipes) });
export const MACHINES: Record<BikeId, Machine> = { puce: withTip('puce'), mistral: withTip('mistral'), mule: withTip('mule') };

const LEATHER = 0x6a4128;

// ───────────────────────── organes communs ─────────────────────────
/** Carter rond nervuré avec ses vis. */
function cover(c: Ctx, x: number, y: number, r: number, base: number, o: { bolts?: number; ribs?: number; ring?: number } = {}): void {
  const s = disc(x, y, r);
  cast(c, s, base);
  c.strokeStyle = 'rgba(4,8,12,0.55)';
  c.lineWidth = 0.004;
  c.beginPath();
  c.arc(x, y, r * 0.74, 0, 7);
  c.stroke();
  c.strokeStyle = 'rgba(255,248,232,0.28)';
  c.lineWidth = 0.003;
  c.beginPath();
  c.arc(x, y - 0.002, r * 0.74, 0.5, 3.4);
  c.stroke();
  for (let i = 0; i < (o.ribs ?? 0); i++) {
    const a = (i / o.ribs!) * Math.PI * 2;
    c.strokeStyle = 'rgba(4,8,12,0.4)';
    c.lineWidth = 0.006;
    c.beginPath();
    c.moveTo(x + Math.cos(a) * r * 0.26, y + Math.sin(a) * r * 0.26);
    c.lineTo(x + Math.cos(a) * r * 0.66, y + Math.sin(a) * r * 0.66);
    c.stroke();
  }
  if (o.ring !== undefined) {
    c.strokeStyle = css(o.ring);
    c.lineWidth = r * 0.12;
    c.beginPath();
    c.arc(x, y, r * 0.5, 0, 7);
    c.stroke();
  }
  const n = o.bolts ?? 6;
  for (let i = 0; i < n; i++) bolt(c, x + Math.cos(i * (6.283 / n) + 0.3) * r * 0.87, y + Math.sin(i * (6.283 / n) + 0.3) * r * 0.87, r * 0.07);
}
/** Cylindre à ailettes : chaque ailette est une lame claire au-dessus d'un creux noir. */
function fins(c: Ctx, x: number, y: number, a: number, w: number, h: number, n: number, base: number, bulge = 0.012): void {
  at(c, x, y, a, () => {
    const core = rect(-w / 2 + bulge, 0, w - bulge * 2, h, 0.01);
    drop(c, rect(-w / 2, 0, w, h, 0.01), 0.6);
    c.fillStyle = '#0d1013';
    c.fill(core.path);
    const p = h / n;
    for (let i = 0; i < n; i++) {
      const k = 1 - Math.abs((i + 0.5) / n - 0.45) * 0.24;
      const s = rect((-w / 2) * k, i * p + p * 0.24, w * k, p * 0.6, p * 0.26);
      c.fillStyle = grad(c, -w / 2, 0, w / 2, 0, [
        [0, css(lit(base, 0.2))],
        [0.22, css(lit(base, 0.62))],
        [0.45, css(lit(base, 0.05))],
        [1, css(lit(base, -0.6))],
      ]);
      c.fill(s.path);
      c.fillStyle = 'rgba(255,250,240,0.4)';
      c.fillRect((-w / 2) * k + 0.006, i * p + p * 0.72, w * k - 0.012, p * 0.09);
    }
    c.fillStyle = grad(c, 0, h, 0, 0, [[0, 'rgba(4,7,12,0)'], [1, 'rgba(4,7,12,0.5)']]);
    c.fillRect(-w / 2, 0, w, h);
  });
}
/** Guidon vu de côté : pontet, tube, poignée exactement centrée sur GEO.bars, levier. */
function handlebar(c: Ctx, m: Machine, color: number, guard: number | null, brace: boolean): void {
  const [tx, ty] = onFork(m.fork.top + 0.03);
  const { x, y } = GEO.bars;
  tube(c, line([[tx, ty], [tx + 0.012, ty + 0.04], [x + 0.045, y + 0.012], [x, y]], 0.03), 0.02, color);
  if (brace) tube(c, line([[tx + 0.02, ty + 0.005], [x + 0.055, y + 0.032]], 0.01), 0.012, color);
  // mousse de guidon et pontet
  rubber(c, shape([[tx - 0.03, ty + 0.012], [tx + 0.035, ty - 0.006], [tx + 0.042, ty + 0.03], [tx - 0.022, ty + 0.05]], 0.012));
  // levier et maître-cylindre
  tube(c, line([[x + 0.03, y + 0.014], [x + 0.075, y + 0.002], [x + 0.1, y - 0.035]], 0.04), 0.0095, ALLOY);
  metal(c, shape([[x + 0.022, y + 0.004], [x + 0.055, y - 0.002], [x + 0.062, y + 0.024], [x + 0.028, y + 0.032]], 0.006), DARK);
  if (guard !== null) {
    const s = shape([[x + 0.05, y + 0.062], [x + 0.095, y + 0.04], [x + 0.118, y - 0.02], [x + 0.105, y - 0.075], [x + 0.082, y - 0.07], [x + 0.09, y - 0.015], [x + 0.07, y + 0.022]], 0.03);
    painted(c, s, guard, { seed: 9 });
  }
  // poignée vue presque de bout
  rubber(c, disc(x, y, 0.021));
  c.fillStyle = '#4b5157';
  c.beginPath();
  c.arc(x, y, 0.011, 0, 7);
  c.fill();
}
/** Tés de fourche, vissés sur la colonne de direction. */
function clamps(c: Ctx, m: Machine, base: number, w: number): void {
  for (const t of [m.fork.clamp, m.fork.top - 0.02])
    at(c, ...onFork(t), RAKE, () => {
      const s = shape([[-w, -0.018], [w * 0.72, -0.018], [w * 0.72, 0.018], [-w, 0.018]], 0.012);
      metal(c, s, base, { shine: 0.45 });
      bolt(c, w * 0.42, 0, 0.007);
    });
}
/** Repose-pied cranté, centré sur GEO.pegs. */
function peg(c: Ctx): void {
  const { x, y } = GEO.pegs;
  const s = rect(x - 0.045, y - 0.024, 0.09, 0.024, 0.006);
  metal(c, s, STEEL);
  c.fillStyle = '#161a1e';
  for (let i = 0; i < 5; i++) c.fillRect(x - 0.036 + i * 0.017, y - 0.006, 0.007, 0.007);
}
function lens(c: Ctx, x: number, y: number, rx: number, ry: number, a: number): void {
  at(c, x, y, a, () => {
    const s = disc(0, 0, rx, ry);
    c.fillStyle = '#11161b';
    c.fill(disc(0, 0, rx + 0.006, ry + 0.006).path);
    const g = c.createRadialGradient(rx * 0.1, 0, 0, 0, 0, ry);
    g.addColorStop(0, '#fffdf2');
    g.addColorStop(0.5, '#ffeec0');
    g.addColorStop(1, '#c79a55');
    c.fillStyle = g;
    c.fill(s.path);
    inner(c, s, 'rgba(60,40,10,0.55)', 0, 0.004, 0.006);
  });
}
function tailLamp(c: Ctx, m: Machine, w: number, h: number): void {
  at(c, m.taillight.x + 0.012, m.taillight.y - 0.004, m.taillight.a - Math.PI, () => {
    const s = rect(-w / 2, -h / 2, w, h, 0.007);
    c.fillStyle = grad(c, 0, h / 2, 0, -h / 2, [[0, '#ff8a70'], [0.45, '#e2301c'], [1, '#74120b']]);
    c.fill(s.path);
    edge(c, s, 0.004, 0.8);
  });
}
/** Sabot moteur en tôle, percé et griffé par les rochers. */
function skid(c: Ctx, pts: readonly Pt[], seed: number): void {
  const s = shape(pts, 0.03);
  metal(c, s, ALLOY, { shine: 0.35 });
  const r = rng(seed);
  clipped(c, s, () => {
    c.lineWidth = 0.0022;
    for (let i = 0; i < 26; i++) {
      const x = s.x0 + r() * (s.x1 - s.x0), y = s.y0 + r() * (s.y1 - s.y0) * 0.8;
      c.strokeStyle = r() < 0.5 ? 'rgba(255,255,255,0.35)' : 'rgba(10,14,18,0.4)';
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + 0.03 + r() * 0.05, y + (r() - 0.5) * 0.02);
      c.stroke();
    }
  });
  grime(c, s, 0.7, seed);
}
const plug = (c: Ctx, x: number, y: number, ex: number, ey: number) => {
  c.lineCap = 'round';
  c.strokeStyle = '#0c0e10';
  c.lineWidth = 0.011;
  c.stroke(line([[x, y], [(x + ex) / 2 + 0.03, (y + ey) / 2 + 0.03], [ex, ey]], 0.05));
  c.strokeStyle = 'rgba(200,60,40,0.9)';
  c.lineWidth = 0.006;
  c.stroke(line([[x, y], [(x + ex) / 2 + 0.03, (y + ey) / 2 + 0.03], [ex, ey]], 0.05));
};

// ───────────────────────── Puce 125 : une lame fine posée sur un treillis ─────────────────────────
function puce(c: Ctx, k: Livery): void {
  const m = MACHINES.puce;
  const frame = luma(k.accent) < 0.25 ? 0x8f989d : k.accent;
  drawExhaust(c, k.exhaust, m.pipes, 'puce', false);
  // treillis
  const T = (pts: readonly Pt[], w = 0.021) => tube(c, line(pts, 0.05), w, frame);
  T([[-0.04, 0.17], [-0.3, 0.235], [-0.52, 0.3]], 0.016);
  T([[-0.12, 0.0], [-0.28, 0.13], [-0.44, 0.27]], 0.016);
  T([[0.45, 0.31], [0.3, 0.06], [0.2, -0.18]]);
  T([[0.45, 0.4], [0.2, 0.26], [-0.05, 0.12], [-0.14, -0.1]], 0.026);
  T([[0.37, 0.355], [0.36, 0.17]], 0.013);
  T([[0.21, 0.265], [0.36, 0.17]], 0.013);
  T([[0.21, 0.265], [0.27, 0.0]], 0.013);
  T([[0.05, 0.175], [0.2, 0.1]], 0.013);
  // boîte à air noire sous la selle
  cast(c, shape([[-0.1, 0.24], [-0.36, 0.26], [-0.32, 0.17], [-0.16, 0.1]], 0.03), 0x23272b);
  skid(c, [[0.27, -0.1], [0.245, -0.2], [0.13, -0.265], [-0.1, -0.255], [-0.16, -0.2], [-0.05, -0.2], [0.18, -0.16]], 4);
  cast(c, shape([[-0.13, -0.02], [0.0, 0.02], [0.13, 0.0], [0.21, -0.08], [0.18, -0.19], [0.02, -0.225], [-0.11, -0.19], [-0.15, -0.11]], 0.03), 0x6f777b);
  fins(c, 0.095, -0.01, -0.16, 0.13, 0.15, 6, 0x7f888c);
  cast(c, at0(0.12, 0.14, -0.16, [[-0.05, 0], [0.05, 0], [0.042, 0.045], [-0.042, 0.045]]), 0x4a5055);
  plug(c, 0.135, 0.19, 0.02, 0.2);
  cover(c, -0.005, -0.11, 0.074, 0x8b9498, { ribs: 7 });
  cover(c, 0.13, -0.115, 0.05, 0x59606a, { bolts: 5 });
  tube(c, line([[-0.06, -0.06], [-0.13, 0.02], [-0.17, 0.05]], 0.04), 0.012, CHROME);
  clamps(c, m, DARK, 0.055);
  // monocoque : du guidon au garde-boue arrière en un seul trait
  const body = shape([
    [0.47, 0.455], [0.38, 0.505], [0.25, 0.45], [0.05, 0.335], [-0.16, 0.302], [-0.36, 0.312], [-0.56, 0.35], [-0.78, 0.415], [-0.985, 0.47, 0.01],
    [-0.99, 0.435, 0.01], [-0.78, 0.355], [-0.52, 0.283], [-0.3, 0.25], [-0.06, 0.225], [0.1, 0.24], [0.22, 0.27], [0.3, 0.2, 0.03], [0.375, 0.235], [0.45, 0.33], [0.48, 0.4],
  ], 0.12);
  painted(c, body, k.paint, { dirt: 0.55, seed: 21, decal: () => {
    k.decal(c, { x: 0.27, y: 0.35, w: 0.34, h: 0.17, a: 0.5 });
    k.decal(c, { x: -0.7, y: 0.365, w: 0.4, h: 0.08, a: -0.28 });
  } });
  if (k.number !== null) numberPlate(c, k.number, 0.315, 0.375, 0.155, 0.115, 0.42);
  pinstripe(c, [[0.41, 0.33], [0.2, 0.29], [-0.05, 0.255], [-0.36, 0.275], [-0.6, 0.325]], luma(k.paint) > 0.5 ? 0x1b2127 : 0xf2ead8, 0.004);
  // selle : un simple tapis
  const pad = shape([[-0.12, 0.31], [-0.34, 0.327], [-0.5, 0.35], [-0.5, 0.33], [-0.34, 0.298], [-0.13, 0.292]], 0.03);
  rubber(c, pad, 0x1d2023);
  const plate = shape([[0.488, 0.53], [0.53, 0.52], [0.565, 0.43], [0.562, 0.36], [0.52, 0.33], [0.488, 0.36]], 0.03);
  painted(c, plate, k.paint, { seed: 5, dirt: 0.3 });
  lens(c, 0.553, 0.415, 0.011, 0.03, -0.12);
  if (k.number !== null) numberPlate(c, k.number, -0.36, 0.2, 0.15, 0.115, -0.24);
  tailLamp(c, m, 0.036, 0.022);
  peg(c);
  handlebar(c, m, 0x3b4248, null, true);
  drawExhaust(c, k.exhaust, m.pipes, 'puce', true);
}
/** Forme donnée dans un repère local tourné, rendue directement en repère châssis. */
function at0(x: number, y: number, a: number, pts: readonly Pt[], r = 0.012) {
  const cs = Math.cos(a), sn = Math.sin(a);
  return shape(pts.map(([px, py, pr]) => [x + px * cs - py * sn, y + px * sn + py * cs, pr] as Pt), r);
}

// ───────────────────────── Mistral 250 : réservoir sculpté, ouïes tendues, cadre alu ─────────────────────────
function mistral(c: Ctx, k: Livery): void {
  const m = MACHINES.mistral;
  drawExhaust(c, k.exhaust, m.pipes, 'mistral', false);
  tube(c, line([[-0.02, 0.2], [-0.3, 0.255], [-0.6, 0.315]], 0.05), 0.022, ALLOY);
  tube(c, line([[-0.12, 0.0], [-0.26, 0.12], [-0.46, 0.27]], 0.05), 0.02, ALLOY);
  tube(c, line([[0.45, 0.3], [0.33, 0.04], [0.23, -0.17]], 0.08), 0.034, ALLOY);
  // radiateur derrière l'ouïe
  const rad = shape([[0.33, 0.04], [0.405, 0.07], [0.44, 0.26], [0.36, 0.28]], 0.008);
  cast(c, rad, 0x24282c);
  clipped(c, rad, () => {
    c.strokeStyle = 'rgba(150,165,172,0.3)';
    c.lineWidth = 0.002;
    for (let i = 0; i < 30; i++) c.stroke(line([[0.3, 0.03 + i * 0.009], [0.46, 0.05 + i * 0.009]]));
  });
  skid(c, [[0.29, -0.08], [0.262, -0.2], [0.13, -0.275], [-0.11, -0.26], [-0.17, -0.2], [-0.05, -0.21], [0.2, -0.16]], 6);
  cast(c, shape([[-0.14, -0.01], [0.0, 0.04], [0.15, 0.02], [0.24, -0.07], [0.21, -0.2], [0.03, -0.24], [-0.11, -0.2], [-0.16, -0.12]], 0.03), 0x5b6267);
  // cylindre à eau : lisse, avec culasse et durite
  cast(c, at0(0.115, 0.0, -0.14, [[-0.07, 0], [0.07, 0], [0.066, 0.13], [-0.066, 0.13]]), 0x868f93);
  cast(c, at0(0.132, 0.125, -0.14, [[-0.078, 0], [0.078, 0], [0.07, 0.03], [0.05, 0.085], [-0.05, 0.085], [-0.07, 0.03]]), 0x474d52);
  for (const x of [-0.055, 0.055]) bolt(c, 0.135 + x, 0.145 - x * 0.14, 0.008);
  c.lineCap = 'round';
  tube(c, line([[0.19, 0.19], [0.27, 0.21], [0.36, 0.19]], 0.05), 0.03, 0x25292d, { shine: 0.25 });
  // collecteur d'admission et corps d'injection
  metal(c, at0(0.045, 0.15, 0.1, [[-0.09, -0.024], [0, -0.03], [0, 0.03], [-0.09, 0.024]], 0.006), 0x757d81);
  cover(c, -0.01, -0.12, 0.083, 0x7b8489, { ribs: 0, ring: k.accent === 5 ? 0x3a4046 : k.accent });
  cover(c, 0.14, -0.12, 0.058, 0x50575c, { bolts: 5, ribs: 5 });
  // cadre périmétrique en aluminium brossé, soudures visibles
  const beam = shape([
    [0.5, 0.4], [0.45, 0.445], [0.27, 0.36], [0.07, 0.215], [-0.07, 0.07], [-0.17, -0.02], [-0.21, -0.1], [-0.185, -0.175], [-0.115, -0.17], [-0.06, -0.075], [0.08, 0.075], [0.28, 0.235], [0.44, 0.29],
  ], 0.06);
  metal(c, beam, ALLOY, { a: -1.05, shine: 0.55 });
  clipped(c, beam, () => {
    c.strokeStyle = 'rgba(255,255,255,0.12)';
    c.lineWidth = 0.0015;
    for (let i = 0; i < 26; i++) c.stroke(line([[-0.2, -0.2 + i * 0.012], [0.1, 0.05 + i * 0.012], [0.5, 0.33 + i * 0.012]], 0.2));
    c.strokeStyle = 'rgba(20,26,30,0.5)';
    c.lineWidth = 0.008;
    c.setLineDash([0.005, 0.0035]);
    c.stroke(line([[0.36, 0.42], [0.4, 0.25]]));
    c.setLineDash([]);
  });
  bolt(c, m.pivot.x, m.pivot.y, 0.022, CHROME);
  bolt(c, -0.02, 0.07, 0.012);
  clamps(c, m, 0x2c3136, 0.062);
  // plaque latérale sous la selle
  const side = shape([[-0.1, 0.29], [-0.3, 0.29], [-0.5, 0.31], [-0.545, 0.285], [-0.44, 0.115], [-0.27, 0.075], [-0.17, 0.14]], 0.05);
  painted(c, side, k.number !== null ? 0xe8e2d2 : lit(k.paint, -0.08), { dirt: 0.6, seed: 31, decal: () => k.number === null && k.decal(c, { x: -0.33, y: 0.2, w: 0.36, h: 0.16, a: -0.1 }) });
  if (k.number !== null) numberPlate(c, k.number, -0.335, 0.198, 0.19, 0.145, -0.08);
  const tail = shape([
    [-0.42, 0.325], [-0.6, 0.362], [-0.8, 0.425], [-1.0, 0.495, 0.01], [-1.015, 0.462, 0.01], [-0.82, 0.372], [-0.62, 0.3], [-0.44, 0.275],
  ], 0.08);
  painted(c, tail, k.paint, { dirt: 0.6, seed: 8, decal: () => k.decal(c, { x: -0.72, y: 0.38, w: 0.4, h: 0.09, a: -0.33 }) });
  const fender = shape([[0.45, 0.32], [0.6, 0.352], [0.78, 0.338], [0.985, 0.252, 0.01], [0.982, 0.232, 0.01], [0.79, 0.292], [0.61, 0.303], [0.47, 0.287]], 0.09);
  painted(c, fender, k.paint, { dirt: 0.4, seed: 12 });
  // réservoir et ouïe
  const tank = shape([
    [0.475, 0.46], [0.4, 0.52], [0.2, 0.535], [0.03, 0.44], [-0.12, 0.35], [-0.08, 0.285], [0.08, 0.27], [0.18, 0.235], [0.235, 0.12], [0.265, 0.035, 0.015], [0.335, 0.075], [0.425, 0.22], [0.485, 0.35],
  ], 0.09);
  painted(c, tank, k.paint, { dirt: 0.35, seed: 14, decal: () => k.decal(c, { x: 0.22, y: 0.375, w: 0.46, h: 0.23, a: 0.26 }) });
  if (k.number !== null) numberPlate(c, k.number, 0.305, 0.42, 0.185, 0.14, 0.02);
  const shroud = shape([[0.462, 0.355], [0.36, 0.33], [0.255, 0.23], [0.25, 0.09], [0.272, 0.05, 0.012], [0.33, 0.085], [0.415, 0.225]], 0.05);
  painted(c, shroud, k.accent, { dirt: 0.6, seed: 15, shadow: false });
  for (let i = 0; i < 3; i++) {
    const s = shape([[0.29 + i * 0.034, 0.13 + i * 0.05], [0.335 + i * 0.03, 0.155 + i * 0.05], [0.345 + i * 0.03, 0.175 + i * 0.05], [0.292 + i * 0.034, 0.153 + i * 0.05]], 0.008);
    c.fillStyle = 'rgba(5,8,12,0.85)';
    c.fill(s.path);
  }
  // selle gaufrée
  const seat = shape([[0.03, 0.445], [-0.1, 0.362], [-0.24, 0.326], [-0.36, 0.322], [-0.56, 0.36], [-0.6, 0.345, 0.01], [-0.42, 0.29], [-0.24, 0.27], [-0.09, 0.3]], 0.06);
  rubber(c, seat, 0x23262a);
  stitch(c, line([[-0.02, 0.385], [-0.14, 0.322], [-0.36, 0.3], [-0.55, 0.335]], 0.08), css(lit(k.accent, 0.3), 0.7));
  const mask = shape([[0.49, 0.575, 0.02], [0.535, 0.56], [0.59, 0.46], [0.605, 0.36], [0.565, 0.315], [0.5, 0.345], [0.49, 0.45]], 0.04);
  painted(c, mask, k.paint, { seed: 17, dirt: 0.25 });
  c.fillStyle = 'rgba(8,11,15,0.9)';
  c.fill(shape([[0.555, 0.475], [0.593, 0.455], [0.604, 0.375], [0.572, 0.345]], 0.02).path);
  lens(c, 0.59, 0.408, 0.012, 0.036, -0.1);
  metal(c, disc(0.24, 0.532, 0.022, 0.012), DARK);
  tailLamp(c, m, 0.04, 0.024);
  peg(c);
  handlebar(c, m, luma(k.accent) < 0.25 ? GOLD : k.accent, k.paint, true);
  drawExhaust(c, k.exhaust, m.pipes, 'mistral', true);
}

// ───────────────────────── Mule 450 : fonte, chrome et cuir ─────────────────────────
function mule(c: Ctx, k: Livery): void {
  const m = MACHINES.mule;
  const black = 0x2b2f33;
  drawExhaust(c, k.exhaust, m.pipes, 'mule', false);
  const T = (pts: readonly Pt[], w = 0.033, col = black) => tube(c, line(pts, 0.07), w, col);
  T([[0.45, 0.39], [0.1, 0.32], [-0.4, 0.285], [-0.66, 0.31]]);
  T([[-0.17, 0.29], [-0.17, -0.12]]);
  T([[-0.16, 0.02], [-0.34, 0.16], [-0.5, 0.28]], 0.024);
  T([[0.455, 0.31], [0.36, 0.0], [0.27, -0.255], [-0.06, -0.262], [-0.17, -0.12]], 0.036);
  // garde-boue arrière en tôle emboutie
  const rear = shape([[-0.5, 0.325], [-0.68, 0.362], [-0.86, 0.335], [-0.97, 0.262], [-1.02, 0.17, 0.01], [-0.99, 0.158, 0.01], [-0.93, 0.232], [-0.83, 0.293], [-0.68, 0.312], [-0.5, 0.275]], 0.09);
  painted(c, rear, k.paint, { dirt: 0.7, seed: 44, decal: () => k.decal(c, { x: -0.78, y: 0.31, w: 0.42, h: 0.1, a: 0.3 }) });
  skid(c, [[0.3, -0.16], [0.28, -0.25], [0.14, -0.295], [-0.08, -0.285], [-0.15, -0.235], [0.1, -0.235]], 16);
  // bloc moteur
  cast(c, shape([[-0.17, 0.0], [-0.04, 0.045], [0.2, 0.05], [0.3, -0.04], [0.3, -0.17], [0.17, -0.25], [-0.08, -0.25], [-0.185, -0.17]], 0.035), 0x687076);
  fins(c, 0.13, 0.03, -0.1, 0.25, 0.185, 8, 0x8d969a, 0.03);
  fins(c, 0.149, 0.21, -0.1, 0.235, 0.062, 3, 0x6f787d, 0.02);
  cast(c, at0(0.155, 0.268, -0.1, [[-0.075, 0], [0.075, 0], [0.055, 0.03], [-0.055, 0.03]]), 0x9aa3a8);
  // tubes de culbuteurs chromés sur les ailettes
  for (const x of [0.085, 0.12]) tube(c, line([[x, 0.035], [x + 0.022, 0.235]]), 0.014, CHROME, { shine: 1 });
  plug(c, 0.24, 0.235, 0.12, 0.31);
  // carburateur et cornet
  metal(c, at0(0.02, 0.15, 0.05, [[-0.075, -0.03], [0, -0.036], [0, 0.036], [-0.075, 0.03]], 0.008), 0x8d969a);
  metal(c, at0(-0.02, 0.105, 0, [[-0.025, 0], [0.025, 0], [0.025, 0.03], [-0.025, 0.03]], 0.006), 0xa9a08a);
  const horn = shape([[-0.055, 0.175], [-0.13, 0.205], [-0.145, 0.1], [-0.055, 0.125]], 0.01);
  metal(c, horn, 0xb08a4a, { shine: 0.8 });
  cover(c, -0.035, -0.105, 0.09, 0xa3abaf, { bolts: 8, ribs: 0 });
  cover(c, 0.175, -0.1, 0.083, 0x7e878c, { bolts: 6, ribs: 9 });
  c.fillStyle = css(lit(k.accent, 0.1));
  c.fill(disc(-0.035, -0.105, 0.03).path);
  edge(c, disc(-0.035, -0.105, 0.03), 0.003);
  bolt(c, m.pivot.x - 0.01, m.pivot.y, 0.02, CHROME);
  clamps(c, m, 0x4a5055, 0.075);
  // carter latéral ou plaque de course ovale
  const side = shape([[-0.19, 0.265], [-0.37, 0.262], [-0.42, 0.18], [-0.35, 0.075], [-0.22, 0.06], [-0.185, 0.14]], 0.05);
  painted(c, side, k.paint, { dirt: 0.6, seed: 51 });
  if (k.number !== null) numberPlate(c, k.number, -0.297, 0.17, 0.18, 0.15);
  else {
    c.strokeStyle = css(k.accent, 0.95);
    c.lineWidth = 0.006;
    c.stroke(shape([[-0.215, 0.24], [-0.355, 0.238], [-0.39, 0.178], [-0.335, 0.1], [-0.235, 0.09], [-0.21, 0.145]], 0.045).path);
  }
  // réservoir en goutte d'eau
  const tank = shape([[0.47, 0.42], [0.43, 0.53], [0.27, 0.592], [0.08, 0.56], [-0.06, 0.45], [-0.15, 0.345], [-0.09, 0.29], [0.12, 0.262], [0.34, 0.272], [0.45, 0.33]], 0.13);
  painted(c, tank, k.paint, { dirt: 0.3, seed: 52, gloss: 1.15, decal: () => k.decal(c, { x: 0.2, y: 0.42, w: 0.52, h: 0.27, a: 0.12 }) });
  pinstripe(c, [[0.44, 0.34], [0.28, 0.295], [0.08, 0.288], [-0.08, 0.32]], luma(k.paint) > 0.5 ? 0x1b2127 : 0xf2ead8, 0.004);
  if (k.number !== null) numberPlate(c, k.number, 0.315, 0.435, 0.2, 0.165, -0.04);
  // grippe-genou strié
  const knee = shape([[0.12, 0.46], [-0.02, 0.41], [-0.07, 0.345], [0.0, 0.31], [0.13, 0.325], [0.165, 0.39]], 0.06);
  rubber(c, knee, 0x202327);
  clipped(c, knee, () => {
    c.strokeStyle = 'rgba(190,205,215,0.16)';
    c.lineWidth = 0.004;
    for (let i = 0; i < 12; i++) c.stroke(line([[-0.09, 0.3 + i * 0.015], [0.18, 0.325 + i * 0.015]]));
  });
  metal(c, shape([[0.2, 0.572], [0.29, 0.566], [0.282, 0.593], [0.21, 0.598]], 0.012), CHROME, { shine: 1 });
  // selle banquette en cuir surpiqué
  const seat = shape([[-0.06, 0.42], [-0.15, 0.358], [-0.32, 0.338], [-0.56, 0.36], [-0.66, 0.345], [-0.665, 0.3], [-0.5, 0.265], [-0.24, 0.258], [-0.1, 0.3]], 0.05);
  drop(c, seat, 0.55);
  c.fillStyle = css(LEATHER);
  c.fill(seat.path);
  clipped(c, seat, () => {
    for (let i = 0; i < 12; i++) {
      const x = -0.12 - i * 0.046;
      c.fillStyle = grad(c, x - 0.046, 0, x, 0, [[0, 'rgba(10,6,4,0.65)'], [0.3, 'rgba(255,225,190,0.24)'], [0.6, 'rgba(255,225,190,0.06)'], [1, 'rgba(10,6,4,0.65)']]);
      c.fillRect(x - 0.046, 0.2, 0.046, 0.3);
    }
    c.fillStyle = grad(c, 0, 0.37, 0, 0.26, [[0, 'rgba(255,235,205,0.34)'], [0.4, 'rgba(0,0,0,0)'], [1, 'rgba(6,4,4,0.7)']]);
    c.fillRect(-0.7, 0.2, 0.7, 0.3);
  });
  stitch(c, line([[-0.12, 0.315], [-0.32, 0.29], [-0.64, 0.315]], 0.06), 'rgba(240,215,170,0.7)');
  edge(c, seat, 0.006, 0.7);
  // phare rond chromé, grille
  const [hx, hy] = [0.575, 0.43];
  tube(c, line([onFork(0.72), [hx - 0.02, hy]]), 0.022, black);
  metal(c, shape([[hx + 0.055, hy + 0.082], [hx - 0.01, hy + 0.07], [hx - 0.06, hy + 0.02], [hx - 0.06, hy - 0.03], [hx - 0.01, hy - 0.078], [hx + 0.045, hy - 0.092]], 0.04), CHROME, { shine: 0.95 });
  lens(c, hx + 0.052, hy - 0.005, 0.02, 0.083, -0.06);
  c.strokeStyle = '#14181b';
  c.lineWidth = 0.004;
  for (let i = -2; i <= 2; i++) c.stroke(line([[hx + 0.05 + Math.cos(i * 0.6) * 0.022, hy - 0.005 + i * 0.031], [hx + 0.036, hy - 0.005 + i * 0.034]]));
  tailLamp(c, m, 0.034, 0.04);
  peg(c);
  handlebar(c, m, CHROME, null, true);
  drawExhaust(c, k.exhaust, m.pipes, 'mule', true);
}

interface Livery {
  paint: number;
  accent: number;
  exhaust: PlayerLook['exhaust'];
  /** null quand la plaque de course n'est pas choisie */
  number: number | null;
  decal: (c: Ctx, z: DecalArea) => void;
}
const BODIES: Record<BikeId, (c: Ctx, k: Livery) => void> = { puce, mistral, mule };

// ───────────────────────── pièces mobiles ─────────────────────────
/** Longueur du bras au repos ; il est légèrement étiré ensuite pour suivre l'axe de roue. */
export const armLength = (m: Machine): number => Math.hypot(GEO.rear.x - m.pivot.x, GEO.rear.y - m.pivot.y);

function swingarm(c: Ctx, bike: BikeId, L: number): void {
  const w = bike === 'mule' ? 0.034 : bike === 'mistral' ? 0.03 : 0.023;
  if (bike === 'mule') tube(c, line([[0.01, 0], [-L * 0.5, 0.006], [-L, 0]], 0.1), w * 1.35, 0x2b2f33);
  else {
    const s = shape([[0.03, 0.03], [-0.06, 0.04], [-L * 0.45, w * 1.1], [-L + 0.02, w * 0.75], [-L - 0.05, w * 0.7, 0.01], [-L - 0.05, -w * 0.7, 0.01], [-L * 0.45, -w * 0.7], [0.0, -0.032], [0.034, -0.012]], 0.04);
    metal(c, s, ALLOY, { shine: 0.5 });
    if (bike === 'mistral') {
      const hole = shape([[-0.09, 0.016], [-L * 0.4, 0.016], [-L * 0.4 - 0.02, 0], [-0.1, -0.012]], 0.01);
      c.fillStyle = 'rgba(12,16,20,0.75)';
      c.fill(hole.path);
      inner(c, hole, 'rgba(0,0,0,0.9)', 0, -0.004, 0.006);
    }
  }
  // tendeur de chaîne et axe
  metal(c, rect(-L - 0.045, -0.018, 0.075, 0.036, 0.008), STEEL);
  bolt(c, -L, 0, 0.0165, CHROME);
  bolt(c, 0, 0, 0.018, STEEL);
}
/** Ressort : les spires sont dessinées à longueur 1 puis écrasées par l'animation. */
function spring(c: Ctx, len: number, r: number, color: number): void {
  const n = 7;
  const y0 = -len * 0.2;
  const h = len * 0.7;
  const pitch = h / n;
  tube(c, line([[0, y0], [0, -len]]), r * 0.55, 0x9aa3a8);
  // brins arrière d'abord, brins avant par-dessus : l'hélice se lit même en petit
  for (let i = 0; i < n; i++) {
    const y = y0 - i * pitch;
    tube(c, line([[r, y - pitch * 0.55], [-r, y - pitch]]), 0.011, lit(color, -0.55), { shine: 0.2 });
  }
  for (let i = 0; i < n; i++) {
    const y = y0 - i * pitch;
    tube(c, line([[-r, y], [r, y - pitch * 0.55]]), 0.0155, color, { shine: 0.85 });
  }
  metal(c, rect(-r * 1.1, y0 - h - 0.012, r * 2.2, 0.014, 0.004), STEEL);
}
function damper(c: Ctx, len: number, r: number): void {
  metal(c, rect(-r * 0.55, -len * 0.24, r * 1.1, len * 0.22, 0.008), 0x3a4046, { a: 0 });
  metal(c, rect(-r * 1.15, -len * 0.23, r * 2.3, 0.014, 0.004), ALLOY);
  bolt(c, 0, 0, 0.013);
}

function forkLow(c: Ctx, bike: BikeId, k: Livery): void {
  const m = MACHINES[bike];
  const R = GEO.frontR;
  if (m.fork.usd) {
    tube(c, line([[0, 0.02], [0, m.fork.low + 0.24]]), 0.026, 0xd8dfe2, { shine: 1, cap: 'butt' });
    // protège-fourche
    const g = shape([[-0.028, 0.02], [0.03, 0.02], [0.03, 0.2], [0.02, m.fork.low + 0.02], [-0.02, m.fork.low + 0.02], [-0.03, 0.12]], 0.02);
    painted(c, g, k.accent, { dirt: 0.7, seed: 61 });
  } else {
    const w = bike === 'mule' ? 0.052 : 0.036;
    const s = shape([[-w / 2, 0.01], [w / 2, 0.01], [w / 2, m.fork.low - 0.01], [w * 0.62, m.fork.low - 0.005], [w * 0.62, m.fork.low + 0.018], [-w * 0.62, m.fork.low + 0.018], [-w * 0.62, m.fork.low - 0.005], [-w / 2, m.fork.low - 0.01]], 0.006);
    metal(c, s, bike === 'mule' ? 0x7d868b : 0xaab2b5, { a: 0, shine: 0.7 });
  }
  // étrier de frein, tuyau
  cast(c, shape([[-0.075, 0.055], [-0.022, 0.045], [-0.02, 0.135], [-0.062, 0.14]], 0.014), luma(k.accent) < 0.25 ? 0xb8862f : k.accent);
  bolt(c, -0.05, 0.075, 0.007);
  bolt(c, -0.046, 0.118, 0.007);
  metal(c, shape([[-0.03, -0.03], [0.03, -0.03], [0.034, 0.045], [-0.034, 0.045]], 0.014), STEEL, { a: 0 });
  bolt(c, 0, 0, 0.0185, CHROME);
  if (bike === 'mistral') return;
  // garde-boue solidaire de la roue : arc concentrique, dans le repère incliné de la fourche
  const r0 = R + 0.016, r1 = R + (bike === 'mule' ? 0.05 : 0.034);
  const a0 = bike === 'mule' ? 0.42 : 0.72, a1 = bike === 'mule' ? 2.62 : 2.2;
  const pts: Pt[] = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    const lift = Math.sin((i / n) * Math.PI) ** 0.5;
    pts.push([Math.cos(a) * (r0 + (r1 - r0) * lift + 0.004), Math.sin(a) * (r0 + (r1 - r0) * lift + 0.004), 0.05]);
  }
  for (let i = n; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([Math.cos(a) * r0, Math.sin(a) * r0, 0.05]);
  }
  for (const a of bike === 'mule' ? [0.75, 2.25] : [1.95]) tube(c, line([[0, 0.03], [Math.cos(a) * r0, Math.sin(a) * r0]]), 0.0085, CHROME);
  painted(c, shape(pts, 0.05), k.paint, { dirt: 0.6, seed: 63 });
}
function forkUp(c: Ctx, bike: BikeId): void {
  const m = MACHINES[bike];
  // origine = té inférieur ; vers le haut jusqu'au té supérieur, vers le bas jusqu'au coulissement
  const up = m.fork.top - m.fork.clamp + 0.02;
  if (m.fork.usd) {
    const w = 0.046;
    const s = shape([[-w * 0.44, -0.33], [w * 0.44, -0.33], [w * 0.46, -0.2], [w / 2, -0.04], [w / 2, up], [-w / 2, up], [-w / 2, -0.04], [-w * 0.46, -0.2]], 0.006);
    metal(c, s, 0xb98a35, { a: 0, shine: 0.75 });
    metal(c, rect(-w * 0.52, -0.335, w * 1.04, 0.02, 0.004), DARK, { a: 0 });
  } else tube(c, line([[0, up], [0, -0.52]]), bike === 'mule' ? 0.038 : 0.026, bike === 'mule' ? CHROME : 0xcfa24a, { shine: 1, cap: 'butt' });
}
/** Soufflet : accordéon dessiné à sa longueur de repos, comprimé par l'animation. */
function gaiter(c: Ctx): void {
  const n = 9;
  for (let i = 0; i < n; i++) {
    const y = -((i + 0.5) / n) * GAITER;
    const w = 0.036 - i * 0.0006;
    const s = shape([[-w, y - 0.004], [-w * 0.78, y - GAITER / n / 2], [w * 0.78, y - GAITER / n / 2], [w, y - 0.004], [w, y + 0.004], [w * 0.78, y + GAITER / n / 2], [-w * 0.78, y + GAITER / n / 2], [-w, y + 0.004]], 0.006);
    c.fillStyle = grad(c, -w, 0, w, 0, [[0, '#191c1f'], [0.28, '#5b6268'], [0.5, '#30353a'], [1, '#0c0e10']]);
    c.fill(s.path);
    c.strokeStyle = 'rgba(0,0,0,0.7)';
    c.lineWidth = 0.003;
    c.stroke(s.path);
  }
}

// ───────────────────────── assemblage ─────────────────────────
export function addMachine(atlas: Atlas, look: PlayerLook): void {
  const { bike } = look;
  const paint = PAINTS[look.paint].hex;
  const accent = PAINTS[look.accent].hex === paint ? mix(paint, luma(paint) > 0.45 ? 0x10161c : 0xf2ead8, 0.62) : PAINTS[look.accent].hex;
  const ink: DecalInk = { kind: look.decal, color: accent, paint, number: look.number };
  const m = MACHINES[bike];
  const livery: Livery = {
    paint,
    accent,
    exhaust: look.exhaust,
    number: look.decal === 'number' ? look.number : null,
    decal: (c, z) => look.decal !== 'number' && drawDecal(c, ink, z),
  };
  atlas.add('body', [-1.2, -0.32, 1.02, 1.02], (c) => BODIES[bike](c, livery));
  const L = armLength(m);
  atlas.add('arm', [-L - 0.08, -0.07, 0.06, 0.07], (c) => swingarm(c, bike, L));
  const r = bike === 'mule' ? 0.03 : 0.034;
  const coil = bike === 'mule' ? CHROME : luma(accent) < 0.25 ? 0xc8402a : accent;
  atlas.add('spring', [-0.05, -m.shock.len - 0.03, 0.05, 0.03], (c) => {
    spring(c, m.shock.len, r, coil);
    bolt(c, 0, -m.shock.len, 0.012);
  });
  atlas.add('damper', [-0.05, -m.shock.len * 0.3, 0.05, 0.03], (c) => damper(c, m.shock.len, r));
  atlas.add('forkLow', [-0.42, -0.05, 0.42, 0.56], (c) => forkLow(c, bike, livery));
  atlas.add('forkUp', [-0.045, -0.54, 0.045, 0.26], (c) => forkUp(c, bike));
  if (m.fork.gaiter) atlas.add('gaiter', [-0.05, -GAITER - 0.01, 0.05, 0.01], gaiter);
  if (look.exhaust === 'stack') atlas.add('flap', [-0.02, -0.02, 0.11, 0.03], drawFlap);
  addGlows(atlas);
}
/** Halo des lampes et flamme du pot, communs aux deux dessins. */
export function addGlows(atlas: Atlas): void {
  atlas.add('flare', [-0.3, -0.3, 0.3, 0.3], (c) => {
    glow(c, 0, 0, 0.3, 0xffffff, 0.55);
    glow(c, 0, 0, 0.09, 0xffffff, 0.9);
  }, 0.4);
  atlas.add('flame', [-0.05, -0.09, 0.34, 0.09], (c) => {
    // longue goutte : blanche au cœur, bleue à la racine, orange au bout ; le flou vient de copies grossies
    const tongue = (len: number, w: number, col: number, a: number) => {
      for (const g of [1.25, 1.12, 1, 0.86]) {
        const l = len * (0.7 + g * 0.3), h = w * g;
        c.fillStyle = css(col, a);
        c.beginPath();
        c.moveTo(0, h * 0.6);
        c.bezierCurveTo(l * 0.3, h * 1.3, l * 0.6, h * 0.5, l, 0);
        c.bezierCurveTo(l * 0.6, -h * 0.5, l * 0.3, -h * 1.3, 0, -h * 0.6);
        c.fill();
      }
    };
    tongue(0.31, 0.05, 0xff6018, 0.24);
    tongue(0.24, 0.037, 0xffaa32, 0.32);
    tongue(0.15, 0.025, 0xfff0be, 0.5);
    tongue(0.07, 0.02, 0x78beff, 0.5);
  });
}
