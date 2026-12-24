import { GEO } from '@shared/bikes';
import { TORSO } from '@shared/riderpose';
import type { Atlas } from './atlas';
import { cast, clipped, cloth, css, disc, edge, line, lit, luma, metal, mix, painted, rect, rubber, shape, STEEL, stitch, type Ctx, type Pt } from './paint';

export { TORSO };
/** Cotes propres à chaque jeu de pièces, dessiné ou peint. */
export interface RiderKit {
  /** du poignet au centre de la poignée */
  palm: number;
  /** cheville au-dessus du repose-pied et léger recul : la voûte du pied repose sur le cale-pied */
  ankle: { x: number; y: number };
  /** pièces issues des images : pas de genouillère séparée, blouson par-dessus la cuisse */
  art: boolean;
}
const ANKLE = { x: -0.05, y: 0.092 };
export const DRAWN_KIT: RiderKit = { palm: 0.052, ankle: ANKLE, art: false };

const { thigh: THIGH, shin: SHIN, armUpper: UPPER, armLower: FORE } = GEO;

/**
 * Membre fuselé le long de -y : deux demi-disques concentriques aux articulations.
 * Deux segments qui partagent le même rayon à la jointure se raccordent sans cassure à tous les angles.
 */
function limb(L: number, r0: number, r1: number, front: readonly Pt[], back: readonly Pt[]) {
  const p = new Path2D();
  p.arc(0, 0, r0, 0, Math.PI);
  const curve = (pts: readonly Pt[], x: number, y: number) => {
    // spline quadratique passant par les milieux : silhouette musclée sans bosse
    for (let i = 0; i < pts.length; i++) {
      const [px, py] = pts[i];
      const n = pts[i + 1];
      p.quadraticCurveTo(px, py, n ? (px + n[0]) / 2 : x, n ? (py + n[1]) / 2 : y);
    }
  };
  curve(back, -r1, -L);
  p.arc(0, -L, r1, Math.PI, Math.PI * 2);
  curve(front, r0, 0);
  p.closePath();
  const w = Math.max(r0, ...front.map((q) => q[0]), ...back.map((q) => -q[0])) + 0.004;
  return { path: p, x0: -w, y0: -L - r1, x1: w, y1: r0 };
}

interface Outfit {
  suit: number;
  accent: number;
  /** renforts et cuir */
  dark: number;
}

function torso(c: Ctx, o: Outfit): void {
  // pantalon : bassin et fessier
  const hips = shape([[-0.115, 0.1], [-0.155, 0.0], [-0.14, -0.085], [-0.04, -0.125], [0.07, -0.1], [0.115, -0.01], [0.11, 0.1]], 0.09);
  cloth(c, hips, o.suit, { light: -0.35, seed: 31, folds: [[[-0.14, 0.0], [-0.05, -0.03], [0.03, -0.075]], [[0.1, 0.0], [0.04, -0.02], [0.0, -0.07]]] });
  const jacket = shape([
    [-0.06, 0.605], [-0.125, 0.555], [-0.158, 0.43], [-0.15, 0.29], [-0.122, 0.16], [-0.118, 0.055], [0.0, 0.035], [0.112, 0.055],
    [0.128, 0.17], [0.15, 0.3], [0.148, 0.42], [0.105, 0.53], [0.055, 0.6],
  ], 0.075);
  cloth(c, jacket, o.suit, {
    light: 0.1,
    seed: 32,
    decal: () => {
      // empiècement d'épaule et bande de poitrine
      c.fillStyle = css(o.accent);
      c.fill(shape([[-0.2, 0.62], [-0.2, 0.47], [-0.04, 0.4], [0.06, 0.43], [0.2, 0.52], [0.2, 0.65]], 0.05).path);
      c.fill(shape([[0.02, 0.3], [0.2, 0.36], [0.2, 0.31], [0.03, 0.25]], 0.01).path);
      c.fillStyle = css(lit(o.suit, -0.35));
      c.fill(shape([[-0.035, 0.42], [0.02, 0.4], [0.03, 0.2], [0.015, 0.02], [-0.05, 0.02], [-0.045, 0.2]], 0.03).path);
    },
    folds: [
      [[0.13, 0.15], [0.06, 0.12], [-0.02, 0.13]],
      [[0.14, 0.24], [0.08, 0.19], [0.03, 0.2]],
      [[-0.12, 0.15], [-0.06, 0.11], [0.0, 0.1]],
      [[-0.1, 0.4], [-0.02, 0.36], [0.06, 0.38]],
    ],
  });
  stitch(c, line([[-0.15, 0.47], [-0.04, 0.4], [0.06, 0.43], [0.14, 0.485]], 0.05));
  // protection dorsale articulée : quatre plaques qui se chevauchent
  for (let i = 0; i < 4; i++) {
    const y = 0.15 + i * 0.093;
    const x = [-0.128, -0.15, -0.16, -0.146][i];
    const s = shape([[x - 0.022, y], [x + 0.04, y + 0.006], [x + 0.046, y + 0.088], [x + 0.004 - (i === 3 ? -0.02 : 0.012), y + 0.106]], 0.022);
    cast(c, s, 0x33393f, { seed: 40 + i });
  }
  // ceinture, boucle
  const belt = shape([[-0.125, 0.045], [0.0, 0.026], [0.118, 0.045], [0.12, 0.09], [0.0, 0.07], [-0.127, 0.09]], 0.02);
  rubber(c, belt, 0x1f2225);
  metal(c, rect(0.064, 0.036, 0.034, 0.042, 0.006), STEEL);
  // col montant
  const collar = shape([[-0.085, 0.575], [-0.07, 0.655], [0.05, 0.65], [0.075, 0.575], [0.0, 0.55]], 0.025);
  cloth(c, collar, lit(o.dark, 0.08), { light: 0.1, seed: 35 });
}

function thigh(c: Ctx, o: Outfit): void {
  const s = limb(THIGH, 0.106, 0.07, [[0.072, -THIGH + 0.06], [0.092, -THIGH * 0.55], [0.118, -0.1]], [[-0.112, -0.08], [-0.1, -THIGH * 0.5], [-0.076, -THIGH + 0.07]]);
  cloth(c, s, o.suit, {
    light: 0.3,
    seed: 51,
    decal: () => {
      c.fillStyle = css(o.accent);
      c.fill(shape([[-0.03, -0.05], [0.035, -0.06], [0.03, -0.24], [0.0, -0.3], [-0.03, -0.22]], 0.03).path);
      c.fillStyle = css(lit(o.suit, -0.4));
      c.fill(shape([[-0.12, -0.06], [-0.06, -0.12], [-0.05, -0.3], [-0.12, -0.36]], 0.03).path);
    },
    folds: [
      [[0.1, -0.02], [0.05, -0.05], [-0.02, -0.035]],
      [[0.105, -0.07], [0.06, -0.09], [0.0, -0.08]],
      [[-0.075, -0.31], [-0.02, -0.325], [0.03, -0.3]],
      [[-0.07, -0.35], [-0.01, -0.365], [0.05, -0.35]],
    ],
  });
  stitch(c, line([[-0.035, -0.06], [-0.036, -0.22], [0.0, -0.31], [0.036, -0.24], [0.04, -0.07]], 0.03));
}
/** Tibia : le pantalon rentre dans une botte haute à boucles. */
function shin(c: Ctx, o: Outfit): void {
  const s = limb(SHIN, 0.07, 0.049, [[0.052, -SHIN + 0.05], [0.066, -SHIN * 0.5], [0.074, -0.06]], [[-0.08, -0.05], [-0.088, -SHIN * 0.42], [-0.056, -SHIN + 0.07]]);
  cloth(c, s, o.suit, { light: 0.2, seed: 61, folds: [[[-0.07, -0.05], [-0.01, -0.07], [0.05, -0.05]], [[-0.07, -0.09], [-0.02, -0.11], [0.04, -0.1]]] });
  const boot = shape([[-0.1, -0.145], [0.084, -0.13], [0.074, -0.3], [0.058, -0.5], [-0.058, -0.5], [-0.076, -0.32]], 0.012);
  clipped(c, s, () => {
    cast(c, boot, 0x2c3136, { seed: 62 });
    // plaque tibiale claire et boucles
    painted(c, shape([[0.022, -0.15], [0.09, -0.145], [0.08, -0.32], [0.05, -0.4], [0.026, -0.36]], 0.02), o.accent, { seed: 63, dirt: 0.8, gloss: 0.6 });
  });
  for (let i = 0; i < 3; i++) {
    const y = -0.19 - i * 0.075;
    rubber(c, rect(-0.074 + i * 0.006, y - 0.011, 0.105 - i * 0.004, 0.021, 0.006), 0x17191c);
    metal(c, rect(-0.012, y - 0.015, 0.032, 0.029, 0.006), 0xb9c0c2);
  }
  edge(c, s, 0.006, 0.55);
}
/** Genouillère, posée par-dessus la jointure cuisse-tibia. */
function kneePad(c: Ctx, o: Outfit): void {
  const s = shape([[-0.012, 0.075], [0.05, 0.08], [0.088, 0.03], [0.09, -0.04], [0.066, -0.115], [0.018, -0.12], [0.0, -0.05]], 0.045);
  painted(c, s, o.dark, { gloss: 0.7, seed: 71, dirt: 0.8 });
  const cup = shape([[0.024, 0.045], [0.064, 0.036], [0.076, -0.012], [0.056, -0.054], [0.018, -0.045]], 0.03);
  painted(c, cup, o.accent, { seed: 72, dirt: 0.6 });
  c.strokeStyle = 'rgba(6,9,12,0.75)';
  c.lineWidth = 0.017;
  c.stroke(line([[-0.066, 0.028], [-0.02, 0.02], [0.01, 0.022]], 0.02));
}
/** Pied : origine à la cheville, semelle crantée sur le repose-pied. */
function foot(c: Ctx, o: Outfit): void {
  const h = ANKLE.y;
  const s = shape([[-0.056, 0.062], [0.052, 0.062], [0.066, -0.002], [0.14, -0.026], [0.188, -0.052], [0.19, -h + 0.018, 0.01], [-0.085, -h + 0.018, 0.012], [-0.09, -0.035], [-0.062, 0.0]], 0.035);
  cast(c, s, 0x2f353a, { seed: 81 });
  // coque d'orteil, talon et semelle
  painted(c, shape([[0.105, -0.022], [0.16, -0.036], [0.19, -0.056], [0.19, -h + 0.018], [0.116, -h + 0.018]], 0.02), mix(o.accent, 0x2b3035, 0.15), { seed: 82, dirt: 1 });
  const sole = shape([[-0.092, -h + 0.024], [0.194, -h + 0.024], [0.196, -h + 0.006], [0.17, -h], [0.03, -h], [0.02, -h + 0.008], [-0.03, -h + 0.008], [-0.036, -h - 0.006], [-0.09, -h - 0.006]], 0.005);
  rubber(c, sole, 0x141618);
  rubber(c, shape([[-0.07, 0.03], [0.058, 0.004], [0.066, -0.016], [-0.075, 0.008]], 0.01), 0x17191c);
  metal(c, rect(-0.012, 0.002, 0.032, 0.026, 0.006), 0xb9c0c2);
}

function upperArm(c: Ctx, o: Outfit): void {
  const s = limb(UPPER, 0.082, 0.056, [[0.06, -UPPER + 0.05], [0.082, -UPPER * 0.5], [0.09, -0.06]], [[-0.092, -0.06], [-0.074, -UPPER * 0.55], [-0.062, -UPPER + 0.05]]);
  cloth(c, s, o.suit, {
    light: -0.15,
    seed: 91,
    folds: [[[-0.05, -0.21], [0.0, -0.225], [0.05, -0.205]], [[-0.05, -0.255], [0.0, -0.265], [0.045, -0.245]], [[0.07, -0.12], [0.03, -0.13], [-0.01, -0.12]]],
  });
  // épaulière
  const pad = shape([[-0.084, 0.02], [-0.05, 0.08], [0.03, 0.086], [0.084, 0.03], [0.078, -0.06], [0.035, -0.115], [-0.035, -0.11], [-0.078, -0.055]], 0.06);
  painted(c, pad, o.accent, { seed: 92, dirt: 0.5, gloss: 0.8 });
  c.strokeStyle = 'rgba(6,9,12,0.5)';
  c.lineWidth = 0.005;
  c.stroke(line([[-0.06, -0.045], [0.0, -0.072], [0.062, -0.04]], 0.05));
}
function foreArm(c: Ctx, o: Outfit): void {
  const s = limb(FORE, 0.056, 0.036, [[0.04, -FORE + 0.04], [0.054, -FORE * 0.5], [0.06, -0.05]], [[-0.066, -0.05], [-0.06, -FORE * 0.45], [-0.042, -FORE + 0.04]]);
  cloth(c, s, o.suit, {
    light: -0.2,
    seed: 101,
    decal: () => {
      c.fillStyle = css(o.accent);
      c.fillRect(-0.1, -0.2, 0.2, 0.045);
      c.fillRect(-0.1, -0.14, 0.2, 0.014);
    },
    folds: [[[-0.045, -0.05], [0.0, -0.065], [0.045, -0.045]]],
  });
  // coudière et manchette du gant
  cast(c, shape([[-0.07, 0.03], [-0.035, 0.05], [-0.012, 0.0], [-0.02, -0.07], [-0.058, -0.075], [-0.074, -0.02]], 0.03), 0x33393f, { seed: 102 });
  rubber(c, shape([[-0.05, -FORE + 0.055], [0.05, -FORE + 0.055], [0.043, -FORE - 0.02], [-0.043, -FORE - 0.02]], 0.014), o.dark);
  stitch(c, line([[-0.044, -FORE + 0.04], [0.044, -FORE + 0.04]]));
}
/** Poing serré sur la poignée : origine au poignet, la poignée passe à DRAWN_KIT.palm sous lui. */
function fist(c: Ctx, o: Outfit): void {
  const s = shape([[-0.036, 0.012], [0.034, 0.012], [0.052, -0.03], [0.05, -0.085], [0.015, -0.106], [-0.036, -0.098], [-0.052, -0.05]], 0.034);
  cast(c, s, o.dark, { seed: 111 });
  // quatre doigts enroulés
  for (let i = 0; i < 4; i++) {
    const y = -0.026 - i * 0.0195;
    const f = shape([[0.0, y + 0.009], [0.052 - i * 0.003, y + 0.009], [0.057 - i * 0.003, y - 0.009], [0.0, y - 0.0095]], 0.009);
    cast(c, f, lit(o.dark, 0.1), { seed: 112 + i, shadow: false });
  }
  painted(c, shape([[-0.034, -0.012], [0.004, -0.014], [-0.002, -0.066], [-0.036, -0.07]], 0.014), o.accent, { seed: 113, gloss: 0.6, dirt: 0.4 });
  cast(c, shape([[-0.03, -0.07], [0.012, -0.066], [0.03, -0.088], [0.012, -0.104], [-0.026, -0.098]], 0.014), lit(o.dark, 0.06), { seed: 116 });
}
/** Main ouverte : chute, signes au coéquipier. */
function palm(c: Ctx, o: Outfit): void {
  const finger = (x0: number, y0: number, x1: number, y1: number, w: number) => {
    c.lineCap = 'round';
    for (const [k, col] of [[1.35, '#07090b'], [1, css(o.dark)], [0.4, css(lit(o.dark, 0.28))]] as const) {
      c.lineWidth = w * k;
      c.strokeStyle = col;
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x1, y1);
      c.stroke();
    }
  };
  finger(0.03, -0.03, 0.074, -0.066, 0.02);
  for (let i = 0; i < 4; i++) finger(-0.03 + i * 0.019, -0.07, -0.052 + i * 0.032, -0.142 - (i === 1 || i === 2 ? 0.014 : 0), 0.019);
  const s = shape([[-0.034, 0.012], [0.034, 0.012], [0.044, -0.04], [0.036, -0.088], [-0.04, -0.088], [-0.044, -0.04]], 0.026);
  cast(c, s, o.dark, { seed: 121 });
  painted(c, shape([[-0.026, -0.018], [0.026, -0.018], [0.024, -0.062], [-0.024, -0.062]], 0.014), o.accent, { seed: 122, gloss: 0.6, dirt: 0.4 });
}
function neck(c: Ctx, o: Outfit): void {
  // cache-cou en tissu, de l'épaule vers la tête (+y)
  const s = shape([[-0.072, -0.05], [0.07, -0.05], [0.066, 0.1], [0.074, 0.22], [-0.074, 0.22], [-0.064, 0.1]], 0.03);
  cloth(c, s, lit(o.dark, 0.04), { light: 0.1, seed: 131, folds: [[[-0.05, 0.03], [0.0, 0.01], [0.05, 0.03]], [[-0.05, 0.08], [0.0, 0.06], [0.05, 0.08]], [[-0.05, 0.13], [0.0, 0.11], [0.05, 0.13]]] });
}

export function addSuit(atlas: Atlas, suit: number, accent: number): void {
  const o: Outfit = {
    suit,
    // deux fois la même couleur : l'accent devient une nuance pour que les renforts restent lisibles
    accent: accent === suit ? mix(suit, luma(suit) > 0.45 ? 0x10161c : 0xf2ead8, 0.55) : accent,
    dark: luma(suit) < 0.25 ? 0x454c53 : 0x2b3036,
  };
  atlas.add('torso', [-0.19, -0.14, 0.19, 0.67], (c) => torso(c, o));
  atlas.add('thigh', [-0.13, -THIGH - 0.09, 0.13, 0.12], (c) => thigh(c, o));
  atlas.add('shin', [-0.1, -SHIN - 0.06, 0.1, 0.085], (c) => shin(c, o));
  atlas.add('knee', [-0.09, -0.14, 0.11, 0.1], (c) => kneePad(c, o));
  atlas.add('foot', [-0.11, -0.12, 0.215, 0.08], (c) => foot(c, o));
  atlas.add('armUpper', [-0.11, -UPPER - 0.07, 0.11, 0.1], (c) => upperArm(c, o));
  atlas.add('armLower', [-0.09, -FORE - 0.05, 0.08, 0.07], (c) => foreArm(c, o));
  atlas.add('fist', [-0.07, -0.13, 0.08, 0.03], (c) => fist(c, o));
  atlas.add('palm', [-0.08, -0.19, 0.1, 0.03], (c) => palm(c, o));
  atlas.add('neck', [-0.09, -0.06, 0.09, 0.23], (c) => neck(c, o));
  addShadow(atlas);
}
/** Ombre de contact, glissée entre un membre et le buste. */
export function addShadow(atlas: Atlas): void {
  atlas.add('shadow', [-0.14, -0.14, 0.14, 0.14], (c) => {
    // ombre de contact douce glissée entre deux pièces
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 0.14);
    g.addColorStop(0, 'rgba(3,6,12,0.62)');
    g.addColorStop(1, 'rgba(3,6,12,0)');
    c.fillStyle = g;
    c.fill(disc(0, 0, 0.14).path);
  }, 0.4);
}
