/**
 * Fabrique une expression à partir du visage neutre : peau déformée, puis œil et bouche repeints.
 * Un œil écarquillé ou une bouche ouverte montrent ce que la photo ne contient pas : on le peint,
 * avec les couleurs mesurées sur la personne et la lumière de sa photo.
 */
import {
  EYE_L,
  EYE_R,
  IRIS_L,
  IRIS_R,
  LIPS_INNER_LOWER,
  LIPS_INNER_UPPER,
  P,
} from './topology';
import { at, clamp, insideDistance, lerp, smoothstep, spline, type Pt } from './geometry';
import { deform, frameOf, movedPoint, toFrame, warpMap, type Frame } from './deform';
import { irisRadius, type FaceColors } from './correct';
import { luma, noise, sample, type Picture } from './filters';
import type { ExpressionId } from './protocol';

/** Visage redressé, corrigé et détouré : la matière première des trois expressions. */
export interface Subject extends Picture {
  pts: Float32Array;
  colors: FaceColors;
}
export interface Composed extends Picture {
  /** ton imposé pour le pochoir : 1 = clair (dents, blanc de l'œil), 0 = noir (gorge, pupille), -1 = libre */
  tone: Float32Array;
  /** où sont passés les points du visage */
  points: (i: number) => Pt;
}

type Rgb = readonly [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): [number, number, number] => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Hauteur d'une courbe (paupière, lèvre) en fonction de la position le long du trait. */
function heightOf(f: Frame, curve: readonly Pt[]): (s: number) => number {
  const N = 96;
  const table = new Float32Array(N + 1);
  const p = curve.map((q) => toFrame(f, q)).sort((a, b) => a[0] - b[0]);
  for (let i = 0, k = 0; i <= N; i++) {
    const s = (i / N) * 2 - 1;
    while (k < p.length - 2 && p[k + 1][0] < s) k++;
    const [a, b] = [p[k], p[k + 1]];
    table[i] = lerp(a[1], b[1], clamp((s - a[0]) / (b[0] - a[0] || 1)));
  }
  return (s) => {
    const x = clamp((s + 1) / 2) * N;
    const i = Math.min(N - 1, Math.floor(x));
    return lerp(table[i], table[i + 1], x - i);
  };
}

/** Parcourt les pixels autour d'un polygone, avec leur distance signée au bord. */
function around(size: number, poly: readonly Pt[], margin: number, f: (i: number, x: number, y: number, d: number) => void): void {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor((Math.min(...xs) - margin) * size));
  const x1 = Math.min(size - 1, Math.ceil((Math.max(...xs) + margin) * size));
  const y0 = Math.max(0, Math.floor((Math.min(...ys) - margin) * size));
  const y1 = Math.min(size - 1, Math.ceil((Math.max(...ys) + margin) * size));
  for (let j = y0; j <= y1; j++)
    for (let i = x0; i <= x1; i++) {
      const x = (i + 0.5) / size;
      const y = (j + 0.5) / size;
      const d = insideDistance(x, y, poly);
      if (d > -margin) f(j * size + i, x, y, d);
    }
}

export function compose(s: Subject, kind: ExpressionId): Composed {
  const { size } = s;
  const { rest, moved } = deform(s.pts, kind);
  const points = (i: number) => movedPoint(moved, i);
  const out: Composed = { size, rgb: s.rgb.slice(), a: s.a.slice(), tone: new Float32Array(size * size).fill(-1), points };
  if (kind === 'neutral') {
    eyeTones(s, out, EYE_R, IRIS_R, 0);
    eyeTones(s, out, EYE_L, IRIS_L, 0);
    return out;
  }
  const map = warpMap(rest, moved, size);
  for (let i = 0; i < size * size; i++) {
    const x = map.x[i] * size - 0.5;
    const y = map.y[i] * size - 0.5;
    for (let c = 0; c < 3; c++) out.rgb[i * 3 + c] = sample(s.rgb, size, 3, c, x, y);
    out.a[i] = sample(s.a, size, 1, 0, x, y);
  }
  creases(s, out, kind);
  for (const [ring, iris] of [
    [EYE_R, IRIS_R],
    [EYE_L, IRIS_L],
  ] as const)
    kind === 'effort' ? squint(s, out, ring, iris) : bulge(s, out, ring, iris);
  mouth(s, out, kind);
  return out;
}

/** Lumière venue de la gauche ou de la droite, mesurée sur les joues. */
const sideLight = (s: Subject, x: number) => lerp(s.colors.side[0], s.colors.side[1], smoothstep(0.25, 0.75, x));

function put(o: Composed, i: number, c: Rgb, alpha: number, tone: number): void {
  for (let k = 0; k < 3; k++) o.rgb[i * 3 + k] = lerp(o.rgb[i * 3 + k], clamp(c[k]), alpha);
  if (alpha > 0.5) o.tone[i] = tone;
  o.a[i] = Math.max(o.a[i], alpha);
}

const lidContour = (o: Composed, ring: readonly number[]): { poly: Pt[]; upper: Pt[]; lower: Pt[] } => {
  const upper = spline(ring.slice(0, 9).map(o.points), 4);
  const lower = spline([ring[8], ...ring.slice(9), ring[0]].map(o.points), 4);
  return { poly: [...upper.slice(0, -1), ...lower.slice(0, -1)], upper, lower };
};

// ───────────────────────── Œil plissé ─────────────────────────

/** Pochoir : le regard doit rester lisible, donc blanc de l'œil en clair et iris en noir. */
function eyeTones(s: Subject, o: Composed, ring: readonly number[], iris: readonly number[], dy: number): void {
  const c = at(s.pts, iris[0]);
  const r = irisRadius(s.pts, iris);
  around(s.size, lidContour(o, ring).poly, 0, (i, x, y, d) => {
    if (d > 0.0025) o.tone[i] = Math.hypot(x - c[0], y - dy - c[1]) < r ? 0 : 1;
  });
}

/** L'œil ne s'écrase pas : il reste rond et les paupières le recouvrent. */
function squint(s: Subject, o: Composed, ring: readonly number[], iris: readonly number[]): void {
  const { size } = s;
  const px = 1 / size;
  const { poly, upper } = lidContour(o, ring);
  const f = frameOf(o.points(ring[0]), o.points(ring[8]));
  const top = heightOf(f, upper);
  const old = ring.map((i) => at(s.pts, i));
  const midY = (p: readonly Pt[]) => (Math.min(...p.map((q) => q[1])) + Math.max(...p.map((q) => q[1]))) / 2;
  // la fente se referme plus bas que le milieu : on y ramène l'iris
  const dy = (midY(poly) - midY(old)) * 0.8;
  const edge = [...old];
  around(size, poly, px * 2, (i, x, y, d) => {
    const m = smoothstep(-0.8 * px, 0.8 * px, d);
    if (m <= 0) return;
    // au ras des anciennes paupières la photo montre les cils : on lit un peu plus à l'intérieur de l'œil
    let sy = y - dy;
    const gap = insideDistance(x, sy, edge);
    if (gap < 0.006) sy += (midY(old) - sy) * clamp((0.006 - gap) / 0.012);
    const [q, h] = toFrame(f, [x, y]);
    const lid = lerp(0.66, 1.08, smoothstep(0, 0.012, h - top(q)));
    const c: Rgb = [0, 1, 2].map((k) => sample(s.rgb, size, 3, k, x * size - 0.5, sy * size - 0.5) * lid) as unknown as Rgb;
    put(o, i, c, m, -1);
  });
  eyeTones(s, o, ring, iris, dy);
}

// ───────────────────────── Œil écarquillé ─────────────────────────

function bulge(s: Subject, o: Composed, ring: readonly number[], iris: readonly number[]): void {
  const { size, colors } = s;
  const px = 1 / size;
  const { poly, upper, lower } = lidContour(o, ring);
  const f = frameOf(o.points(ring[0]), o.points(ring[8]));
  const [top, bottom] = [heightOf(f, upper), heightOf(f, lower)];
  const old = frameOf(at(s.pts, ring[0]), at(s.pts, ring[8]));
  // le regard est gardé mais recentré : un iris collé à la paupière ne se lit pas à 40 pixels
  const look = toFrame(old, at(s.pts, iris[0]));
  const cs = clamp(look[0], -0.5, 0.5) * 0.6;
  const cd = lerp(top(cs), bottom(cs), 0.47);
  const cx = f.c[0] + f.u[0] * cs * f.hw + f.v[0] * cd;
  const cy = f.c[1] + f.u[1] * cs * f.hw + f.v[1] * cd;
  const r = irisRadius(s.pts, iris) * 0.98;
  const inner = ring === EYE_R ? 1 : -1;
  const lx = colors.side[0] >= colors.side[1] ? -0.36 : 0.36;
  const hollow = f.c[1] + (top(0) + bottom(0)) / 2;
  around(size, poly, px * 2, (i, x, y, d) => {
    const m = smoothstep(-0.8 * px, 0.8 * px, d);
    if (m <= 0) return;
    const [q, h] = toFrame(f, [x, y]);
    // globe : plus sombre vers les bords, ombré par la paupière du haut
    const ball = 1 - 0.3 * clamp(q * q * 0.8 + ((y - hollow) / 0.06) ** 2 * 0.4);
    const lid = lerp(0.62, 1, smoothstep(0, 0.02, h - top(q))) * lerp(0.86, 1, smoothstep(0, 0.008, bottom(q) - h));
    let c: Rgb = mix(colors.sclera, [0.82, 0.52, 0.48], 0.5 * smoothstep(0.72, 1, q * inner) + 0.05);
    let tone = 1;
    const ir = Math.hypot(x - cx, y - cy) / r;
    const aa = (0.9 * px) / r;
    if (ir < 1 + aa) {
      const a = Math.atan2(y - cy, x - cx);
      const fibre = noise(a * 5 + 20, ir * 3, 3);
      // l'iris s'éclaire en bas (la lumière le traverse) et son bord est cerné
      const l = lerp(0.72, 1.28, smoothstep(-0.7, 0.9, (y - cy) / r)) * lerp(0.86, 1.14, fibre) * lerp(1, 0.42, smoothstep(0.76, 1, ir));
      let ci: Rgb = [colors.iris[0] * l, colors.iris[1] * l, colors.iris[2] * l];
      ci = mix(ci, [0.025, 0.02, 0.022], smoothstep(0.42 + aa, 0.42 - aa, ir));
      c = mix(c, ci, smoothstep(1 + aa, 1 - aa, ir));
      tone = 0;
    }
    c = mix([0, 0, 0], c, clamp(ball * lid * sideLight(s, x)));
    const glint = Math.hypot(x - cx - lx * r, y - cy + 0.4 * r) / r;
    const spark = smoothstep(0.27, 0.15, glint) + 0.35 * smoothstep(0.17, 0.08, Math.hypot(x - cx + lx * r * 0.9, y - cy - 0.42 * r) / r);
    if (spark > 0.5) tone = 1;
    put(o, i, mix(c, [1, 0.99, 0.97], clamp(spark) * 0.95), m, tone);
  });
}

// ───────────────────────── Bouche ─────────────────────────

const GUM: Rgb = [0.66, 0.31, 0.31];
/** Position dans la dent : 0 au bord, 1 au milieu. L'arcade est ronde, les dents rétrécissent vers les côtés. */
function tooth(s: number, perSide: number): { mid: number; turn: number } {
  const a = Math.asin(clamp(s * 0.97, -1, 1)) / (Math.PI / 2);
  // l'incisive centrale est la plus large
  const q = Math.pow(Math.abs(a), 1.08) * perSide;
  const fr = q - Math.floor(q);
  return { mid: 1 - Math.abs(fr * 2 - 1), turn: Math.abs(a) };
}

function mouth(s: Subject, o: Composed, kind: 'effort' | 'scream'): void {
  const { size, colors } = s;
  const px = 1 / size;
  const upper = spline(LIPS_INNER_UPPER.map(o.points), 5);
  const lower = spline(LIPS_INNER_LOWER.map(o.points), 5);
  const poly = [...upper.slice(0, -1), ...[...lower].reverse().slice(0, -1)];
  const f = frameOf(upper[0], upper[upper.length - 1]);
  const [U, L] = [heightOf(f, upper), heightOf(f, lower)];
  const full = L(0) - U(0);
  const enamel = mix([0.95, 0.915, 0.85], colors.sclera, 0.35);

  around(size, poly, 0.02, (i, x, y, d) => {
    if (d < -0.8 * px) {
      // les lèvres s'arrondissent vers l'intérieur : elles s'assombrissent au bord
      const k = lerp(0.68, 1, smoothstep(0, 0.018, -d));
      for (let c = 0; c < 3; c++) o.rgb[i * 3 + c] *= c === 0 ? lerp(k, 1, 0.25) : k;
      return;
    }
    const m = smoothstep(-0.8 * px, 0.8 * px, d);
    const [q, h] = toFrame(f, [x, y]);
    const [u, l] = [U(q), L(q)];
    const depth = smoothstep(0, 0.05, d);
    let c: Rgb = mix([0.3, 0.075, 0.08], [0.075, 0.018, 0.024], depth);
    let tone = 0;
    const light = sideLight(s, x);
    if (kind === 'effort') {
      // dents serrées, visibles de gencive à gencive
      const bite = lerp(u, l, 0.54) + 0.004 * q * q;
      const up = h < bite;
      const t = tooth(q, up ? 4.4 : 5.4);
      const gumLine = (up ? 0.0075 : 0.006) + 0.007 * (1 - t.mid) ** 3;
      const root = up ? h - u : l - h;
      const gap = smoothstep(0, up ? 0.2 : 0.26, t.mid);
      const joint = smoothstep(0.0004, 0.0042, Math.abs(h - bite) - 0.0022 * (1 - t.mid) ** 2);
      const round = lerp(0.5, 1, Math.sqrt(1 - t.turn * t.turn * 0.96));
      const v = round * lerp(0.66, 1, gap) * lerp(0.34, 1, joint) * (up ? 1 : 0.93) * light;
      c = mix(c, [enamel[0] * v, enamel[1] * v, enamel[2] * v], 1 - smoothstep(0.9, 1, Math.abs(q)));
      const g = smoothstep(gumLine + 0.0018, gumLine - 0.0018, root);
      c = mix(c, [GUM[0] * round * light, GUM[1] * round * light, GUM[2] * round * light], g * (1 - smoothstep(0.85, 0.95, Math.abs(q))));
      const shade = lerp(0.55, 1, smoothstep(0, 0.014, d));
      c = [c[0] * shade, c[1] * shade, c[2] * shade];
      tone = g > 0.5 ? 0.5 : v > 0.4 ? 1 : 0;
    } else {
      // luette au fond, puis langue, puis dents
      const uy = h - (U(0) + full * 0.33);
      const uvula = smoothstep(1.15, 0.8, Math.hypot(((q * f.hw) / 0.0115) * (1 + 14 * Math.max(0, -uy)), uy / 0.02));
      c = mix(c, mix([0.27, 0.07, 0.075], [0.6, 0.23, 0.22], smoothstep(-0.02, 0.012, uy)), uvula * 0.8);
      const ty = h - (L(0) - full * 0.13);
      const tr = Math.hypot(q / 0.7, ty / (full * 0.3));
      const tongue = smoothstep(1.03, 0.95, tr);
      if (tongue > 0) {
        const ridge = Math.exp(-((q / 0.07) ** 2)) * smoothstep(0.2, 0.9, tr);
        const lit = lerp(0.62, 1.08, smoothstep(0.95, 0.35, tr)) * (1 - 0.3 * ridge) * light;
        const wet = Math.exp(-(((Math.abs(q) - 0.26) / 0.11) ** 2) - ((ty + full * 0.12) / (full * 0.07)) ** 2) * 0.28;
        c = mix(c, [0.74 * lit + wet, 0.33 * lit + wet, 0.33 * lit + wet], tongue);
        if (tongue > 0.5) tone = 0.5;
      }
      const low = tooth(q, 5);
      const lowTop = l - 0.021 * (1 - 0.55 * q * q) * (0.86 + 0.14 * Math.sqrt(low.mid));
      const lowK = smoothstep(-0.001, 0.0022, h - lowTop) * (1 - smoothstep(0.72, 0.86, Math.abs(q)));
      const lv = lerp(0.45, 0.9, Math.sqrt(1 - low.turn ** 2 * 0.96)) * lerp(0.6, 1, smoothstep(0, 0.28, low.mid)) * light;
      c = mix(c, [enamel[0] * lv, enamel[1] * lv, enamel[2] * lv], lowK);
      const hi = tooth(q, 4.3);
      const hiEnd = u + 0.036 * (1 - 0.5 * q * q) * (0.8 + 0.2 * Math.sqrt(hi.mid));
      const hiK = smoothstep(0.0022, -0.001, h - hiEnd) * (1 - smoothstep(0.82, 0.93, Math.abs(q)));
      const hv = lerp(0.5, 1.02, Math.sqrt(1 - hi.turn ** 2 * 0.96)) * lerp(0.6, 1, smoothstep(0, 0.2, hi.mid)) * light;
      c = mix(c, [enamel[0] * hv, enamel[1] * hv, enamel[2] * hv], hiK);
      if (hiK > 0.5 || lowK > 0.5) tone = 1;
      const shade = lerp(0.6, 1, smoothstep(0, 0.012, h - u));
      c = [c[0] * shade, c[1] * shade, c[2] * shade];
    }
    put(o, i, c, m, tone);
  });
}

// ───────────────────────── Plis de la peau ─────────────────────────

/**
 * Un pli : un creux sombre longé d'un bourrelet clair. Il multiplie la couleur en place, donc il
 * fonctionne sur toutes les carnations, et s'efface sur les cheveux et la barbe.
 */
interface Crease {
  line: Pt[];
  width: number;
  force: number;
  /** décalage du bourrelet éclairé */
  lift: Pt;
}

function crease(s: Subject, o: Composed, c: Crease): void {
  const { size } = s;
  const { line, width: w } = c;
  const skin = luma(s.colors.skin, 0);
  const reach = w * 4;
  const xs = line.map((p) => p[0]);
  const ys = line.map((p) => p[1]);
  for (let j = Math.max(0, Math.floor((Math.min(...ys) - reach) * size)); j <= Math.min(size - 1, (Math.max(...ys) + reach) * size); j++)
    for (let i = Math.max(0, Math.floor((Math.min(...xs) - reach) * size)); i <= Math.min(size - 1, (Math.max(...xs) + reach) * size); i++) {
      const x = (i + 0.5) / size;
      const y = (j + 0.5) / size;
      const dark = polyline(x, y, line);
      const pale = polyline(x - c.lift[0], y - c.lift[1], line);
      const g = (d: { d: number; t: number }) => Math.exp(-((d.d / w) ** 2)) * Math.sin(Math.PI * clamp(d.t, 0.02, 0.98)) ** 0.7;
      const k = j * size + i;
      const here = luma(o.rgb, k * 3);
      const isSkin = smoothstep(0.42, 0.68, here / Math.max(0.03, skin));
      const f = 1 - c.force * isSkin * g(dark);
      const b = c.force * 0.42 * isSkin * g(pale);
      o.rgb[k * 3] = clamp(o.rgb[k * 3] * lerp(f, 1, 0.22) * (1 + b * 0.8));
      o.rgb[k * 3 + 1] = clamp(o.rgb[k * 3 + 1] * f * (1 + b * 0.8));
      o.rgb[k * 3 + 2] = clamp(o.rgb[k * 3 + 2] * f * (1 + b * 0.75));
    }
}

/** Distance à une ligne brisée et position 0..1 le long. */
export function polyline(x: number, y: number, p: readonly Pt[]): { d: number; t: number } {
  let best = Infinity;
  let t = 0;
  for (let i = 0; i + 1 < p.length; i++) {
    const [ax, ay] = p[i];
    const ex = p[i + 1][0] - ax;
    const ey = p[i + 1][1] - ay;
    const u = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1));
    const d = (x - ax - ex * u) ** 2 + (y - ay - ey * u) ** 2;
    if (d < best) {
      best = d;
      t = (i + u) / (p.length - 1);
    }
  }
  return { d: Math.sqrt(best), t };
}

function creases(s: Subject, o: Composed, kind: 'effort' | 'scream'): void {
  const p = o.points;
  const add = (line: Pt[], width: number, force: number, lift: Pt = [0, width * 1.5]) => crease(s, o, { line: spline(line, 6), width, force, lift });
  const mid = p(P.noseBridge)[0];
  for (const [wing, corner, eyeOut, ring, brow, browTop, cheek] of [
    [P.wingR, P.mouthR, 33, EYE_R, 55, 107, 205],
    [P.wingL, P.mouthL, 263, EYE_L, 285, 336, 425],
  ] as const) {
    const side = Math.sign(p(corner)[0] - mid) || 1;
    const w = p(wing);
    const c = p(corner);
    if (kind === 'effort') {
      // le rictus creuse un pli de l'aile du nez jusque sous la commissure
      add([[w[0] + side * 0.006, w[1] - 0.012], [lerp(w[0], c[0], 0.55) + side * 0.03, lerp(w[1], c[1], 0.35)], [c[0] + side * 0.034, c[1] - 0.022], [c[0] + side * 0.036, c[1] + 0.024]], 0.0095, 0.42, [side * 0.013, 0.004]);
      // lignes du lion entre les sourcils
      const b = p(brow);
      add([[lerp(b[0], mid, 0.42), p(browTop)[1] - 0.022], [lerp(b[0], mid, 0.36), b[1] - 0.004], [lerp(b[0], mid, 0.5), b[1] + 0.026]], 0.0068, 0.46, [side * 0.0095, 0]);
      add([[mid + side * 0.024, p(P.noseBridge)[1] + 0.022], [mid + side * 0.012, p(P.noseBridge)[1] + 0.016], [mid, p(P.noseBridge)[1] + 0.02]], 0.0048, 0.3);
      // pattes d'oie
      const e = p(eyeOut);
      for (const a of [-0.55, -0.05, 0.42])
        add([[e[0] + side * 0.014 * Math.cos(a), e[1] + 0.012 * a], [e[0] + side * 0.032, e[1] + 0.034 * a], [e[0] + side * 0.052 * Math.cos(a), e[1] + 0.066 * a]], 0.0036, 0.3, [0, 0.0055]);
      add([...ring.slice(9)].map((i) => [p(i)[0], p(i)[1] + 0.021] as Pt), 0.0062, 0.3);
    } else {
      // la mâchoire tombe : pli allongé et joue creusée
      add([[w[0] + side * 0.008, w[1] - 0.004], [w[0] + side * 0.052, lerp(w[1], c[1], 0.42)], [c[0] + side * 0.044, c[1] + 0.008], [c[0] + side * 0.03, c[1] + 0.085]], 0.0095, 0.34, [side * 0.014, 0.002]);
      add([[p(cheek)[0] + side * 0.035, p(cheek)[1] - 0.01], [p(cheek)[0] + side * 0.03, p(cheek)[1] + 0.06], [p(cheek)[0] + side * 0.012, p(cheek)[1] + 0.13]], 0.03, 0.17, [side * 0.04, -0.01]);
      add([...ring.slice(9)].map((i) => [p(i)[0], p(i)[1] + 0.024] as Pt), 0.0062, 0.26);
    }
  }
  if (kind === 'effort') {
    const c = p(17);
    add([[c[0] - 0.055, c[1] + 0.03], [c[0], c[1] + 0.02], [c[0] + 0.055, c[1] + 0.03]], 0.008, 0.3);
  } else {
    // sourcils au plafond : le front se plisse en travers
    const top = p(P.forehead)[1];
    const [bl, br] = [p(63), p(293)];
    for (const [k, force] of [
      [0.3, 0.34],
      [0.55, 0.3],
      [0.78, 0.2],
    ] as const) {
      const y = lerp(Math.min(p(105)[1], p(334)[1]), top, k);
      add([[lerp(bl[0], mid, k * 0.25), y + 0.012], [lerp(bl[0], mid, 0.55), y - 0.002], [mid, y + 0.006], [lerp(br[0], mid, 0.55), y - 0.002], [lerp(br[0], mid, k * 0.25), y + 0.012]], 0.0062, force);
    }
  }
}
