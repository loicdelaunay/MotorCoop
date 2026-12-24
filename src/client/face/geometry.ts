/**
 * Géométrie pure de la cabine : redressement, appréciation du cadrage, contour du visage.
 * Aucun accès au DOM : ce fichier est couvert par les tests.
 */
import {
  CENTER_X,
  CHIN_Y,
  EYE_L,
  EYE_R,
  EYE_Y,
  LANDMARKS,
  OVAL,
  P,
  canonicalLandmarks,
  mean,
} from './topology';
import type { ManualFace } from './protocol';

export type Pt = [number, number];

export const clamp = (v: number, lo = 0, hi = 1): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export const at = (pts: ArrayLike<number>, i: number): Pt => [pts[i * 3], pts[i * 3 + 1]];
const center = (pts: ArrayLike<number>, ids: readonly number[]): Pt => [mean(ids.map((i) => pts[i * 3])), mean(ids.map((i) => pts[i * 3 + 1]))];

// ───────────────────────── Redressement ─────────────────────────

/** Similitude directe : x' = a·x − b·y + tx ; y' = b·x + a·y + ty. */
export interface Similarity {
  a: number;
  b: number;
  tx: number;
  ty: number;
}
export const apply = (m: Similarity, x: number, y: number): Pt => [m.a * x - m.b * y + m.tx, m.b * x + m.a * y + m.ty];
export function applyAll(m: Similarity, pts: Float32Array): Float32Array {
  const k = Math.hypot(m.a, m.b);
  const out = new Float32Array(pts.length);
  for (let i = 0; i < pts.length; i += 3) {
    const [x, y] = apply(m, pts[i], pts[i + 1]);
    out[i] = x;
    out[i + 1] = y;
    out[i + 2] = pts[i + 2] * k;
  }
  return out;
}

/** Écart entre les yeux dans le cadrage normalisé : bornes humaines, garde-fou contre une tête très penchée. */
const IOD_MIN = 0.23;
const IOD_MAX = 0.36;
/** le menton ne doit pas sortir de l'image, même bouche grande ouverte */
export const CHIN_LIMIT = 0.985;

/**
 * Pixels de la photo → cadrage normalisé de FaceSet (yeux à 0,42 ; menton à 0,93 ; visage centré).
 * Avec iod (écart des yeux voulu), l'échelle vient des yeux et non du menton : une vraie grimace,
 * mâchoire décrochée, garde ainsi la même taille de visage que la photo neutre.
 */
export function alignTransform(pts: Float32Array, iod?: number): Similarity {
  const r = center(pts, EYE_R);
  const l = center(pts, EYE_L);
  const ang = -Math.atan2(l[1] - r[1], l[0] - r[0]);
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const rx = (p: Pt) => p[0] * c - p[1] * s;
  const ry = (p: Pt) => p[0] * s + p[1] * c;
  const eyes: Pt = [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2];
  const chin = ry(at(pts, P.chin)) - ry(eyes);
  const dist = Math.hypot(l[0] - r[0], l[1] - r[1]);
  let k = chin > 0 ? (CHIN_Y - EYE_Y) / chin : IOD_MIN / dist;
  if (iod !== undefined) k = Math.min(iod / dist, chin > 0 ? (CHIN_LIMIT - EYE_Y) / chin : Infinity);
  k = clamp(k, IOD_MIN / dist, IOD_MAX / dist);
  const xs = OVAL.map((i) => rx(at(pts, i)));
  const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  return { a: k * c, b: k * s, tx: CENTER_X - mid * k, ty: EYE_Y - ry(eyes) * k };
}
/** Écart des yeux après redressement. */
export function eyeDistance(pts: Float32Array): number {
  const r = center(pts, EYE_R);
  const l = center(pts, EYE_L);
  return Math.hypot(l[0] - r[0], l[1] - r[1]);
}

/** Demi-axes de l'ovale dessiné par-dessus la photo en mode manuel, dans le cadrage normalisé. */
export const MANUAL = { cy: 0.53, rx: 0.325, ry: 0.4 } as const;

/** Points du visage de référence posés dans l'ovale placé à la main, en pixels de la photo. */
export function manualLandmarks(m: ManualFace): Float32Array {
  const pts = canonicalLandmarks();
  const kx = m.rx / MANUAL.rx;
  const ky = m.ry / MANUAL.ry;
  const c = Math.cos(m.angle);
  const s = Math.sin(m.angle);
  for (let i = 0; i < LANDMARKS; i++) {
    const x = (pts[i * 3] - CENTER_X) * kx;
    const y = (pts[i * 3 + 1] - MANUAL.cy) * ky;
    pts[i * 3] = m.cx + x * c - y * s;
    pts[i * 3 + 1] = m.cy + x * s + y * c;
    pts[i * 3 + 2] *= kx;
  }
  return pts;
}

/** L'ovale manuel qui correspond à un visage déjà trouvé, pour le retoucher à la main. */
export function manualFrom(pts: Float32Array): ManualFace {
  const m = alignTransform(pts);
  const k = Math.hypot(m.a, m.b);
  const p = applyAll(m, pts);
  const xs = OVAL.map((i) => p[i * 3]);
  // centre de l'ovale : point (0,5 ; MANUAL.cy) du cadrage normalisé, ramené dans la photo
  const [x, y] = [CENTER_X - m.tx, MANUAL.cy - m.ty];
  return {
    cx: (m.a * x + m.b * y) / (k * k),
    cy: (-m.b * x + m.a * y) / (k * k),
    rx: (Math.max(...xs) - Math.min(...xs)) / 2 / k,
    ry: MANUAL.ry / k,
    angle: -Math.atan2(m.b, m.a),
  };
}

// ───────────────────────── Appréciation du cadrage en direct ─────────────────────────

export type Framing = 'none' | 'far' | 'near' | 'off' | 'tilted' | 'turned' | 'dark' | 'ok';
export interface Light {
  /** luminance 0..1 : hautes lumières de l'image entière et du visage */
  frame: number;
  face: number;
}
export interface HeadPose {
  roll: number;
  yaw: number;
  pitch: number;
}

/** Tangage du visage de référence : son front et son menton ne sont pas à la même profondeur. */
const PITCH_REST = (() => {
  const c = canonicalLandmarks();
  return Math.atan2(c[P.chin * 3 + 2] - c[P.forehead * 3 + 2], c[P.chin * 3 + 1] - c[P.forehead * 3 + 1]);
})();

export function headPose(pts: Float32Array): HeadPose {
  const r = center(pts, EYE_R);
  const l = center(pts, EYE_L);
  const d = (i: number, j: number) => [0, 1, 2].map((k) => pts[j * 3 + k] - pts[i * 3 + k]);
  const across = d(P.cheekR, P.cheekL);
  const down = d(P.forehead, P.chin);
  return {
    roll: Math.atan2(l[1] - r[1], l[0] - r[0]),
    yaw: Math.atan2(across[2], Math.hypot(across[0], across[1])),
    pitch: Math.atan2(down[2], Math.hypot(down[0], down[1])) - PITCH_REST,
  };
}

/** Le défaut de cadrage le plus gênant, ou « ok ». Points en pixels d'une image w × h (celle affichée). */
export function assessFraming(pts: Float32Array | null, w: number, h: number, light: Light | null): Framing {
  // on ne juge la lumière que si TOUTE l'image manque de hautes lumières : une peau foncée n'est pas une photo sombre
  const dark = light !== null && light.frame < 0.34 && light.face < 0.34;
  if (!pts) return dark ? 'dark' : 'none';
  const xs = OVAL.map((i) => pts[i * 3]);
  const ys = OVAL.map((i) => pts[i * 3 + 1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.hypot(...([0, 1].map((k) => pts[P.chin * 3 + k] - pts[P.forehead * 3 + k]) as Pt)) / h;
  if (size < 0.36) return 'far';
  if (size > 0.8) return 'near';
  if (Math.abs((x0 + x1) / 2 / w - 0.5) > 0.14 || Math.abs((y0 + y1) / 2 / h - 0.5) > 0.16 || x0 < 0 || x1 > w || y1 > h) return 'off';
  const pose = headPose(pts);
  if (Math.abs(pose.yaw) > 0.33 || Math.abs(pose.pitch) > 0.4) return 'turned';
  // l'inclinaison est corrigée ensuite : on ne prévient que si elle est vraiment forte
  if (Math.abs(pose.roll) > 0.35) return 'tilted';
  return dark ? 'dark' : 'ok';
}

/** Évite que la consigne clignote : un nouvel état doit tenir un moment avant de s'afficher. */
export class Steady<T> {
  private candidate: T;
  private since = 0;
  constructor(
    public value: T,
    private readonly holdMs: number,
  ) {
    this.candidate = value;
  }
  push(v: T, now: number): T {
    if (v !== this.candidate) {
      this.candidate = v;
      this.since = now;
    }
    if (this.candidate !== this.value && now - this.since >= this.holdMs) this.value = this.candidate;
    return this.value;
  }
}

// ───────────────────────── Courbes et polygones ─────────────────────────

/** Courbe de Catmull-Rom centripète simplifiée : passe par tous les points, n segments entre deux points. */
export function spline(p: readonly Pt[], n: number, closed = false): Pt[] {
  const out: Pt[] = [];
  const m = p.length;
  const get = (i: number): Pt => (closed ? p[((i % m) + m) % m] : p[clamp(i, 0, m - 1)]);
  const last = closed ? m : m - 1;
  for (let i = 0; i < last; i++) {
    const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const f = (j: 0 | 1) =>
        0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t);
      out.push([f(0), f(1)]);
    }
  }
  if (!closed) out.push([...p[m - 1]]);
  return out;
}

/** Distance signée à un polygone fermé : positive à l'intérieur. */
export function insideDistance(x: number, y: number, p: readonly Pt[]): number {
  let best = Infinity;
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [ax, ay] = p[j];
    const [bx, by] = p[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1));
    const ex = x - ax - dx * t;
    const ey = y - ay - dy * t;
    best = Math.min(best, ex * ex + ey * ey);
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) inside = !inside;
  }
  return inside ? Math.sqrt(best) : -Math.sqrt(best);
}

/** Distance du centre au bord d'un polygone étoilé, dans la direction (dx, dy) unitaire. */
export function rayHit(c: Pt, dx: number, dy: number, p: readonly Pt[]): number {
  let best = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const ex = p[i][0] - p[j][0];
    const ey = p[i][1] - p[j][1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const qx = p[j][0] - c[0];
    const qy = p[j][1] - c[1];
    const r = (qx * ey - qy * ex) / den;
    const u = (qx * dy - qy * dx) / den;
    if (u >= -1e-9 && u <= 1 + 1e-9 && r > best) best = r;
  }
  return best;
}

// ───────────────────────── Contour du visage ─────────────────────────

/** Valeur 0..1 d'un masque au point normalisé (x, y). */
export type MaskSampler = (x: number, y: number) => number;
export interface OutlineMasks {
  head: MaskSampler;
  /** peau du cou, à écarter (modèle précis seulement) */
  body?: MaskSampler;
}

export const OUTLINE_POINTS = 120;
/** une longue barbe est coupée ici : il faut la place de décrocher la mâchoire */
const BOTTOM = 0.965;

/**
 * Contour lissé du visage, dans le cadrage normalisé.
 * On part de l'ovale des points et on laisse le contour s'étendre tant que le masque dit « tête » :
 * barbe, oreilles proches et cheveux du front sont gardés, dans une limite qui dépend de la direction.
 * Sans masque, on garde l'ovale multiplié par plain.
 */
export function faceOutline(pts: Float32Array, masks: OutlineMasks | null, plain = 1.01): Pt[] {
  const oval = OVAL.map((i) => at(pts, i));
  const c: Pt = [mean(oval.map((p) => p[0])), mean(oval.map((p) => p[1]))];
  const precise = masks?.body !== undefined;
  const radii: number[] = [];
  for (let i = 0; i < OUTLINE_POINTS; i++) {
    const a = (i / OUTLINE_POINTS) * Math.PI * 2;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const base = rayHit(c, dx, dy, oval);
    if (!masks) {
      radii.push(base * plain);
      continue;
    }
    // vers le haut : un peu de cheveux ; sur les côtés : les oreilles ; vers le bas : la barbe, jamais le cou
    const up = smoothstep(0.15, 0.95, -dy);
    const down = smoothstep(0.25, 0.8, dy);
    const side = Math.max(0, 1 - up - down);
    const max = Math.min(base * (1 + 0.27 * up + 0.13 * side + (precise ? 0.1 : 0.015) * down), dy > 0 ? (BOTTOM - c[1]) / dy : Infinity);
    const min = base * 0.93;
    const isHead = (r: number) => {
      const x = c[0] + dx * r;
      const y = c[1] + dy * r;
      return masks.head(x, y) - (masks.body ? masks.body(x, y) : 0) > 0.42;
    };
    let r = base;
    const step = 0.004;
    if (isHead(base)) while (r + step <= max && isHead(r + step)) r += step;
    else while (r - step >= min && !isHead(r)) r -= step;
    radii.push(r);
  }
  return smoothClosed(radii, 2, 2.2).map((r, i) => {
    const a = (i / OUTLINE_POINTS) * Math.PI * 2;
    return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r];
  });
}

/** Médiane circulaire (retire les accrocs du masque) puis lissage gaussien circulaire. */
export function smoothClosed(v: readonly number[], median: number, sigma: number): number[] {
  const n = v.length;
  const med = v.map((_, i) => {
    const w: number[] = [];
    for (let k = -median; k <= median; k++) w.push(v[(i + k + n) % n]);
    return w.sort((a, b) => a - b)[median];
  });
  const rad = Math.ceil(sigma * 3);
  return med.map((_, i) => {
    let s = 0;
    let t = 0;
    for (let k = -rad; k <= rad; k++) {
      const g = Math.exp((-k * k) / (2 * sigma * sigma));
      s += med[(i + k + n) % n] * g;
      t += g;
    }
    return s / t;
  });
}
