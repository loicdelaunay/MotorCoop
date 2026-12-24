/**
 * Visage synthétique rendu en 3D par logiciel, pour tester la cabine photo SANS photo de vraie personne.
 * Le relief vient du maillage canonique (subdivisé), la peau, les yeux, les cheveux et la lumière
 * sont calculés pixel par pixel. Le résultat est assez réaliste pour que FaceLandmarker le détecte.
 */
import { CANON_TRIS, CANON_XYZ } from '../face/mesh-data';
import { EYE_L, EYE_R, LIPS_INNER_LOWER, LIPS_INNER_UPPER, LIPS_OUTER_LOWER, LIPS_OUTER_UPPER } from '../face/topology';

type V3 = [number, number, number];

export interface SynthOptions {
  width: number;
  height: number;
  /** couleur de peau en 0..1 (albédo sRGB) */
  skin: V3;
  hair: V3;
  iris: V3;
  /** 0..1 : densité de la barbe */
  beard: number;
  hairStyle: 'short' | 'long' | 'bald';
  /** radians */
  roll: number;
  yaw: number;
  pitch: number;
  /** position du nez dans l'image, 0..1 */
  cx: number;
  cy: number;
  /** pixels par centimètre */
  scale: number;
  /** direction de la lumière principale (normalisée au rendu) */
  light: V3;
  lightColor: V3;
  ambient: V3;
  /** exposition globale, 1 = normale */
  gain: number;
  background: [V3, V3];
  /** grimace jouée par le mannequin, pour tester « mes vraies grimaces » */
  mouthOpen: number;
  seed: number;
}

export const SYNTH_DEFAULTS: SynthOptions = {
  width: 1280,
  height: 720,
  skin: [0.86, 0.66, 0.55],
  hair: [0.2, 0.13, 0.09],
  iris: [0.32, 0.45, 0.5],
  beard: 0,
  hairStyle: 'short',
  roll: 0,
  yaw: 0,
  pitch: 0,
  cx: 0.5,
  cy: 0.5,
  scale: 22,
  light: [-0.5, 0.55, 0.9],
  lightColor: [1.0, 0.96, 0.9],
  ambient: [0.34, 0.37, 0.42],
  gain: 1,
  background: [
    [0.62, 0.66, 0.68],
    [0.36, 0.42, 0.47],
  ],
  mouthOpen: 0,
  seed: 1,
};

/** Trois mannequins de carnations et de styles différents, utilisés par la démo et les captures. */
export const SYNTH_PEOPLE: Record<string, Partial<SynthOptions>> = {
  clair: {},
  mat: {
    skin: [0.68, 0.47, 0.34],
    hair: [0.09, 0.07, 0.06],
    iris: [0.36, 0.24, 0.13],
    beard: 0.85,
    light: [0.6, 0.5, 0.9],
    seed: 7,
  },
  fonce: {
    skin: [0.38, 0.24, 0.17],
    hair: [0.05, 0.045, 0.045],
    iris: [0.2, 0.12, 0.08],
    hairStyle: 'long',
    light: [-0.45, 0.6, 0.9],
    lightColor: [1.15, 1.08, 1.0],
    seed: 13,
  },
};

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function hash(x: number, y: number, s: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x: number, y: number, s: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = smooth(0, 1, x - xi);
  const fy = smooth(0, 1, y - yi);
  const a = hash(xi, yi, s) + (hash(xi + 1, yi, s) - hash(xi, yi, s)) * fx;
  const b = hash(xi, yi + 1, s) + (hash(xi + 1, yi + 1, s) - hash(xi, yi + 1, s)) * fx;
  return a + (b - a) * fy;
}
const fbm = (x: number, y: number, s: number) => noise(x, y, s) * 0.55 + noise(x * 2.1, y * 2.1, s + 1) * 0.3 + noise(x * 4.3, y * 4.3, s + 2) * 0.15;

const enum Mat {
  Face,
  Skull,
  Ear,
  Neck,
  Hair,
  Cloth,
  Eye,
  Mouth,
}
interface Mesh {
  pos: number[];
  nor: number[];
  tri: number[];
  mat: Mat;
}

/** Subdivision de Loop : adoucit le maillage de 468 points jusqu'à une surface lisse. */
function subdivide(pos: number[], tri: number[]): { pos: number[]; tri: number[] } {
  const n = pos.length / 3;
  const edges = new Map<number, { mid: number; a: number; b: number; opp: number[] }>();
  const key = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a);
  let next = n;
  for (let t = 0; t < tri.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tri[t + k];
      const b = tri[t + ((k + 1) % 3)];
      const o = tri[t + ((k + 2) % 3)];
      const e = edges.get(key(a, b));
      if (e) e.opp.push(o);
      else edges.set(key(a, b), { mid: next++, a, b, opp: [o] });
    }
  const out = new Array<number>(next * 3).fill(0);
  const nb: number[][] = Array.from({ length: n }, () => []);
  const bnd: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges.values()) {
    nb[e.a].push(e.b);
    nb[e.b].push(e.a);
    if (e.opp.length === 1) {
      bnd[e.a].push(e.b);
      bnd[e.b].push(e.a);
    }
    for (let c = 0; c < 3; c++) {
      const ab = pos[e.a * 3 + c] + pos[e.b * 3 + c];
      out[e.mid * 3 + c] = e.opp.length === 2 ? ab * 0.375 + (pos[e.opp[0] * 3 + c] + pos[e.opp[1] * 3 + c]) * 0.125 : ab / 2;
    }
  }
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++) {
      const p = pos[i * 3 + c];
      if (bnd[i].length >= 2) out[i * 3 + c] = p * 0.75 + (pos[bnd[i][0] * 3 + c] + pos[bnd[i][1] * 3 + c]) * 0.125;
      else {
        const k = nb[i].length;
        const beta = k === 3 ? 3 / 16 : 3 / (8 * k);
        let s = 0;
        for (const j of nb[i]) s += pos[j * 3 + c];
        out[i * 3 + c] = p * (1 - k * beta) + s * beta;
      }
    }
  const nt: number[] = [];
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]];
    const ab = edges.get(key(a, b))!.mid;
    const bc = edges.get(key(b, c))!.mid;
    const ca = edges.get(key(c, a))!.mid;
    nt.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
  }
  return { pos: out, tri: nt };
}

function normals(pos: number[], tri: number[]): number[] {
  const nor = new Array<number>(pos.length).fill(0);
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3];
    const ux = pos[b] - pos[a];
    const uy = pos[b + 1] - pos[a + 1];
    const uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a];
    const vy = pos[c + 1] - pos[a + 1];
    const vz = pos[c + 2] - pos[a + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    // le maillage canonique regarde vers +z : on oriente chaque facette vers l'observateur
    if (nz < 0) [nx, ny, nz] = [-nx, -ny, -nz];
    for (const i of [a, b, c]) {
      nor[i] += nx;
      nor[i + 1] += ny;
      nor[i + 2] += nz;
    }
  }
  return nor;
}

function ellipsoid(c: V3, r: V3, mat: Mat, nu = 64, nv = 40): Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const tri: number[] = [];
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const u = (i / nu) * Math.PI * 2;
      const v = (j / nv) * Math.PI;
      const d: V3 = [Math.cos(u) * Math.sin(v), Math.cos(v), Math.sin(u) * Math.sin(v)];
      pos.push(c[0] + d[0] * r[0], c[1] + d[1] * r[1], c[2] + d[2] * r[2]);
      nor.push(d[0] / r[0], d[1] / r[1], d[2] / r[2]);
      if (i < nu && j < nv) {
        const a = j * (nu + 1) + i;
        tri.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
      }
    }
  return { pos, nor, tri, mat };
}

function neck(): Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const tri: number[] = [];
  const nu = 64;
  const nv = 24;
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const t = j / nv;
      const u = (i / nu) * Math.PI * 2;
      const r = 5.5 + 3.4 * t * t * t;
      pos.push(Math.cos(u) * r, -4 - t * 15, -2.6 + Math.sin(u) * r * 0.95);
      nor.push(Math.cos(u), 0.12, Math.sin(u));
      if (i < nu && j < nv) {
        const a = j * (nu + 1) + i;
        tri.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
      }
    }
  return { pos, nor, tri, mat: Mat.Neck };
}

const polyDist = (x: number, y: number, pts: number[][]): { d: number; t: number } => {
  let best = 1e9;
  let bt = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1));
    const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
    if (d < best) {
      best = d;
      bt = (i + t) / (pts.length - 1);
    }
  }
  return { d: best, t: bt };
};
const inPoly = (x: number, y: number, p: number[][]): boolean => {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  return c;
};

export function renderFace(options: Partial<SynthOptions> = {}): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const o = { ...SYNTH_DEFAULTS, ...options };
  const SS = 2;
  const W = o.width * SS;
  const H = o.height * SS;

  // ── Géométrie de repos (centimètres, y vers le haut) ──
  let pos = Array.from(CANON_XYZ, (v) => v / 1000);
  const set = (i: number, dx: number, dy: number, dz = 0) => {
    pos[i * 3] += dx;
    pos[i * 3 + 1] += dy;
    pos[i * 3 + 2] += dz;
  };
  // bouche : le modèle canonique l'a entrouverte ; on la ferme puis on l'ouvre selon mouthOpen
  const drop = o.mouthOpen * 3.4;
  for (let i = 0; i < 468; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    if (y < -4.3) set(i, 0, 0.26 * smooth(-7, -4.4, y) - drop * smooth(-3.6, -5.2, y) * smooth(9, 5, Math.abs(x)));
  }
  if (o.mouthOpen === 0)
    for (let j = 1; j < LIPS_INNER_UPPER.length - 1; j++) {
      const [u, l] = [LIPS_INNER_UPPER[j] * 3, LIPS_INNER_LOWER[j] * 3];
      for (let c = 0; c < 3; c++) pos[u + c] = pos[l + c] = (pos[u + c] + pos[l + c]) / 2;
    }
  const xy = (i: number): number[] => [pos[i * 3], pos[i * 3 + 1]];

  const eyes = [EYE_R, EYE_L].map((ring) => {
    const poly = ring.map(xy);
    const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
    const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
    return { ring, poly, upper: poly.slice(0, 9), lower: [poly[8], ...poly.slice(9), poly[0]], c: [cx, cy, 2.62] as V3 };
  });
  const inner = [...LIPS_INNER_UPPER, ...[...LIPS_INNER_LOWER].reverse().slice(1, -1)];
  const lipsPoly = [...LIPS_OUTER_UPPER, ...[...LIPS_OUTER_LOWER].reverse().slice(1, -1)].map(xy);
  const mouthLine = LIPS_INNER_UPPER.map(xy);

  // bouche fermée : on garde ses triangles, sinon un jour apparaît aux commissures
  const holes = [new Set<number>(EYE_R), new Set<number>(EYE_L), new Set<number>(o.mouthOpen > 0 ? inner : [])];
  let tri: number[] = [];
  for (let t = 0; t < CANON_TRIS.length; t += 3) {
    const f = [CANON_TRIS[t], CANON_TRIS[t + 1], CANON_TRIS[t + 2]];
    if (!holes.some((h) => f.every((i) => h.has(i)))) tri.push(...f);
  }
  for (let k = 0; k < 2; k++) ({ pos, tri } = subdivide(pos, tri));
  const meshes: Mesh[] = [
    { pos, tri, nor: normals(pos, tri), mat: Mat.Face },
    ellipsoid([0, 3.0, -4.4], [7.6, 8.8, 6.6], Mat.Skull),
    ellipsoid([0, -4.2, -1.6], [5.9, 4.4, 5.4], Mat.Skull),
    ellipsoid([-7.9, 0.3, -4.2], [1.0, 3.1, 1.9], Mat.Ear, 32, 24),
    ellipsoid([7.9, 0.3, -4.2], [1.0, 3.1, 1.9], Mat.Ear, 32, 24),
    neck(),
    ellipsoid([0, -27, -4], [24, 10, 9], Mat.Cloth),
    ellipsoid([0, -5, 1], [3.4, 4.5, 2.6], Mat.Mouth, 32, 24),
    ...eyes.map((e) => ellipsoid(e.c, [1.32, 1.32, 1.32], Mat.Eye, 48, 32)),
  ];
  if (o.hairStyle !== 'bald') meshes.push(ellipsoid([0, 4.1, -4.1], [8.35, 9.2, 9.0], Mat.Hair));
  if (o.hairStyle === 'long') {
    meshes.push(ellipsoid([-6.6, -3.2, -5.4], [3.6, 11.5, 4.2], Mat.Hair, 48, 40));
    meshes.push(ellipsoid([6.6, -3.2, -5.4], [3.6, 11.5, 4.2], Mat.Hair, 48, 40));
  }

  // ── Pose de la tête : la tête tourne autour du cou, les épaules restent en place ──
  const [cr, sr] = [Math.cos(o.roll), Math.sin(o.roll)];
  const [cy, sy] = [Math.cos(o.yaw), Math.sin(o.yaw)];
  const [cp, sp] = [Math.cos(o.pitch), Math.sin(o.pitch)];
  const rot = (v: V3): V3 => {
    let [x, y, z] = v;
    [y, z] = [y * cp - z * sp, y * sp + z * cp];
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    [x, y] = [x * cr - y * sr, x * sr + y * cr];
    return [x, y, z];
  };

  const depth = new Float32Array(W * H).fill(-1e9);
  const buf = new Float32Array(W * H * 3);
  const L = norm(o.light);
  const half = norm([L[0], L[1], L[2] + 1]);
  const s = o.scale * SS;
  const ox = o.cx * W;
  const oy = o.cy * H;

  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const t = clamp(y / H + (fbm((x / W) * 3, (y / H) * 3, o.seed + 40) - 0.5) * 0.7);
      const i = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) buf[i + c] = o.background[0][c] * (1 - t) + o.background[1][c] * t;
    }

  const hairline = (x: number) => 7.75 - 0.03 * x * x + 0.35 * Math.sin(x * 0.5 + o.seed) + (fbm(x * 1.6, 3, o.seed) - 0.5) * 0.7;
  const browR = [46, 53, 52, 65, 55].map((i) => [CANON_XYZ[i * 3] / 1000, CANON_XYZ[i * 3 + 1] / 1000 + 0.22]);
  const browL = [276, 283, 282, 295, 285].map((i) => [CANON_XYZ[i * 3] / 1000, CANON_XYZ[i * 3 + 1] / 1000 + 0.22]);

  const lit = (alb: V3, n: V3, gloss: number, skin: boolean, occ: number): V3 => {
    const ndl = n[0] * L[0] + n[1] * L[1] + n[2] * L[2];
    // lumière « enveloppante » : la peau diffuse, le terminateur vire au rouge
    const wrap = skin ? 0.38 : 0.1;
    const dif = clamp((ndl + wrap) / (1 + wrap));
    const ndh = clamp(n[0] * half[0] + n[1] * half[1] + n[2] * half[2]);
    const spec = gloss * (Math.pow(ndh, 28) * 0.5 + Math.pow(ndh, 8) * 0.12);
    const rim = Math.pow(1 - clamp(n[2]), 3) * 0.1;
    const out: V3 = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const red = skin ? [1.12, 0.96, 0.9][c] * (1 - dif) + dif : 1;
      const amb = o.ambient[c] * (0.75 + 0.25 * n[1]);
      out[c] = (alb[c] * (dif * dif * 0.4 + dif * 0.6) * red * o.lightColor[c] * 0.82 + alb[c] * amb + rim * o.ambient[c]) * occ + spec * occ * o.lightColor[c];
    }
    return out;
  };

  const shadeFace = (p: V3, n: V3): V3 => {
    const [x, y] = p;
    const ax = Math.abs(x);
    let alb: V3 = [...o.skin];
    const mul = (r: number, g: number, b: number, k: number) => {
      alb = [alb[0] * (1 + (r - 1) * k), alb[1] * (1 + (g - 1) * k), alb[2] * (1 + (b - 1) * k)];
    };
    const mix = (c: V3, k: number) => {
      alb = [alb[0] + (c[0] - alb[0]) * k, alb[1] + (c[1] - alb[1]) * k, alb[2] + (c[2] - alb[2]) * k];
    };
    let gloss = 0.32;
    let occ = 1;
    // teint : variations douces, joues et nez plus rouges, grain fin
    mul(1.0, 0.94, 0.92, fbm(x * 0.9, y * 0.9, o.seed));
    mul(1.03, 0.86, 0.84, 0.8 * Math.exp(-((ax - 4.2) ** 2 / 4 + (y + 1.3) ** 2 / 3.2)) + 0.5 * Math.exp(-(x * x + (y + 0.7) ** 2) / 1.6));
    mul(0.9, 0.9, 0.9, 0.55 * hash(Math.round(x * 14), Math.round(y * 14), o.seed + 5));
    // creux : orbites, sous le nez, sillons, sous la lèvre
    for (const e of eyes) {
      const d2 = ((x - e.c[0]) / 2.5) ** 2 + ((y - e.c[1] - 0.45) / 1.5) ** 2;
      occ *= 1 - 0.3 * Math.exp(-d2 * 1.6);
    }
    occ *= 1 - 0.4 * Math.exp(-((x * x) / 2.2 + (y + 2.75) ** 2 / 0.14));
    occ *= 1 - 0.75 * Math.exp(-((ax - 0.72) ** 2 / 0.17 + (y + 2.12) ** 2 / 0.05));
    occ *= 1 - 0.32 * Math.exp(-((ax - 1.75) ** 2 / 0.07 + (y + 1.5) ** 2 / 0.6));
    occ *= 1 - 0.28 * Math.exp(-((x * x) / 2.6 + (y + 6.5) ** 2 / 0.14));
    const fold = polyDist(ax, y, [
      [1.95, -1.7],
      [2.6, -2.7],
      [3.05, -4.0],
    ]);
    occ *= 1 - 0.2 * Math.exp(-(fold.d ** 2) / 0.05);
    // sourcils : poils inclinés
    for (const [k, brow] of [browR, browL].entries()) {
      const { d, t } = polyDist(x, y, brow);
      if (d < 0.75) {
        const thick = 0.5 * (0.35 + 0.65 * smooth(0, 0.45, t));
        const dir = k === 0 ? 1 : -1;
        const hairs = noise(x * 9 - y * 4 * dir, y * 2.4 + x * 1.5 * dir, o.seed + 9);
        mix(o.hair, clamp(smooth(thick, thick * 0.45, d) * (0.65 + 0.5 * hairs)));
        gloss *= 0.6;
      }
    }
    // paupières et cils
    for (const e of eyes) {
      const up = polyDist(x, y, e.upper);
      const lo = polyDist(x, y, e.lower);
      mix([0.07, 0.05, 0.05], smooth(0.17, 0.05, up.d) * 0.95);
      mix([0.25, 0.14, 0.12], smooth(0.1, 0.02, lo.d) * 0.5);
      const crease = polyDist(x, y, e.upper.map(([a, b]) => [a, b + 0.42]));
      occ *= 1 - 0.3 * Math.exp(-(crease.d ** 2) / 0.012);
    }
    // lèvres
    const edge = polyDist(x, y, [...lipsPoly, lipsPoly[0]]).d;
    const inside = inPoly(x, y, lipsPoly);
    const lip = inside ? smooth(-0.06, 0.16, edge) : 0;
    if (lip > 0) {
      mix([o.skin[0] * 0.86, o.skin[1] * 0.52, o.skin[2] * 0.54], lip * 0.85);
      mul(0.86, 0.82, 0.82, noise(x * 11, y * 1.3, o.seed + 3) * lip);
      gloss += 0.45 * lip;
    }
    if (o.mouthOpen < 0.05) occ *= 1 - 0.85 * Math.exp(-(polyDist(x, y, mouthLine).d ** 2) / 0.012);
    // barbe : joues basses, menton, moustache
    if (o.beard > 0) {
      const jaw = smooth(-3.4, -5.6, y + (fbm(x, y, o.seed + 21) - 0.5) * 1.6 + smooth(4, 7, ax) * -2.4);
      const stache = Math.exp(-((y + 3.05) ** 2 / 0.16 + Math.max(0, ax - 1.8) ** 2 / 0.5));
      const under = Math.exp(-((x * x) / 0.5 + (y + 6.4) ** 2 / 0.3));
      const k = clamp(Math.max(jaw * smooth(0.0, 0.5, inside ? 0 : edge), stache, under) * (1 - lip));
      const strands = noise(x * 7 + y * 1.5, y * 3.2, o.seed + 11);
      mix(o.hair, clamp(k * o.beard * (0.6 + 0.65 * strands)));
      gloss *= 1 - 0.7 * k * o.beard;
    }
    // cheveux sur le front
    if (o.hairStyle !== 'bald') {
      const h = smooth(-0.35, 0.35, y - hairline(x));
      if (h > 0) {
        const strands = noise(x * 7, y * 1.1, o.seed + 17);
        mix([o.hair[0] * (0.7 + strands), o.hair[1] * (0.7 + strands), o.hair[2] * (0.7 + strands)], h);
        gloss *= 1 - 0.5 * h;
      }
    }
    const bump = 0.05;
    const m: V3 = norm([
      n[0] + (noise(x * 13, y * 13, o.seed + 30) - 0.5) * bump,
      n[1] + (noise(x * 13, y * 13, o.seed + 31) - 0.5) * bump,
      n[2],
    ]);
    return lit(alb, m, gloss, true, occ);
  };

  const shade = (mat: Mat, p: V3, n: V3): V3 => {
    const [x, y, z] = p;
    if (mat === Mat.Face) return shadeFace(p, n);
    if (mat === Mat.Eye) {
      const e = x < 0 ? eyes[0] : eyes[1];
      const dx = x - e.c[0];
      const dy = y - e.c[1];
      const r = Math.hypot(dx, dy);
      let c: V3 = [0.9, 0.88, 0.86];
      const vein = noise(dx * 6, dy * 6, o.seed + 60);
      c = [c[0], c[1] - 0.05 * vein, c[2] - 0.05 * vein];
      if (r < 0.6) {
        const fib = noise(Math.atan2(dy, dx) * 9, r * 3, o.seed + 61);
        const k = smooth(0.6, 0.53, r);
        const dark = 0.55 + 0.6 * smooth(0.56, 0.3, r) + 0.4 * fib;
        c = [c[0] + (o.iris[0] * dark - c[0]) * k, c[1] + (o.iris[1] * dark - c[1]) * k, c[2] + (o.iris[2] * dark - c[2]) * k];
        const pup = smooth(0.25, 0.21, r);
        c = [c[0] * (1 - pup) + 0.02 * pup, c[1] * (1 - pup) + 0.02 * pup, c[2] * (1 - pup) + 0.02 * pup];
      }
      // ombre de la paupière supérieure
      const up = polyDist(x, y, e.upper).d;
      const v = lit(c, n, 0.1, false, 0.62 + 0.38 * smooth(0, 0.55, up));
      const g = Math.exp(-((dx - L[0] * 0.38) ** 2 + (dy - L[1] * 0.38) ** 2) / 0.012);
      return [v[0] + g, v[1] + g, v[2] + g];
    }
    if (mat === Mat.Mouth) {
      const teeth = o.mouthOpen > 0.05 ? smooth(-5.35, -5.2, y) * smooth(2.2, 1.9, Math.abs(x)) : 0;
      const gap = 1 - 0.35 * Math.exp(-(((Math.abs(x) * 1.25) % 1) ** 2) / 0.006);
      return lit([0.16 + 0.7 * teeth * gap, 0.05 + 0.76 * teeth * gap, 0.05 + 0.7 * teeth * gap], n, 0.2, false, 0.75);
    }
    if (mat === Mat.Cloth) {
      const k = 0.85 + 0.3 * noise(x * 6, y * 6, o.seed + 80);
      return lit([0.17 * k, 0.21 * k, 0.24 * k], n, 0.03, false, 1);
    }
    if (mat === Mat.Hair) {
      const strands = noise(x * 6.5 + z * 2, y * 0.9 + z, o.seed + 17);
      const k = 0.55 + 0.9 * strands;
      return lit([o.hair[0] * k, o.hair[1] * k, o.hair[2] * k], n, 0.35, false, 1);
    }
    if (mat === Mat.Ear) {
      const conch = Math.exp(-((y - 0.2) ** 2 / 2.2 + (z + 3.2) ** 2 / 0.8));
      return lit([o.skin[0] * 1.02, o.skin[1] * 0.9, o.skin[2] * 0.88], n, 0.2, true, 0.95 - 0.45 * conch);
    }
    // crâne et cou : le menton porte une ombre sur le cou
    const shadow = mat === Mat.Neck ? 0.45 + 0.55 * smooth(-10.5, -17, y) : 0.8;
    return lit(o.skin, n, 0.12, true, shadow);
  };

  for (const m of meshes) {
    const nv = m.pos.length / 3;
    const scr = new Float32Array(nv * 3);
    const wn = new Float32Array(nv * 3);
    const still = m.mat === Mat.Cloth;
    for (let i = 0; i < nv; i++) {
      const p: V3 = [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
      const n = norm([m.nor[i * 3], m.nor[i * 3 + 1], m.nor[i * 3 + 2]]);
      const q = still ? p : rot(p);
      const rn = still ? n : rot(n);
      const persp = 60 / (60 - q[2] + 4);
      scr.set([ox + q[0] * s * persp, oy - q[1] * s * persp, q[2]], i * 3);
      wn.set(rn, i * 3);
    }
    for (let t = 0; t < m.tri.length; t += 3) {
      const [a, b, c] = [m.tri[t], m.tri[t + 1], m.tri[t + 2]];
      const [ax, ay, az] = [scr[a * 3], scr[a * 3 + 1], scr[a * 3 + 2]];
      const [bx, by, bz] = [scr[b * 3], scr[b * 3 + 1], scr[b * 3 + 2]];
      const [cx, cyy, cz] = [scr[c * 3], scr[c * 3 + 1], scr[c * 3 + 2]];
      const area = (bx - ax) * (cyy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-6) continue;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
      const x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cyy)));
      const y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cyy)));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const w0 = ((bx - x) * (cyy - y) - (cx - x) * (by - y)) / area;
          const w1 = ((cx - x) * (ay - y) - (ax - x) * (cyy - y)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
          const z = w0 * az + w1 * bz + w2 * cz;
          const i = y * W + x;
          if (z <= depth[i]) continue;
          const lerp = (arr: ArrayLike<number>, k: number) => arr[a * 3 + k] * w0 + arr[b * 3 + k] * w1 + arr[c * 3 + k] * w2;
          const p: V3 = [lerp(m.pos, 0), lerp(m.pos, 1), lerp(m.pos, 2)];
          // les cheveux s'arrêtent à la lisière du front et au-dessus des oreilles
          if (m.mat === Mat.Hair && o.hairStyle === 'short' && p[1] < (p[2] > -1 ? hairline(p[0]) : 1.4 + fbm(p[2] * 2, 1, o.seed))) continue;
          if (m.mat === Mat.Hair && o.hairStyle === 'long' && p[2] > 0 && p[1] < hairline(p[0]) - 0.4) continue;
          depth[i] = z;
          const col = shade(m.mat, p, norm([lerp(wn, 0), lerp(wn, 1), lerp(wn, 2)]));
          buf[i * 3] = col[0];
          buf[i * 3 + 1] = col[1];
          buf[i * 3 + 2] = col[2];
        }
    }
  }
  const data = new Uint8ClampedArray(o.width * o.height * 4);
  for (let y = 0; y < o.height; y++)
    for (let x = 0; x < o.width; x++) {
      const i = (y * o.width + x) * 4;
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let j = 0; j < SS; j++) for (let k = 0; k < SS; k++) v += buf[((y * SS + j) * W + x * SS + k) * 3 + c];
        v = (v / (SS * SS)) * o.gain;
        // courbe douce dans les hautes lumières + bruit de capteur
        v = v > 0.75 ? 0.75 + (1 - Math.exp(-(v - 0.75) * 3)) * 0.25 : v;
        data[i + c] = clamp(v + (hash(x, y, c + 90) - 0.5) * 0.02) * 255;
      }
      data[i + 3] = 255;
    }
  return { width: o.width, height: o.height, data };
}
