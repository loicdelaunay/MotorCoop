import type { BikeId } from '@shared/types';
import { GEO } from '@shared/bikes';
import { PAINTS, type PlayerLook } from '@shared/cosmetics';
import type { Atlas } from './atlas';
import { drawDecal, numberPlate, type DecalArea, type DecalInk } from './decals';
import { STACK_H, type Outlet } from './exhausts';
import { crease, INK, lit as lamp, part, pipe, screw, STROKE } from './ink';
import { addGlows, type Machine } from './machines';
import { css, label, line, luma, mix, rect, shape, type Ctx, type Pt } from './paint';
import { apply, blit, dye, FITS, fitMap, flat, invert, region, type Map6, type Sheet } from './sheets';

const ALU = 0xa9abac, CHROME = 0xc4c6c7, IRON = 0x4b4d50, BLACK = 0x2f3133;

/** Zones d'un corps, en pixels de sa planche. */
interface Plan {
  /** silencieux d'origine, effacé quand un autre pot le remplace */
  muffler: readonly Pt[];
  /** bout du tube auquel se branche le silencieux, et bouche du pot d'origine */
  joint: readonly [number, number];
  mouth: readonly [number, number];
  /** panneaux à la couleur d'accent, toujours présents : une livrée à deux tons */
  trim: readonly (readonly Pt[])[];
  /**
   * surfaces à décorer : centre, largeur, hauteur (pixels), inclinaison (radians, repère de la moto).
   * La dernière, le garde-boue arrière, est trop fine pour les bandes et l'éclair : elle garde la peinture unie.
   */
  decal: readonly (readonly [number, number, number, number, number])[];
  /** plaques de course : centre, largeur, hauteur (pixels), inclinaison */
  plate: readonly (readonly [number, number, number, number, number])[];
  /** numéro peint à même le premier panneau d'accent, qui devient le fond : centre, hauteur (pixels) */
  panel?: readonly [number, number, number];
  head: readonly [number, number];
  tail: readonly [number, number];
}
const PLANS: Record<BikeId, Plan> = {
  puce: {
    muffler: [[98, 166], [146, 164], [176, 190], [196, 192], [207, 204], [211, 217], [270, 272], [266, 283], [256, 290], [242, 300], [98, 226]],
    joint: [262, 286], mouth: [116, 190],
    trim: [[[186, 172], [212, 178], [286, 238], [330, 262], [352, 262], [348, 306], [320, 306], [226, 228]]],
    decal: [[268, 218, 200, 62, -0.6], [468, 160, 200, 78, 0.56], [100, 134, 220, 26, -0.2]],
    plate: [[268, 218, 88, 54, -0.6]],
    head: [645, 126], tail: [10, 119],
  },
  mistral: {
    muffler: [[114, 174], [168, 179], [200, 206], [213, 234], [240, 276], [262, 287], [258, 300], [246, 312], [114, 234]],
    joint: [262, 291], mouth: [128, 200],
    trim: [[[508, 150], [548, 140], [640, 205], [640, 216], [600, 250], [578, 312], [552, 292], [548, 240], [498, 232], [498, 222], [572, 204]]],
    decal: [[470, 186, 220, 72, 0.5], [252, 238, 150, 70, -0.95], [100, 136, 220, 30, -0.22]],
    plate: [],
    panel: [590, 214, 50],
    head: [673, 131], tail: [10, 117],
  },
  mule: {
    muffler: [[82, 208], [112, 207], [150, 217], [192, 229], [220, 229], [264, 262], [262, 291], [212, 293], [82, 262]],
    joint: [259, 281], mouth: [95, 242],
    trim: [[[372, 190], [376, 172], [400, 146], [440, 126], [480, 119], [498, 124], [501, 142], [494, 172], [482, 192], [440, 194]]],
    decal: [[500, 152, 270, 116, 0.05], [318, 250, 130, 74, -0.04], [70, 188, 120, 30, 0.3]],
    plate: [[318, 248, 100, 62, -0.02], [545, 152, 104, 78, 0.02]],
    head: [729, 126], tail: [20, 176],
  },
};

const at = (b: BikeId, p: readonly [number, number]) => apply(fitMap(FITS[b]), p[0], p[1]);
const facing = (b: BikeId): Outlet => {
  const j = at(b, PLANS[b].joint), m = at(b, PLANS[b].mouth);
  return { x: j.x, y: j.y, a: Math.atan2(m.y - j.y, m.x - j.x), len: Math.hypot(m.x - j.x, m.y - j.y) };
};
/** Sortie du pot pour chaque silencieux : flamme, fumée et étincelles en partent. */
export function artTip(b: BikeId, kind: PlayerLook['exhaust']): { x: number; y: number; a: number } {
  const o = facing(b);
  if (kind === 'stack') return { x: STACK[b].x - 0.02, y: STACK[b].y + STACK_H, a: 1.62 };
  const len = o.len * (kind === 'twin' ? 1.02 : 1) + (kind === 'horn' ? 0.1 : 0);
  return { x: o.x + Math.cos(o.a) * len, y: o.y + Math.sin(o.a) * len, a: o.a };
}
/** Pied de la cheminée. */
const STACK: Record<BikeId, { x: number; y: number }> = { puce: { x: -0.5, y: 0.16 }, mistral: { x: -0.52, y: 0.17 }, mule: { x: -0.6, y: 0.12 } };

const dir = (b: BikeId, k: 'head' | 'tail', a: number) => ({ ...at(b, PLANS[b][k]), a });
const pipesOf = (b: BikeId) => ({ port: { x: 0, y: 0 }, bend: 0, hanger: { x: 0, y: 0 }, a: 0, size: 1, stack: STACK[b] });
/** Points d'attache des corps peints, dans le repère châssis. */
export const ART_MACHINES: Record<BikeId, Machine> = {
  puce: {
    pivot: { x: -0.117, y: -0.155 },
    shock: { top: { x: -0.2, y: 0.12 }, along: 0.36, up: 0.03, len: 0.3, front: false },
    fork: { low: 0.36, clamp: 0.535, top: 0.76, usd: false, gaiter: 0 },
    headlight: dir('puce', 'head', -0.12), taillight: dir('puce', 'tail', Math.PI - 0.1),
    top: [[0.4, 0.42], [0.25, 0.4], [0.12, 0.34], [-0.08, 0.275], [-0.38, 0.315], [-0.55, 0.36], [-0.82, 0.38]],
    tail: { x: -0.72, y: 0.365 }, duck: { x: 0.55, y: 0.52 }, shake: 0.8, pipes: pipesOf('puce'), tip: (k) => artTip('puce', k),
  },
  mistral: {
    pivot: { x: -0.141, y: -0.159 },
    shock: { top: { x: -0.2, y: 0.13 }, along: 0.4, up: 0.035, len: 0.32, front: false },
    fork: { low: 0.36, clamp: 0.42, top: 0.75, usd: true, gaiter: 0 },
    headlight: dir('mistral', 'head', -0.12), taillight: dir('mistral', 'tail', Math.PI - 0.1),
    top: [[0.4, 0.4], [0.3, 0.38], [0.14, 0.32], [-0.08, 0.255], [-0.35, 0.29], [-0.55, 0.36], [-0.82, 0.385]],
    tail: { x: -0.72, y: 0.365 }, duck: { x: 0.565, y: 0.53 }, shake: 1, pipes: pipesOf('mistral'), tip: (k) => artTip('mistral', k),
  },
  mule: {
    pivot: { x: -0.185, y: -0.128 },
    shock: { top: { x: -0.46, y: 0.2 }, along: 0.84, up: 0.03, len: 0.42, front: false },
    fork: { low: 0.385, clamp: 0.515, top: 0.76, usd: false, gaiter: 0.13 },
    headlight: dir('mule', 'head', -0.08), taillight: dir('mule', 'tail', Math.PI),
    top: [[0.4, 0.4], [0.24, 0.43], [0.02, 0.39], [-0.1, 0.31], [-0.4, 0.31], [-0.62, 0.35], [-0.72, 0.29], [-0.86, 0.21]],
    tail: { x: -0.62, y: 0.33 }, duck: { x: 0.575, y: 0.555 }, shake: 1.7, pipes: pipesOf('mule'), tip: (k) => artTip('mule', k),
  },
};

// ───────────────────────── corps ─────────────────────────
function liveryOf(look: PlayerLook, m: Map6): (c: Ctx) => void {
  const plan = PLANS[look.bike];
  const paint = PAINTS[look.paint].hex;
  const accent = accentOf(look);
  const ink: DecalInk = { kind: look.decal, color: accent, paint, number: look.number };
  return (c) => {
    flat(paint)(c);
    c.fillStyle = css(accent);
    c.fill(region(...plan.trim));
    if (look.decal === 'number' && plan.panel) {
      c.fillStyle = '#ece6d6';
      c.fill(region(plan.trim[0]));
    }
    c.save();
    // le reste se dessine en mètres, comme les décalcomanies du dessin de secours
    c.transform(...invert(m));
    if (look.decal === 'number') {
      for (const [u, v, w, h, a] of plan.plate) {
        const p = apply(m, u, v);
        numberPlate(c, look.number, p.x, p.y, w * m[0], h * -m[3], a);
      }
      if (plan.panel) {
        const p = apply(m, plan.panel[0], plan.panel[1]);
        label(c, String(look.number), p.x, p.y, plan.panel[2] * -m[3], '#15181c', { stretch: 1.05 });
      }
    } else if (look.decal !== 'none') for (const [u, v, w, h, a] of look.decal === 'stripe' || look.decal === 'bolt' ? plan.decal.slice(0, -1) : plan.decal) {
      const p = apply(m, u, v);
      const z: DecalArea = { x: p.x, y: p.y, w: w * m[0], h: h * -m[3], a };
      drawDecal(c, ink, z);
    }
    c.restore();
  };
}
/** Accent de même teinte que la peinture : une nuance prend le relais, sinon la livrée disparaît. */
export function accentOf(look: PlayerLook): number {
  const paint = PAINTS[look.paint].hex, accent = PAINTS[look.accent].hex;
  return paint === accent ? mix(paint, luma(paint) > 0.45 ? 0x10161c : 0xf2ead8, 0.62) : accent;
}

/** Repose-pied rehaussé, boulonné au cadre : c'est là que la physique pose le pilote. */
function peg(c: Ctx): void {
  const { x, y } = GEO.pegs;
  part(c, shape([[x - 0.03, y - 0.012], [x + 0.034, y - 0.012], [x + 0.03, y - 0.075], [x + 0.006, y - 0.1], [x - 0.02, y - 0.08]], 0.018), IRON, { shine: 0.4 });
  screw(c, x + 0.005, y - 0.075, 0.008);
  part(c, rect(x - 0.056, y - 0.024, 0.112, 0.022, 0.006), 0x86898b, { shine: 0.7 });
  c.fillStyle = INK;
  for (let i = 0; i < 6; i++) c.fillRect(x - 0.046 + i * 0.0172, y - 0.009, 0.008, 0.0075);
}
function tailLamp(c: Ctx, m: Machine): void {
  const { x, y, a } = m.taillight;
  c.save();
  c.translate(x + 0.016, y - 0.002);
  c.rotate(a - Math.PI);
  part(c, rect(-0.004, -0.017, 0.03, 0.032, 0.007), BLACK);
  const s = rect(-0.02, -0.016, 0.022, 0.03, 0.007);
  part(c, s, 0xd22f1c, { shine: 0.7 });
  c.restore();
}

// ───────────────────────── pots de rechange ─────────────────────────
/** Cheminée de camion : fût chromé coudé au bout, manchon perforé, suie. */
function chimney(c: Ctx, x: number, y: number): void {
  const r = 0.037, top = y + STACK_H;
  part(c, shape([[x - r, y - 0.02], [x + r, y - 0.02], [x + r, top - 0.1], [x + r - 0.028, top], [x - r - 0.036, top], [x - r - 0.004, top - 0.1]], 0.03), CHROME, { a: Math.PI * 0.94, shine: 0.9 });
  // suie au débouché
  c.save();
  c.globalCompositeOperation = 'source-atop';
  c.fillStyle = 'rgba(10,10,12,0.5)';
  c.fill(shape([[x - 0.1, top + 0.01], [x + 0.06, top + 0.01], [x + 0.06, top - 0.03], [x + 0.01, top - 0.055], [x - 0.04, top - 0.035], [x - 0.1, top - 0.06]], 0.02).path);
  c.restore();
  part(c, shape([[x - r * 1.36, y + 0.06], [x + r * 1.36, y + 0.06], [x + r * 1.36, y + 0.33], [x - r * 1.36, y + 0.33]], 0.012), 0x66696c, { a: Math.PI * 0.94, shine: 0.45, scratch: 12 });
  c.fillStyle = INK;
  for (let i = 0; i < 6; i++)
    for (const s of [-1, 0, 1]) c.fill(rect(x + s * 0.027 - 0.0065, y + 0.088 + i * 0.038, 0.013, 0.022, 0.0065).path);
  for (const k of [0.045, 0.332]) part(c, rect(x - r * 1.5, y + k, r * 3, 0.018, 0.005), 0xa6a8aa, { a: Math.PI * 0.94 });
}
/** Clapet articulé à gauche, qui claque au rythme du moteur. */
function flap(c: Ctx): void {
  part(c, shape([[-0.004, -0.004], [0.088, -0.004], [0.094, 0.004], [0.08, 0.012], [0.0, 0.012]], 0.005), 0x9a9c9e);
  screw(c, 0, 0.003, 0.007);
}
/** Corne de brume en laiton, dessinée le long de +x, pavillon au bout. */
function foghorn(c: Ctx, len: number): void {
  const r = 0.1, BRASS = 0xb98a3c;
  const s = shape([[-0.03, -0.018], [len * 0.36, -0.024], [len * 0.68, -0.042], [len * 0.9, -r * 0.78], [len, -r, 0.006], [len, r, 0.006], [len * 0.9, r * 0.78], [len * 0.68, 0.042], [len * 0.36, 0.024], [-0.03, 0.018]], 0.1);
  // l'image est retournée par l'appelant : la lumière vient d'en bas dans ce repère
  part(c, s, BRASS, { a: -Math.PI / 2, shine: 0.75, scratch: 21 });
  crease(c, [[len * 0.36, -0.024], [len * 0.37, 0], [len * 0.36, 0.024]]);
  crease(c, [[len * 0.68, -0.042], [len * 0.7, 0], [len * 0.68, 0.042]]);
  // vert-de-gris au creux du pavillon
  c.save();
  c.clip(s.path);
  c.fillStyle = 'rgba(74,140,120,0.35)';
  for (const [x, y, w] of [[0.8, 0.045, 0.02], [0.88, 0.06, 0.026], [0.74, 0.02, 0.012], [0.5, 0.014, 0.014], [0.93, 0.03, 0.012]] as const) c.fill(shape([[len * x - w, y - w * 0.4], [len * x + w * 0.4, y - w * 0.5], [len * x + w, y + w * 0.3], [len * x - w * 0.5, y + w * 0.5]], w).path);
  c.restore();
  part(c, rect(len * 0.1, 0.02, 0.11, 0.042, 0.016), 0xa33a26, { a: -Math.PI / 2, shine: 0.5 });
  for (const x of [0.07, 0.46]) part(c, rect(len * x, -0.032, 0.016, 0.064, 0.004), 0x8f9294, { a: -Math.PI / 2 });
  // gueule : lèvre roulée et trou noir
  const lip = new Path2D();
  lip.ellipse(len, 0, r * 0.32, r * 1.03, 0, 0, 7);
  c.save();
  c.lineWidth = STROKE * 2;
  c.strokeStyle = INK;
  c.stroke(lip);
  c.fillStyle = css(mix(BRASS, 0xffffff, 0.3));
  c.fill(lip);
  c.beginPath();
  c.ellipse(len + 0.004, 0, r * 0.24, r * 0.88, 0, 0, 7);
  c.fillStyle = '#1d1409';
  c.fill();
  c.restore();
}

function drawBody(c: Ctx, look: PlayerLook, sheet: Sheet, img: HTMLCanvasElement): void {
  const { bike, exhaust } = look;
  const f = FITS[bike], m = fitMap(f), plan = PLANS[bike];
  const out = facing(bike);
  const [bx, by, bw, bh] = f.rect;
  const muffler = region(plan.muffler);
  if (exhaust === 'twin') {
    // deux silencieux d'origine affinés, en éventail sur le même collecteur
    for (const [turn, thin, long, dy] of [[-0.12, 0.7, 1.08, 0.012], [0.13, 0.7, 1, -0.01]] as const) {
      c.save();
      c.translate(out.x, out.y + dy);
      c.rotate(out.a + turn);
      c.scale(long, thin);
      c.rotate(-out.a);
      c.translate(-out.x, -out.y);
      blit(c, img, [0, 0, sheet.w, bh], m, muffler);
      c.restore();
    }
    // raccord en Y
    pipe(c, line([[out.x + 0.03, out.y - 0.016], [out.x - 0.02, out.y + 0.006]]), 0.05, 0x8d8276);
  } else if (exhaust === 'stack') {
    const s = STACK[bike];
    pipe(c, line([[out.x + 0.03, out.y - 0.014], [out.x - 0.06, out.y + 0.02], [s.x + 0.02, s.y - 0.1], [s.x, s.y + 0.04]], 0.08), 0.05, 0x8d8276);
    chimney(c, s.x, s.y);
  } else if (exhaust === 'horn') {
    c.save();
    c.translate(out.x, out.y);
    c.rotate(out.a);
    c.scale(1, -1);
    foghorn(c, out.len + 0.1);
    c.restore();
  }
  let body: Path2D | undefined;
  if (exhaust !== 'stock') {
    // tout le corps sauf le silencieux : le trou est rendu par la règle pair-impair
    body = new Path2D();
    body.rect(bx, by, bw, bh);
    body.addPath(muffler);
  }
  c.save();
  c.transform(...m);
  if (body) c.clip(body, 'evenodd');
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, bx, by, bw, bh, bx, by, bw, bh);
  c.restore();
  const M = ART_MACHINES[bike];
  if (bike !== 'mule') tailLamp(c, M);
  peg(c);
  // optique allumée
  const h = M.headlight;
  if (bike === 'mule') lamp(c, h.x - 0.006, h.y - 0.002, 0.0065, 0.066, -0.03, '#fff6dc', 'rgba(255,226,160,0.9)');
  else lamp(c, h.x, h.y, 0.011, 0.03, 0.12, '#fffaf0', 'rgba(255,232,180,0.9)');
}

// ───────────────────────── pièces mobiles ─────────────────────────
function swingarm(c: Ctx, bike: BikeId, L: number): void {
  if (bike === 'mule') {
    pipe(c, line([[0.02, 0.0], [-L * 0.5, 0.004], [-L, 0]], 0.1), 0.046, 0x3d3f42);
    part(c, rect(-L - 0.05, -0.026, 0.1, 0.052, 0.01), 0x55585b, { shine: 0.4 });
  } else {
    const col = bike === 'puce' ? 0x54575a : ALU;
    const s = shape([[0.03, 0.034], [-0.08, 0.044], [-L * 0.5, 0.036], [-L + 0.03, 0.024], [-L - 0.055, 0.023, 0.012], [-L - 0.055, -0.023, 0.012], [-L * 0.5, -0.026], [0.0, -0.036], [0.036, -0.014]], 0.04);
    part(c, s, col, { shine: 0.55, scratch: 5 });
    // renfort embouti
    const e = shape([[-0.075, 0.018], [-L * 0.48, 0.015], [-L * 0.62, 0.004], [-L * 0.48, -0.01], [-0.09, -0.015]], 0.012);
    c.fillStyle = 'rgba(10,11,13,0.3)';
    c.fill(e.path);
    c.strokeStyle = 'rgba(10,11,13,0.7)';
    c.lineWidth = STROKE * 0.6;
    c.stroke(e.path);
    part(c, rect(-L - 0.044, -0.013, 0.07, 0.026, 0.006), 0x8a8d8f, { outline: STROKE * 0.6 });
  }
  screw(c, -L, 0, 0.021, 0xb4b6b8);
  screw(c, 0, 0, 0.018);
}
function spring(c: Ctx, len: number, r: number, color: number): void {
  const n = 6, y0 = -len * 0.2, h = len * 0.68, p = h / n;
  pipe(c, line([[0, y0], [0, -len]]), r * 0.6, 0xa6a8aa);
  for (let i = 0; i < n; i++) pipe(c, line([[r, y0 - (i + 0.55) * p], [-r, y0 - (i + 1) * p]]), 0.01, mix(color, 0x0a0c10, 0.55), { shine: 0.1 });
  for (let i = 0; i < n; i++) pipe(c, line([[-r, y0 - i * p], [r, y0 - (i + 0.55) * p]]), 0.0145, color, { shine: 0.6 });
  part(c, rect(-r * 1.1, y0 - h - 0.012, r * 2.2, 0.014, 0.004), 0x6c6f72);
}
function damper(c: Ctx, len: number, r: number): void {
  part(c, rect(-r * 0.62, -len * 0.24, r * 1.24, len * 0.23, 0.008), 0x5a5d60, { a: Math.PI });
  part(c, rect(-r * 1.15, -len * 0.235, r * 2.3, 0.014, 0.004), 0x8a8d8f);
  screw(c, 0, 0, 0.012);
}
/** Bas de fourche : origine à l'axe de roue, +y le long de la fourche. */
function forkLow(c: Ctx, bike: BikeId, accent: number): void {
  const m = ART_MACHINES[bike];
  const LEFT = Math.PI * 0.94;
  if (m.fork.usd) {
    pipe(c, line([[0, 0.03], [0, 0.56]]), 0.034, CHROME, { cap: 'butt', shine: 0.9 });
    // protège-fourche à l'accent, puis collier du garde-boue
    part(c, shape([[-0.02, 0.05], [0.026, 0.05], [0.025, 0.16], [0.017, 0.235], [-0.01, 0.235], [-0.02, 0.15]], 0.014), accent, { a: LEFT, shine: 0.45, scratch: 8 });
  } else {
    const w = bike === 'mule' ? 0.06 : 0.05;
    const top = bike === 'mule' ? m.fork.low : 0.325;
    part(c, shape([[-w * 0.42, 0.0], [w * 0.5, 0.0], [w / 2, 0.09], [w / 2, top], [-w / 2, top], [-w / 2, 0.07]], 0.01), bike === 'mule' ? 0x55585b : ALU, { a: LEFT, shine: bike === 'mule' ? 0.35 : 0.6 });
    if (bike === 'mule') part(c, rect(-w * 0.58, top - 0.014, w * 1.16, 0.026, 0.006), 0x7c7f82, { a: LEFT });
  }
  // étrier de frein et patte d'axe
  part(c, shape([[-0.082, 0.052], [-0.026, 0.044], [-0.022, 0.13], [-0.068, 0.138]], 0.014), luma(accent) < 0.25 ? 0xb08434 : accent, { shine: 0.4 });
  screw(c, -0.055, 0.074, 0.006);
  screw(c, -0.05, 0.115, 0.006);
  part(c, shape([[-0.03, -0.034], [0.03, -0.034], [0.034, 0.055], [-0.034, 0.055]], 0.016), bike === 'mule' ? 0x55585b : 0x9a9c9e, { a: LEFT, shine: 0.5 });
  screw(c, 0, 0, 0.02, 0xc2c4c6);
}
function drawFender(c: Ctx, bike: BikeId, img: HTMLCanvasElement): void {
  const f = FITS[bike].fender;
  const k = (GEO.frontR + 0.024) / f.r;
  const cs = Math.cos(-f.a) * k, sn = Math.sin(-f.a) * k;
  const m: Map6 = [cs, sn, sn, -cs, -(cs * f.c[0] + sn * f.c[1]), -(sn * f.c[0] - cs * f.c[1])];
  blit(c, img, f.rect, m);
  if (bike === 'puce') return;
  // collier : relie les deux moitiés du garde-boue de part et d'autre de la jambe
  const r = GEO.frontR + 0.044, w = bike === 'mule' ? 0.062 : 0.056;
  part(c, shape([[-w, r - 0.034], [w, r - 0.034], [w, r + 0.022], [w * 0.6, r + 0.032], [-w * 0.6, r + 0.032], [-w, r + 0.022]], 0.01), bike === 'mule' ? 0x5c5f62 : 0x9a9c9e, { a: Math.PI * 0.94, shine: 0.5 });
  for (const s of [-1, 1]) screw(c, s * w * 0.74, r - 0.006, 0.0065);
}
function forkUp(c: Ctx, bike: BikeId): void {
  const m = ART_MACHINES[bike];
  const up = m.fork.top - m.fork.clamp;
  pipe(c, line([[0, up], [0, -0.3]]), bike === 'mule' ? 0.044 : 0.034, CHROME, { cap: 'butt', shine: 0.95 });
}
function gaiter(c: Ctx, len: number): void {
  const n = 6;
  for (let i = 0; i < n; i++) {
    const p = len / n, y = -(i + 0.5) * p;
    const s = shape([[-0.037, y - p * 0.2], [-0.028, y - p * 0.5], [0.028, y - p * 0.5], [0.037, y - p * 0.2], [0.037, y + p * 0.2], [0.028, y + p * 0.5], [-0.028, y + p * 0.5], [-0.037, y + p * 0.2]], 0.006);
    part(c, s, 0x3a3c3f, { a: Math.PI * 0.94, shine: 0.35, outline: STROKE * 0.6 });
  }
}

export function addMachineArt(atlas: Atlas, look: PlayerLook, sheet: Sheet): void {
  const { bike } = look;
  const f = FITS[bike], m = ART_MACHINES[bike];
  const accent = accentOf(look);
  const img = dye(sheet, { paint: liveryOf(look, fitMap(f)) });
  const top = look.exhaust === 'stack' ? 0.76 : 0.66;
  atlas.add('body', [-1.0, -0.34, 0.8, top], (c) => drawBody(c, look, sheet, img));
  atlas.add('fender', [-0.42, -0.06, 0.42, 0.44], (c) => drawFender(c, bike, img));
  const L = Math.hypot(GEO.rear.x - m.pivot.x, GEO.rear.y - m.pivot.y);
  atlas.add('arm', [-L - 0.08, -0.07, 0.06, 0.07], (c) => swingarm(c, bike, L));
  const r = bike === 'mule' ? 0.034 : 0.036;
  const coil = luma(accent) < 0.25 ? (bike === 'mule' ? CHROME : 0xc23a26) : accent;
  atlas.add('spring', [-0.055, -m.shock.len - 0.03, 0.055, 0.03], (c) => {
    spring(c, m.shock.len, r, coil);
    screw(c, 0, -m.shock.len, 0.011);
  });
  atlas.add('damper', [-0.055, -m.shock.len * 0.3, 0.055, 0.03], (c) => damper(c, m.shock.len, r));
  atlas.add('forkLow', [-0.1, -0.06, 0.06, 0.58], (c) => forkLow(c, bike, accent));
  if (!m.fork.usd) atlas.add('forkUp', [-0.045, -0.32, 0.045, m.fork.top - m.fork.clamp + 0.02], (c) => forkUp(c, bike));
  if (m.fork.gaiter) atlas.add('gaiter', [-0.05, -m.fork.gaiter - 0.01, 0.05, 0.01], (c) => gaiter(c, m.fork.gaiter));
  if (look.exhaust === 'stack') atlas.add('flap', [-0.02, -0.025, 0.11, 0.03], flap);
  addGlows(atlas);
}
