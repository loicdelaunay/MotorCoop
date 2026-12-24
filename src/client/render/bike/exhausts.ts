import type { BikeId } from '@shared/types';
import type { ExhaustId } from '@shared/cosmetics';
import { at, bolt, BRASS, cast, CHROME, clipped, css, DARK, disc, edge, grad, grime, inner, line, lit, metal, rect, rng, shape, tube, type Ctx, type Pt } from './paint';

/** Échappement d'une moto : sortie de culasse, coude devant le moteur, début et direction du silencieux. */
export interface Pipes {
  port: { x: number; y: number };
  /** avancée du collecteur devant le cylindre */
  bend: number;
  hanger: { x: number; y: number };
  /** direction du silencieux (radians, repère châssis) */
  a: number;
  size: number;
  /** pied de la cheminée verticale */
  stack: { x: number; y: number };
}
const HEADER = 0x8d8378;
export const STACK_H = 0.56;
/** Bout du collecteur auquel se branche un silencieux : position, direction, longueur du pot d'origine. */
export interface Outlet {
  x: number;
  y: number;
  a: number;
  len: number;
}

/** Bout du pot et direction du souffle : la flamme, la fumée et les particules du monde en partent. */
export function exhaustTip(kind: ExhaustId, p: Pipes): { x: number; y: number; a: number } {
  if (kind === 'stack') return { x: p.stack.x - 0.02, y: p.stack.y + STACK_H, a: 1.62 };
  const len = (kind === 'horn' ? 0.62 : kind === 'twin' ? 0.56 : 0.5) * p.size ** 0.4;
  return { x: p.hanger.x + Math.cos(p.a) * len, y: p.hanger.y + Math.sin(p.a) * len, a: p.a };
}

/** Collecteur : l'acier chauffé vire au bronze puis au bleu près de la culasse. */
function header(c: Ctx, p: Pipes, w: number, dy = 0): void {
  const { port, hanger, bend } = p;
  const pts: Pt[] = [
    [port.x, port.y + dy],
    [port.x + bend, port.y + 0.012 + dy],
    [port.x + bend * 1.02, port.y - 0.12 + dy],
    [port.x - 0.06, port.y - 0.15 + dy],
    [hanger.x + 0.12, hanger.y - 0.075 + dy * 0.7],
    [hanger.x, hanger.y + dy * 0.6],
  ];
  tube(c, line(pts, 0.09), w, HEADER, { shine: 0.8 });
  c.save();
  c.globalCompositeOperation = 'overlay';
  c.lineCap = 'butt';
  c.lineWidth = w * 0.8;
  c.strokeStyle = grad(c, port.x + bend, 0, port.x - 0.12, 0, [[0, 'rgba(70,90,190,0.85)'], [0.35, 'rgba(170,70,140,0.7)'], [0.7, 'rgba(220,140,40,0.6)'], [1, 'rgba(220,160,60,0)']]);
  c.stroke(line(pts, 0.09));
  c.restore();
  metal(c, disc(port.x + 0.004, port.y + dy, w * 0.68), 0x9aa3a8);
}
function shieldHoles(c: Ctx, x0: number, x1: number, y: number, r: number): void {
  for (let x = x0; x < x1; x += r * 3.1) {
    c.fillStyle = 'rgba(8,11,14,0.85)';
    c.beginPath();
    c.ellipse(x, y, r * 1.2, r * 0.75, 0, 0, 7);
    c.fill();
  }
}
/** Silencieux dessiné le long de +x depuis l'attache, bouche à droite dans son repère. */
function can(c: Ctx, bike: BikeId, len: number, h: number): void {
  if (bike === 'mule') {
    // mégaphone long sous pare-chaleur perforé
    metal(c, shape([[-0.02, -h * 0.32], [len * 0.3, -h * 0.46], [len - 0.02, -h * 0.5], [len, -h * 0.42], [len, h * 0.42], [len - 0.02, h * 0.5], [len * 0.3, h * 0.46], [-0.02, h * 0.32]], 0.015), 0xaab0b2, { shine: 0.9 });
    const s = rect(len * 0.2, -h * 0.3, len * 0.56, h * 0.62, 0.018);
    metal(c, s, 0x2f3438, { shine: 0.4 });
    shieldHoles(c, len * 0.26, len * 0.73, 0, 0.0095);
  } else {
    const s = shape([[-0.015, -h * 0.22], [0.06, -h * 0.46], [len - 0.05, -h * 0.5], [len, -h * 0.26], [len, h * 0.34], [len - 0.02, h * 0.5], [0.07, h * 0.42], [-0.015, h * 0.2]], 0.02);
    metal(c, s, bike === 'puce' ? 0xb4babc : 0x3b4147, { shine: bike === 'puce' ? 0.7 : 0.45 });
    if (bike === 'mistral')
      clipped(c, s, () => {
        // tissage carbone
        c.lineWidth = 0.003;
        for (let i = -20; i < 60; i++) {
          c.strokeStyle = i % 2 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.22)';
          c.stroke(line([[i * 0.009, -h], [i * 0.009 + h * 2, h]]));
        }
      });
    metal(c, rect(len * 0.14, -h * 0.5, 0.016, h, 0.004), 0x8f979b);
    metal(c, rect(len - 0.07, -h * 0.52, 0.016, h * 1.04, 0.004), 0x8f979b);
    bolt(c, len * 0.5, h * 0.12, 0.006);
  }
  mouth(c, len, h * 0.34);
}
const mouth = (c: Ctx, x: number, r: number) => {
  metal(c, disc(x, 0, r * 0.42, r), 0x9aa3a8, { shadow: false });
  c.fillStyle = '#07090b';
  c.fill(disc(x + r * 0.05, 0, r * 0.26, r * 0.7).path);
};

/** Appelé deux fois : front = false derrière le cadre, true par-dessus la carrosserie. */
export function drawExhaust(c: Ctx, kind: ExhaustId, p: Pipes, bike: BikeId, front: boolean): void {
  const w = bike === 'mule' ? 0.046 : bike === 'mistral' ? 0.036 : 0.03;
  const len = 0.5 * p.size ** 0.4;
  if (kind === 'stack') {
    if (front) return header(c, { ...p, hanger: { x: p.hanger.x - 0.12, y: p.hanger.y + 0.04 } }, w);
    chimney(c, p, w);
    return;
  }
  if (!front) {
    // le second pot de « twin » passe de l'autre côté : on en voit le dessus
    if (kind === 'twin') at(c, p.hanger.x + 0.03, p.hanger.y + 0.055, p.a - 0.1, () => can(c, bike, len * 1.08, 0.075), 1, -1);
    return;
  }
  header(c, p, w);
  if (kind === 'twin') {
    header(c, { ...p, bend: p.bend * 0.72 }, w * 0.86, 0.03);
    for (const [dy, da] of [[0.03, -0.07], [-0.025, 0.05]])
      at(c, p.hanger.x, p.hanger.y + dy, p.a + da, () => {
        metal(c, shape([[-0.02, -0.018], [len * 0.45, -0.03], [len * 1.1, -0.036], [len * 1.1, 0.036], [len * 0.45, 0.03], [-0.02, 0.018]], 0.01), CHROME, { shine: 1 });
        metal(c, rect(len * 0.3, -0.033, 0.014, 0.066, 0.004), 0x767e83);
        mouth(c, len * 1.1, 0.034);
      }, 1, -1);
  } else if (kind === 'horn') at(c, p.hanger.x, p.hanger.y, p.a, () => drawFoghorn(c, 0.62 * p.size ** 0.4), 1, -1);
  else at(c, p.hanger.x, p.hanger.y, p.a, () => can(c, bike, len, bike === 'mule' ? 0.085 : bike === 'mistral' ? 0.105 : 0.082), 1, -1);
}

/** Cheminée de camion : tube chromé, manchon perforé, traces de suie. Le clapet est une pièce animée à part. */
function chimney(c: Ctx, p: Pipes, w: number): void {
  const { x, y } = p.stack;
  tube(c, line([[p.hanger.x, p.hanger.y], [x + 0.16, y - 0.08], [x + 0.01, y - 0.06], [x, y + 0.06]], 0.1), w * 1.15, 0x9aa3a8);
  drawChimney(c, x, y);
}
function drawChimney(c: Ctx, x: number, y: number): void {
  const r = 0.04;
  const top = y + STACK_H;
  metal(c, shape([[x - r, y], [x + r, y], [x + r * 0.94 - 0.01, top - 0.09], [x + r * 0.9 - 0.035, top], [x - r * 0.9 - 0.05, top], [x - r * 1.02 - 0.01, top - 0.09]], 0.03), CHROME, { a: 0, shine: 1 });
  const sleeve = shape([[x - r * 1.3, y + 0.05], [x + r * 1.3, y + 0.05], [x + r * 1.25, y + 0.33], [x - r * 1.35, y + 0.33]], 0.02);
  metal(c, sleeve, 0x596066, { a: 0, shine: 0.5 });
  for (let i = 0; i < 7; i++)
    for (const s of [-1, 0, 1]) {
      c.fillStyle = 'rgba(6,9,12,0.9)';
      const hole = shape([[x + s * 0.026 - 0.007, y + 0.077 + i * 0.036], [x + s * 0.026 + 0.007, y + 0.077 + i * 0.036], [x + s * 0.026 + 0.007, y + 0.099 + i * 0.036], [x + s * 0.026 - 0.007, y + 0.099 + i * 0.036]], 0.007);
      c.fill(hole.path);
    }
  for (const k of [0.04, 0.34]) metal(c, rect(x - r * 1.45, y + k, r * 2.9, 0.016, 0.005), 0xaab2b5, { a: 0 });
  const soot = shape([[x - r - 0.03, top - 0.13], [x + r, top - 0.13], [x + r, top], [x - r - 0.04, top]], 0.01);
  clipped(c, soot, () => {
    c.fillStyle = grad(c, 0, top, 0, top - 0.13, [[0, 'rgba(6,7,9,0.75)'], [1, 'rgba(6,7,9,0)']]);
    c.globalCompositeOperation = 'source-atop';
    c.fillRect(x - 0.1, top - 0.14, 0.2, 0.15);
  });
}
/** Clapet de la cheminée, articulé à gauche, qui claque au rythme du moteur. */
export function drawFlap(c: Ctx): void {
  const s = shape([[-0.004, -0.006], [0.088, -0.006], [0.094, 0.004], [0.08, 0.013], [0.0, 0.013]], 0.006);
  metal(c, s, 0x9aa3a8);
  bolt(c, 0, 0.002, 0.0085, DARK);
}

/** Pavillon de corne de brume en laiton cabossé. */
function drawFoghorn(c: Ctx, len: number): void {
  const r = 0.105;
  const s = shape([
    [-0.03, -0.017], [len * 0.4, -0.024], [len * 0.72, -0.045], [len * 0.92, -r * 0.8], [len, -r, 0.006], [len, r, 0.006], [len * 0.92, r * 0.8], [len * 0.72, 0.045], [len * 0.4, 0.024], [-0.03, 0.017],
  ], 0.1);
  metal(c, s, BRASS, { shine: 0.95 });
  clipped(c, s, () => {
    const q = rng(9);
    for (let i = 0; i < 26; i++) {
      const x = q() * len, y = (q() - 0.5) * r * 1.6;
      c.fillStyle = q() < 0.4 ? 'rgba(60,120,100,0.35)' : 'rgba(70,36,10,0.28)';
      c.beginPath();
      c.ellipse(x, y, 0.004 + q() * 0.014, 0.002 + q() * 0.006, 0, 0, 7);
      c.fill();
    }
  });
  // compresseur et colliers
  cast(c, rect(len * 0.14, 0.018, 0.12, 0.046, 0.018), 0x8c2f22);
  metal(c, rect(len * 0.08, -0.028, 0.016, 0.056, 0.004), 0x8f979b);
  metal(c, rect(len * 0.5, -0.036, 0.016, 0.072, 0.004), 0x8f979b);
  const lip = disc(len, 0, r * 0.3, r);
  metal(c, lip, BRASS, { shine: 1, shadow: false });
  const hole = disc(len + 0.004, 0, r * 0.23, r * 0.86);
  c.fillStyle = grad(c, 0, r, 0, -r, [[0, css(lit(BRASS, -0.8))], [1, css(lit(BRASS, -0.25))]]);
  c.fill(hole.path);
  inner(c, hole, 'rgba(0,0,0,0.95)', 0, -0.012, 0.03);
  edge(c, lip, 0.004, 0.7);
  grime(c, s, 0.3, 71);
}
