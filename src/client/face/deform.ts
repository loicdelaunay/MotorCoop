/**
 * Les grimaces : on impose un déplacement aux points qui jouent (lèvres, paupières, sourcils, mâchoire)
 * et tout le reste de la peau suit par interpolation harmonique sur le maillage. Les deux lèvres ne se
 * touchent que par les commissures dans le graphe : la bouche s'ouvre donc sans déchirure ni couture.
 * Coordonnées : cadrage normalisé de FaceSet, y vers le bas.
 */
import {
  BROW_L_LOW,
  BROW_L_TOP,
  BROW_R_LOW,
  BROW_R_TOP,
  EYE_L,
  EYE_R,
  LIPS_INNER_LOWER,
  LIPS_INNER_UPPER,
  LIPS_MID_LOWER,
  LIPS_MID_UPPER,
  LIPS_OUTER_LOWER,
  LIPS_OUTER_UPPER,
  MESH_POINTS,
  OPENING_TRIS,
  OVAL,
  P,
  SKIN_TRIS,
  mean,
} from './topology';
import { CHIN_LIMIT, at, clamp, lerp, smoothstep, type Pt } from './geometry';
import type { ExpressionId } from './protocol';

/** Couronnes autour du visage : la déformation s'y éteint avant le bord de l'image. */
const RINGS = [0.06, 0.16, 0.34, 1];
/** rayon du cercle extérieur : couvre l'image entière, coins compris */
const OUTER = 0.95;
export const VERTS = MESH_POINTS + RINGS.length * OVAL.length;

const RING_TRIS = (() => {
  const n = OVAL.length;
  const id = (ring: number, i: number) => (ring < 0 ? OVAL[i % n] : MESH_POINTS + ring * n + (i % n));
  const out: number[] = [];
  for (let r = -1; r < RINGS.length - 1; r++)
    for (let i = 0; i < n; i++) out.push(id(r, i), id(r + 1, i), id(r, i + 1), id(r, i + 1), id(r + 1, i), id(r + 1, i + 1));
  return out;
})();
/** triangles à dessiner, du fond vers le premier plan : alentours, peau, puis fond des yeux et de la bouche */
export const ALL_TRIS: readonly number[] = [...RING_TRIS, ...SKIN_TRIS, ...OPENING_TRIS];
const OUTSIDE_TRIS = RING_TRIS.length;
const SOLID_TRIS = RING_TRIS.length + SKIN_TRIS.length;

const NEIGHBOURS: number[][] = (() => {
  const sets = Array.from({ length: VERTS }, () => new Set<number>());
  // les triangles d'ouverture sont exclus : une lèvre ne tire pas sur l'autre
  for (let t = 0; t < SOLID_TRIS; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = ALL_TRIS[t + k];
      const b = ALL_TRIS[t + ((k + 1) % 3)];
      sets[a].add(b);
      sets[b].add(a);
    }
  return sets.map((s) => [...s]);
})();

/** 468 points du visage + couronnes, en x, y alternés. */
export function buildVertices(pts: Float32Array): Float32Array {
  const v = new Float32Array(VERTS * 2);
  for (let i = 0; i < MESH_POINTS; i++) {
    v[i * 2] = pts[i * 3];
    v[i * 2 + 1] = pts[i * 3 + 1];
  }
  const cx = 0.5;
  const cy = 0.5;
  OVAL.forEach((o, i) => {
    const x = v[o * 2] - cx;
    const y = v[o * 2 + 1] - cy;
    const l = Math.hypot(x, y) || 1;
    RINGS.forEach((t, r) => {
      const k = lerp(1, OUTER / l, t);
      const j = MESH_POINTS + r * OVAL.length + i;
      v[j * 2] = cx + x * k;
      v[j * 2 + 1] = cy + y * k;
    });
  });
  return v;
}

// ───────────────────────── Repère local d'un trait (bouche, œil) ─────────────────────────

/** Repère porté par une ligne de coin à coin : s = -1..1 le long, d = distance dessous. */
export interface Frame {
  c: Pt;
  u: Pt;
  v: Pt;
  /** demi-largeur */
  hw: number;
}
export function frameOf(a: Pt, b: Pt): Frame {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1e-6;
  const u: Pt = [dx / l, dy / l];
  return { c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], u, v: [-u[1], u[0]], hw: l / 2 };
}
export const toFrame = (f: Frame, p: Pt): Pt => {
  const x = p[0] - f.c[0];
  const y = p[1] - f.c[1];
  return [(x * f.u[0] + y * f.u[1]) / f.hw, x * f.v[0] + y * f.v[1]];
};
export const fromFrame = (f: Frame, s: number, d: number): Pt => [
  f.c[0] + f.u[0] * s * f.hw + f.v[0] * d,
  f.c[1] + f.u[1] * s * f.hw + f.v[1] * d,
];

const superellipse = (s: number, n: number, m: number) => Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(s)), n)), m);

// ───────────────────────── Cibles des expressions ─────────────────────────

type Targets = Map<number, Pt>;

function eyelids(pts: Float32Array, ring: readonly number[], kind: 'effort' | 'scream', out: Targets): void {
  const f = frameOf(at(pts, ring[0]), at(pts, ring[8]));
  const upper = ring.slice(0, 9);
  const lower = [ring[8], ...ring.slice(9), ring[0]];
  const curve = (ids: readonly number[]) => ids.map((i) => toFrame(f, at(pts, i)));
  const [cu, cl] = [curve(upper), curve(lower)];
  const height = (c: Pt[], s: number) => {
    const sorted = [...c].sort((a, b) => a[0] - b[0]);
    for (let i = 0; i + 1 < sorted.length; i++)
      if (s <= sorted[i + 1][0]) return lerp(sorted[i][1], sorted[i + 1][1], clamp((s - sorted[i][0]) / (sorted[i + 1][0] - sorted[i][0] || 1)));
    return sorted[sorted.length - 1][1];
  };
  ring.forEach((id, i) => {
    const [s, d] = toFrame(f, at(pts, id));
    const [hu, hl] = [height(cu, s), height(cl, s)];
    if (kind === 'effort') {
      // plissé : la paupière du bas remonte presque autant que celle du haut ne descend
      const mid = hu * 0.42 + hl * 0.58;
      out.set(id, fromFrame(f, s, lerp(d, mid, 0.66)));
    } else {
      const open = superellipse(s, 2.3, 0.62);
      const wide = i < 9 ? Math.min(hu, -0.053 * open) : Math.max(hl, 0.034 * open);
      out.set(id, fromFrame(f, s, wide));
    }
  });
}

function mouth(pts: Float32Array, kind: 'effort' | 'scream', chinDrop: number, out: Targets): void {
  const base = frameOf(at(pts, LIPS_INNER_UPPER[0]), at(pts, LIPS_INNER_UPPER[10]));
  // un sourire élargit la bouche : on borne la largeur de départ pour que la grimace reste la même
  const hw = clamp(base.hw, 0.075, 0.125);
  const chin = at(pts, P.chin);
  const lipLow = toFrame(base, at(pts, 17))[1] - toFrame(base, at(pts, 14))[1];
  const f: Frame = { ...base, hw: kind === 'effort' ? hw * 1.3 : hw * 1.08 };
  let up: (s: number) => number;
  let low: (s: number) => number;
  if (kind === 'effort') {
    // rictus presque rectangulaire ; la lèvre remonte sur les canines
    up = (s) => -0.036 * superellipse(s, 3.4, 0.6) * (1 + 0.16 * Math.exp(-(((Math.abs(s) - 0.52) / 0.2) ** 2))) + 0.006 * Math.abs(s) ** 3;
    low = (s) => 0.04 * superellipse(s, 3.6, 0.6) + 0.006 * Math.abs(s) ** 3;
  } else {
    // il faut garder du menton sous la lèvre, sinon la peau s'écrase et se plie
    const room = chin[1] + chinDrop - f.c[1] - Math.max(0.02, lipLow * 0.8) - 0.085;
    const depth = clamp(room, 0.085, 0.15);
    up = (s) => lerp(-0.046, 0.03, Math.abs(s) ** 2.6) * superellipse(s, 5, 0.4) + 0.03 * Math.abs(s) ** 5;
    low = (s) => depth * superellipse(s, 2.5, 0.5) + 0.03 * Math.abs(s) ** 5;
  }
  const put = (ids: readonly number[], h: (s: number) => number) =>
    ids.map((id) => {
      const s = clamp(toFrame(base, at(pts, id))[0], -1, 1);
      const p = fromFrame(f, s, h(s));
      out.set(id, p);
      return p;
    });
  put(LIPS_INNER_UPPER, up);
  put(LIPS_INNER_LOWER, low);
  // le bord extérieur suit le bord intérieur en gardant l'épaisseur de lèvre, un peu amincie par l'étirement
  const thin = kind === 'effort' ? [0.78, 0.82] : [0.8, 0.86];
  const outer = (ids: readonly number[], inner: readonly number[], k: number) =>
    ids.forEach((id, i) => {
      const o = at(pts, id);
      const n = at(pts, inner[i]);
      const t = out.get(inner[i])!;
      out.set(id, [t[0] + (o[0] - n[0]) * k, t[1] + (o[1] - n[1]) * k]);
    });
  outer(LIPS_OUTER_UPPER, LIPS_INNER_UPPER, thin[0]);
  outer(LIPS_OUTER_LOWER, LIPS_INNER_LOWER, thin[1]);
  // dans l'épaisseur de la lèvre, chaque point garde sa place entre les deux bords
  const between = (rings: readonly (readonly number[])[], inner: readonly number[], outerIds: readonly number[]) => {
    for (const ring of rings)
      ring.forEach((id, i) => {
        const [n, o, q] = [at(pts, inner[i]), at(pts, outerIds[i]), at(pts, id)];
        const [ex, ey] = [o[0] - n[0], o[1] - n[1]];
        const k = clamp(((q[0] - n[0]) * ex + (q[1] - n[1]) * ey) / (ex * ex + ey * ey || 1), 0.1, 0.9);
        const [tn, to] = [out.get(inner[i])!, out.get(outerIds[i])!];
        out.set(id, [lerp(tn[0], to[0], k), lerp(tn[1], to[1], k)]);
      });
  };
  between(LIPS_MID_UPPER, LIPS_INNER_UPPER, LIPS_OUTER_UPPER);
  between(LIPS_MID_LOWER, LIPS_INNER_LOWER, LIPS_OUTER_LOWER);
}

function brows(pts: Float32Array, kind: 'effort' | 'scream', out: Targets): void {
  const mid = pts[P.noseBridge * 3];
  // de l'extérieur vers le nez
  const dy = kind === 'effort' ? [-0.006, 0.006, 0.02, 0.034, 0.042] : [-0.03, -0.048, -0.062, -0.07, -0.072];
  const dx = kind === 'effort' ? [0.002, 0.004, 0.01, 0.016, 0.02] : [0, 0, 0, -0.002, -0.004];
  for (const [ids, k] of [
    [BROW_R_LOW, 1],
    [BROW_R_TOP, 0.92],
    [BROW_L_LOW, 1],
    [BROW_L_TOP, 0.92],
  ] as const)
    ids.forEach((id, i) => {
      const [x, y] = at(pts, id);
      const inward = Math.sign(mid - x) || 1;
      // ne jamais croiser le nez : le rapprochement s'amortit près du milieu
      const move = Math.min(dx[i], Math.abs(mid - x) * 0.32);
      out.set(id, [x + inward * move, y + dy[i] * k]);
    });
}

function shiftAll(pts: Float32Array, ids: readonly number[], f: (x: number, y: number, side: number) => Pt, out: Targets): void {
  const mid = pts[P.noseBridge * 3];
  for (const id of ids) {
    const [x, y] = at(pts, id);
    const [dx, dy] = f(x, y, Math.sign(x - mid));
    out.set(id, [x + dx, y + dy]);
  }
}

export function expressionTargets(pts: Float32Array, kind: 'effort' | 'scream'): Targets {
  const out: Targets = new Map();
  const chin = pts[P.chin * 3 + 1];
  const eye = (pts[EYE_R[0] * 3 + 1] + pts[EYE_L[8] * 3 + 1]) / 2;
  if (kind === 'effort') {
    // mâchoire serrée : les masséters gonflent, le menton remonte un peu
    shiftAll(pts, OVAL, (_x, y, side) => [side * 0.013 * smoothstep(eye, eye + 0.22, y) * smoothstep(chin + 0.01, chin - 0.1, y), -0.004 * smoothstep(chin - 0.15, chin, y)], out);
    shiftAll(pts, [P.wingR, P.wingL, P.nostrilR, P.nostrilL], (_x, _y, side) => [side * 0.009, -0.013], out);
    shiftAll(pts, [50, 280], (_x, _y, side) => [side * 0.01, -0.018], out);
    mouth(pts, kind, 0, out);
  } else {
    const drop = clamp(CHIN_LIMIT - 0.012 - chin, 0.01, 0.052);
    shiftAll(
      pts,
      OVAL,
      (x, y) => {
        const w = smoothstep(eye + 0.08, chin, y);
        return [(0.5 - x) * 0.05 * smoothstep(eye, eye + 0.3, y), drop * w - 0.012 * smoothstep(eye - 0.12, eye - 0.26, y)];
      },
      out,
    );
    shiftAll(pts, [P.wingR, P.wingL, P.nostrilR, P.nostrilL], (_x, _y, side) => [side * 0.007, -0.008], out);
    shiftAll(pts, [205, 425], (_x, _y, side) => [side * -0.004, 0.022], out);
    mouth(pts, kind, drop, out);
  }
  eyelids(pts, EYE_R, kind, out);
  eyelids(pts, EYE_L, kind, out);
  brows(pts, kind, out);
  return out;
}

// ───────────────────────── Propagation à toute la peau ─────────────────────────

const triArea = (v: ArrayLike<number>, a: number, b: number, c: number) =>
  (v[b * 2] - v[a * 2]) * (v[c * 2 + 1] - v[a * 2 + 1]) - (v[c * 2] - v[a * 2]) * (v[b * 2 + 1] - v[a * 2 + 1]);

/** Aire (doublée) sous laquelle un triangle couvre moins d'un pixel de l'image finale : invisible. */
const TINY = 5.4e-5;
/** Triangles de peau retournés par la déformation. */
export function foldedTriangles(rest: Float32Array, moved: Float32Array): number[] {
  const out: number[] = [];
  for (let t = 0; t < SOLID_TRIS; t += 3) {
    const [a, b, c] = [ALL_TRIS[t], ALL_TRIS[t + 1], ALL_TRIS[t + 2]];
    const r = triArea(rest, a, b, c);
    // les couronnes sont construites dans l'autre sens de rotation : on compare chaque triangle à lui-même
    const m = triArea(moved, a, b, c);
    if (Math.abs(r) > TINY && Math.abs(m) > TINY && r * m < 0) out.push(t);
  }
  return out;
}

/** Sommets déplacés pour une expression. « neutral » rend le maillage tel quel. */
export function deform(pts: Float32Array, kind: ExpressionId): { rest: Float32Array; moved: Float32Array } {
  const rest = buildVertices(pts);
  if (kind === 'neutral') return { rest, moved: rest.slice() };
  const targets = expressionTargets(pts, kind);
  const fixed = new Uint8Array(VERTS);
  const d = new Float32Array(VERTS * 2);
  for (const [i, p] of targets) {
    fixed[i] = 1;
    d[i * 2] = p[0] - rest[i * 2];
    d[i * 2 + 1] = p[1] - rest[i * 2 + 1];
  }
  for (let i = VERTS - OVAL.length; i < VERTS; i++) fixed[i] = 1;
  // sous le menton qui descend, la première couronne (la barbe) se tasse au lieu de sortir de l'image
  OVAL.forEach((o, n) => {
    const i = MESH_POINTS + n;
    const y = rest[o * 2 + 1] + d[o * 2 + 1];
    const gap = rest[i * 2 + 1] - rest[o * 2 + 1];
    if (gap <= 0 || d[o * 2 + 1] <= 0.004) return;
    fixed[i] = 1;
    d[i * 2] = d[o * 2];
    d[i * 2 + 1] = y + gap * clamp((CHIN_LIMIT - y) / gap, 0.25, 1) - rest[i * 2 + 1];
  });

  // poids inverses des longueurs : un voisin proche compte plus, la transition suit la peau et non la densité du maillage
  const weights = NEIGHBOURS.map((nb, i) => {
    const w = nb.map((j) => 1 / Math.max(0.004, Math.hypot(rest[i * 2] - rest[j * 2], rest[i * 2 + 1] - rest[j * 2 + 1])));
    const s = w.reduce((a, b) => a + b, 0);
    return w.map((x) => x / s);
  });
  const relax = (rounds: number, omega: number) => {
    for (let n = 0; n < rounds; n++)
      for (let i = 0; i < VERTS; i++) {
        if (fixed[i]) continue;
        const nb = NEIGHBOURS[i];
        const w = weights[i];
        let x = 0;
        let y = 0;
        for (let k = 0; k < nb.length; k++) {
          x += d[nb[k] * 2] * w[k];
          y += d[nb[k] * 2 + 1] * w[k];
        }
        d[i * 2] += (x - d[i * 2]) * omega;
        d[i * 2 + 1] += (y - d[i * 2 + 1]) * omega;
      }
  };
  relax(220, 1.6);
  relax(30, 1);

  const moved = new Float32Array(VERTS * 2);
  const place = () => {
    for (let i = 0; i < moved.length; i++) moved[i] = rest[i] + d[i];
  };
  place();
  // Un pli reste possible sur un visage très de travers. D'abord on libère les sommets imposés du pli
  // et on relisse ; puis on replace les sommets libres au milieu de leurs voisins ; en dernier recours
  // seulement, on atténue toute la grimace.
  for (let n = 0; n < 24; n++) {
    const bad = foldedTriangles(rest, moved);
    if (bad.length === 0) break;
    const loose = new Set<number>();
    for (const t of bad) for (let k = 0; k < 3; k++) if (ALL_TRIS[t + k] < MESH_POINTS && !LIP_OR_LID.has(ALL_TRIS[t + k])) loose.add(ALL_TRIS[t + k]);
    if (n < 3) {
      for (const i of loose) fixed[i] = 0;
      relax(40, 1);
    } else if (n < 6) {
      for (let round = 0; round < 12; round++)
        for (const i of loose) {
          const nb = NEIGHBOURS[i];
          d[i * 2] = mean(nb.map((j) => rest[j * 2] + d[j * 2])) - rest[i * 2];
          d[i * 2 + 1] = mean(nb.map((j) => rest[j * 2 + 1] + d[j * 2 + 1])) - rest[i * 2 + 1];
        }
    } else for (let i = 0; i < d.length; i++) d[i] *= 0.92;
    place();
  }
  return { rest, moved };
}
/** ces points dessinent le trait lui-même : on ne les relâche jamais isolément */
const LIP_OR_LID = new Set<number>([
  ...LIPS_INNER_UPPER,
  ...LIPS_INNER_LOWER,
  ...LIPS_OUTER_UPPER,
  ...LIPS_OUTER_LOWER,
  ...LIPS_MID_UPPER.flat(),
  ...LIPS_MID_LOWER.flat(),
  ...EYE_R,
  ...EYE_L,
]);

// ───────────────────────── Carte de déformation ─────────────────────────

/**
 * Pour chaque pixel de l'image d'arrivée (size × size), l'endroit de la photo à y copier.
 * Rendu par triangles avec coordonnées barycentriques : continu d'un triangle à l'autre.
 */
export function warpMap(rest: Float32Array, moved: Float32Array, size: number): { x: Float32Array; y: Float32Array } {
  const mx = new Float32Array(size * size);
  const my = new Float32Array(size * size);
  for (let y = 0, i = 0; y < size; y++)
    for (let x = 0; x < size; x++, i++) {
      mx[i] = (x + 0.5) / size;
      my[i] = (y + 0.5) / size;
    }
  const tri = (t: number) => {
    const [a, b, c] = [ALL_TRIS[t], ALL_TRIS[t + 1], ALL_TRIS[t + 2]];
    const ax = moved[a * 2] * size - 0.5;
    const ay = moved[a * 2 + 1] * size - 0.5;
    const bx = moved[b * 2] * size - 0.5;
    const by = moved[b * 2 + 1] * size - 0.5;
    const cx = moved[c * 2] * size - 0.5;
    const cy = moved[c * 2 + 1] * size - 0.5;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-7) return;
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.01));
    const x1 = Math.min(size - 1, Math.floor(Math.max(ax, bx, cx) + 0.01));
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.01));
    const y1 = Math.min(size - 1, Math.floor(Math.max(ay, by, cy) + 0.01));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const w0 = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area;
        const w1 = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-3 || w1 < -1e-3 || w2 < -1e-3) continue;
        const i = y * size + x;
        mx[i] = rest[a * 2] * w0 + rest[b * 2] * w1 + rest[c * 2] * w2;
        my[i] = rest[a * 2 + 1] * w0 + rest[b * 2 + 1] * w1 + rest[c * 2 + 1] * w2;
      }
  };
  // ordre : alentours, puis ouvertures (cachées ensuite par l'œil et la bouche), puis peau par-dessus
  for (let t = 0; t < OUTSIDE_TRIS; t += 3) tri(t);
  for (let t = SOLID_TRIS; t < ALL_TRIS.length; t += 3) tri(t);
  for (let t = OUTSIDE_TRIS; t < SOLID_TRIS; t += 3) tri(t);
  return { x: mx, y: my };
}

/** Position d'un point quelconque de la photo après déformation (interpolée depuis les sommets du visage). */
export const movedPoint = (moved: Float32Array, i: number): Pt => [moved[i * 2], moved[i * 2 + 1]];
