/**
 * Quels points du maillage MediaPipe appartiennent à quoi, et le visage de référence.
 * « R » = côté droit de la personne, donc à GAUCHE de l'image non retournée.
 * Tous les contours sont rangés de gauche à droite dans l'image.
 */
import { CANON_TRIS, CANON_XYZ } from './mesh-data';

/** points du maillage, puis les 10 points d'iris (468 à 477) ajoutés par FaceLandmarker */
export const MESH_POINTS = 468;
export const LANDMARKS = 478;

/** Cadrage normalisé de FaceSet : l'image fait 1 × 1, y vers le bas. */
export const EYE_Y = 0.42;
export const CHIN_Y = 0.93;
export const CENTER_X = 0.5;

/** Contour du visage, dans le sens horaire en partant du haut du front. */
export const OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
] as const;

/** Contours fermés des yeux : 9 points de paupière supérieure (coin à coin), puis 7 de paupière inférieure. */
export const EYE_R = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7] as const;
export const EYE_L = [362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382] as const;
/** centre puis 4 bords de chaque iris */
export const IRIS_R = [468, 469, 470, 471, 472] as const;
export const IRIS_L = [473, 474, 475, 476, 477] as const;

/** Sourcils : bord bas puis bord haut, de l'extérieur vers le nez. */
export const BROW_R_LOW = [46, 53, 52, 65, 55] as const;
export const BROW_R_TOP = [70, 63, 105, 66, 107] as const;
export const BROW_L_LOW = [276, 283, 282, 295, 285] as const;
export const BROW_L_TOP = [300, 293, 334, 296, 336] as const;

export const LIPS_OUTER_UPPER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291] as const;
export const LIPS_OUTER_LOWER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291] as const;
export const LIPS_INNER_UPPER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308] as const;
export const LIPS_INNER_LOWER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308] as const;

/** Anneaux dans l'épaisseur des lèvres, du plus proche du bord extérieur au plus proche de la bouche. */
export const LIPS_MID_UPPER = [
  [76, 184, 74, 73, 72, 11, 302, 303, 304, 408, 306],
  [62, 183, 42, 41, 38, 12, 268, 271, 272, 407, 292],
] as const;
export const LIPS_MID_LOWER = [
  [76, 77, 90, 180, 85, 16, 315, 404, 320, 307, 306],
  [62, 96, 89, 179, 86, 15, 316, 403, 319, 325, 292],
] as const;

/** repères isolés */
export const P = {
  forehead: 10,
  chin: 152,
  cheekR: 234,
  cheekL: 454,
  noseTip: 1,
  noseBase: 2,
  noseBridge: 168,
  wingR: 129,
  wingL: 358,
  nostrilR: 98,
  nostrilL: 327,
  jawR: 172,
  jawL: 397,
  mouthR: 61,
  mouthL: 291,
} as const;

/** zones de peau fiables (joues, front, nez) pour mesurer la lumière et la teinte */
export const SKIN_PATCHES = [
  [50, 118, 101, 36, 205],
  [280, 347, 330, 266, 425],
  [151, 108, 69, 67, 109],
  [151, 337, 299, 297, 338],
  [195, 5, 4, 51, 281],
] as const;

const eyeSets = [new Set<number>(EYE_R), new Set<number>(EYE_L)];
const mouthSet = new Set<number>([...LIPS_INNER_UPPER, ...LIPS_INNER_LOWER]);

/** Triangles de peau (sans l'ouverture des yeux ni de la bouche), et triangles d'ouverture. */
export const { SKIN_TRIS, OPENING_TRIS } = (() => {
  const skin: number[] = [];
  const opening: number[] = [];
  for (let t = 0; t < CANON_TRIS.length; t += 3) {
    const f = [CANON_TRIS[t], CANON_TRIS[t + 1], CANON_TRIS[t + 2]];
    const hole = eyeSets.some((s) => f.every((i) => s.has(i))) || f.every((i) => mouthSet.has(i));
    (hole ? opening : skin).push(...f);
  }
  return { SKIN_TRIS: skin, OPENING_TRIS: opening };
})();

/**
 * Le visage de référence dans le cadrage normalisé : x, y, z par point, 478 points (iris compris).
 * z suit la convention de MediaPipe : négatif = vers l'objectif.
 */
export function canonicalLandmarks(): Float32Array {
  const out = new Float32Array(LANDMARKS * 3);
  const eyeY = mean([...EYE_R, ...EYE_L].map((i) => CANON_XYZ[i * 3 + 1]));
  const k = (CHIN_Y - EYE_Y) / (eyeY - CANON_XYZ[P.chin * 3 + 1]);
  for (let i = 0; i < MESH_POINTS; i++) {
    out[i * 3] = CENTER_X + CANON_XYZ[i * 3] * k;
    out[i * 3 + 1] = EYE_Y + (eyeY - CANON_XYZ[i * 3 + 1]) * k;
    out[i * 3 + 2] = -CANON_XYZ[i * 3 + 2] * k;
  }
  // le modèle canonique a les lèvres entrouvertes : on les ferme, un visage au repos a la bouche close
  for (let j = 1; j < LIPS_INNER_UPPER.length - 1; j++) {
    const [u, l] = [LIPS_INNER_UPPER[j] * 3 + 1, LIPS_INNER_LOWER[j] * 3 + 1];
    out[u] = out[l] = (out[u] + out[l]) / 2;
  }
  // iris : 11,7 mm de diamètre chez tout le monde, à très peu près
  const r = 585 * k;
  for (const [ring, iris] of [
    [EYE_R, IRIS_R],
    [EYE_L, IRIS_L],
  ] as const) {
    const cx = mean(ring.map((i) => out[i * 3]));
    const cy = mean(ring.map((i) => out[i * 3 + 1]));
    const cz = mean(ring.map((i) => out[i * 3 + 2]));
    [
      [0, 0],
      [r, 0],
      [0, -r],
      [-r, 0],
      [0, r],
    ].forEach(([dx, dy], n) => out.set([cx + dx, cy + dy, cz], iris[n] * 3));
  }
  return out;
}

export function mean(v: readonly number[]): number {
  let s = 0;
  for (const x of v) s += x;
  return s / v.length;
}
