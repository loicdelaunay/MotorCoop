import type { Skin } from '@shared/types';
import { area2 } from '@shared/sim/geometry';
import { FRONT, frame, LIP, ROUND, SIDE, type Frame, type Geo } from './core';
import type { Mold } from './mold';
import { CONTAINER_PAINTS, mixHex, SKIN_LOOK } from './theme';

/** Occlusion en un point du décor, pour une face tournée vers (nx, ny) : 1 = dégagé, 0 = enfoui. */
export type Occlusion = (x: number, y: number, nx: number, ny: number) => number;
const OPEN: Occlusion = () => 1;

export interface ShapeOpts {
  paint?: number;
  /** peinture des poutres quand le niveau n'en donne pas */
  beamPaint?: number;
  ao?: Occlusion;
  /** matière du mur sous les revêtements de sol */
  wall?: Skin;
  /** décale tout le volume en profondeur (décor d'arrière-plan) */
  dz?: number;
  /** remplace l'épaisseur de la matière */
  z?: [number, number];
}

/** Trapèzes verticaux d'un polygone simple : chaque tranche connaît son arête du dessus, d'où l'assombrissement vers le bas. */
export function slabs(p: ArrayLike<number>): number[][] {
  const n = p.length / 2;
  const xs = Array.from({ length: n }, (_, i) => p[i * 2]).sort((a, b) => a - b);
  const out: number[][] = [];
  const hits: [number, number, number][] = [];
  for (let k = 1; k < n; k++) {
    const a = xs[k - 1];
    const b = xs[k];
    if (b - a < 1e-4) continue;
    hits.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      let x0 = p[j * 2];
      let y0 = p[j * 2 + 1];
      let x1 = p[i * 2];
      let y1 = p[i * 2 + 1];
      if (x0 > x1) [x0, y0, x1, y1] = [x1, y1, x0, y0];
      if (x0 > a + 5e-5 || x1 < b - 5e-5 || x1 - x0 < 1e-5) continue;
      const s = (y1 - y0) / (x1 - x0);
      const ya = y0 + (a - x0) * s;
      const yb = y0 + (b - x0) * s;
      hits.push([(ya + yb) / 2, ya, yb]);
    }
    hits.sort((u, v) => u[0] - v[0]);
    for (let q = 0; q + 1 < hits.length; q += 2) out.push([a, b, hits[q][1], hits[q][2], hits[q + 1][1], hits[q + 1][2]]);
  }
  return out;
}

export function centroid(p: ArrayLike<number>): [number, number] {
  let x = 0;
  let y = 0;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    x += p[i * 2] / n;
    y += p[i * 2 + 1] / n;
  }
  return [x, y];
}
/** rayon si le polygone est un disque régulier, 0 sinon */
export function discRadius(p: ArrayLike<number>): number {
  const n = p.length / 2;
  if (n < 10) return 0;
  const [cx, cy] = centroid(p);
  let lo = Infinity;
  let hi = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(p[i * 2] - cx, p[i * 2 + 1] - cy);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  return hi - lo < hi * 0.03 ? hi : 0;
}
/** repère d'un rectangle, axe u le plus proche de l'horizontale ; null si ce n'en est pas un */
export function asRect(p: ArrayLike<number>): { f: Frame; w: number; h: number } | null {
  if (p.length !== 8) return null;
  const e = [0, 1, 2, 3].map((i) => [p[((i + 1) % 4) * 2] - p[i * 2], p[((i + 1) % 4) * 2 + 1] - p[i * 2 + 1]]);
  for (let i = 0; i < 4; i++) {
    const a = e[i];
    const b = e[(i + 1) % 4];
    if (Math.abs(a[0] * b[0] + a[1] * b[1]) > 0.02 * Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1])) return null;
  }
  const i = Math.abs(e[0][1]) * Math.hypot(e[1][0], e[1][1]) <= Math.abs(e[1][1]) * Math.hypot(e[0][0], e[0][1]) ? 0 : 1;
  const l = Math.hypot(e[i][0], e[i][1]);
  const o = e[(i + 1) % 4];
  const s = e[i][0] < 0 ? -1 : 1;
  const [cx, cy] = centroid(p);
  return { f: { x: cx, y: cy, c: (e[i][0] / l) * s, s: (e[i][1] / l) * s }, w: l, h: Math.hypot(o[0], o[1]) };
}

/** Volume quelconque : face avant en tranches, flancs et dessus le long du contour, liseré sur l'arête avant. */
export function extrude(g: Geo, pts: ArrayLike<number>, z0: number, z1: number, m: number, color: number, o: { ao?: Occlusion; lip?: number; wall?: { g: Geo; m: number; crust: number } } = {}): void {
  const ao = o.ao ?? OPEN;
  const face = (q: Geo, k: number, tint: number, a: number, b: number, ta: number, tb: number, ya: number, yb: number, down: number) =>
    q.quad(
      q.v(a, ta, z0, 0, 0, -1, a / k, -ta / k, tint, down, 1, FRONT),
      q.v(b, tb, z0, 0, 0, -1, b / k, -tb / k, tint, down, 1, FRONT),
      q.v(b, yb, z0, 0, 0, -1, b / k, -yb / k, tint, down + tb - yb, 1, FRONT),
      q.v(a, ya, z0, 0, 0, -1, a / k, -ya / k, tint, down + ta - ya, 1, FRONT),
    );
  for (const [a, b, ya, yb, ta, tb] of slabs(pts)) {
    // un revêtement n'est qu'une croûte : dessous, on voit le mur qui le porte
    const w = o.wall;
    if (w && Math.min(ta - ya, tb - yb) > w.crust * 2) {
      face(g, m, color, a, b, ta, tb, ta - w.crust, tb - w.crust, 0);
      face(w.g, w.m, 0xffffff, a, b, ta - w.crust, tb - w.crust, ya, yb, w.crust);
    } else face(g, m, color, a, b, ta, tb, ya, yb, 0);
  }
  const n = pts.length / 2;
  const sign = area2(pts) >= 0 ? 1 : -1;
  const at = (i: number): [number, number] => {
    const k = (((sign > 0 ? i : -i) % n) + n) % n;
    return [pts[k * 2], pts[k * 2 + 1]];
  };
  const normal = (i: number): [number, number, number] => {
    const [x0, y0] = at(i);
    const [x1, y1] = at(i + 1);
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    return [(y1 - y0) / l, -(x1 - x0) / l, l];
  };
  // les facettes d'une courbe partagent leurs normales : la bosse paraît ronde
  const join = (a: [number, number, number], b: [number, number, number]): [number, number] => {
    if (a[0] * b[0] + a[1] * b[1] < 0.87) return [a[0], a[1]];
    const x = a[0] + b[0];
    const y = a[1] + b[1];
    const l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  let s = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = at(i);
    const [x1, y1] = at(i + 1);
    const N = normal(i);
    if (N[2] < 1e-4) continue;
    const na = join(N, normal(i - 1));
    const nb = join(N, normal(i + 1));
    const top = N[1] > 0.3;
    const cuts = top ? Math.max(1, Math.ceil(N[2] / 0.75)) : 1;
    let pa = -1;
    let pb = -1;
    let la = -1;
    let lb = -1;
    for (let k = 0; k <= cuts; k++) {
      const t = k / cuts;
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      const nx = na[0] + (nb[0] - na[0]) * t;
      const ny = na[1] + (nb[1] - na[1]) * t;
      const d = s + N[2] * t;
      const e = ao(x, y, N[0], N[1]);
      const u = Math.abs(N[1]) > 0.5 ? [d / m, z0 / m, d / m, z1 / m] : [z0 / m, -y / m, z1 / m, -y / m];
      const a = g.v(x, y, z0, nx, ny, 0, u[0], u[1], color, 0, e, SIDE);
      const b = g.v(x, y, z1, nx, ny, 0, u[2], u[3], color, 0, e * 0.9, SIDE);
      if (k) g.quad(pa, a, b, pb);
      pa = a;
      pb = b;
      if (top && o.lip !== undefined) {
        const c = g.v(x, y, z0 - 0.004, nx * 0.6, ny * 0.6, -0.8, d / m, 0, o.lip, 0, 1, LIP);
        const f = g.v(x - N[0] * 0.045, y - N[1] * 0.045, z0 - 0.004, 0, 0.3, -0.95, d / m, 0.02, o.lip, 0, 1, LIP);
        if (k) g.quad(la, c, f, lb);
        la = c;
        lb = f;
      }
    }
    s += N[2];
  }
}

/** Conteneur : montants d'angle, traverses, tôle nervurée en vrai relief, toit ondulé, serrures côté portes. */
export function container(mold: Mold, f: Frame, w: number, h: number, z0: number, z1: number, paint: number, ao: Occlusion = OPEN): void {
  const g = mold.geo('container');
  const c = CONTAINER_PAINTS[((paint % 8) + 8) % 8];
  const dark = mixHex(c, 0x101518, 0.3);
  const lip = mixHex(c, 0xffffff, 0.55);
  const post = Math.min(0.17, w * 0.08);
  const rail = Math.min(0.16, h * 0.12);
  const hw = w / 2;
  const hh = h / 2;
  const m = 3;
  const uv: [number, number] = [((f.x * 0.37) % 1) + paint * 0.13, (f.y * 0.21) % 1];
  const shade = ao(f.x - f.s * (hh + 0.02), f.y + f.c * (hh + 0.02), -f.s, f.c);
  g.box(f, -hw, -hh, z0, -hw + post, hh, z0 + 0.2, dark, m, { uv });
  g.box(f, hw - post, -hh, z0, hw, hh, z0 + 0.2, dark, m, { uv });
  g.box(f, -hw + post, hh - rail, z0 + 0.01, hw - post, hh, z0 + 0.2, dark, m, { uv });
  g.box(f, -hw + post, -hh, z0 + 0.01, hw - post, -hh + rail, z0 + 0.2, dark, m, { uv, down: h - rail });
  // corps plein : dessus, flancs et dessous
  g.box(f, -hw, -hh, z0 + 0.12, hw, hh, z1, c, m, { uv, noFront: true, ao: shade });
  // liseré clair sur l'arête de roulement
  const P = (u: number, v: number, z: number, nv: number, nz: number, k: number) => g.v(f.x + u * f.c - v * f.s, f.y + u * f.s + v * f.c, z, -nv * f.s, nv * f.c, nz, u / m, 0, lip, 0, 1, k);
  g.quad(P(-hw, hh, z0 - 0.004, 0.6, -0.8, LIP), P(hw, hh, z0 - 0.004, 0.6, -0.8, LIP), P(hw, hh - 0.04, z0 - 0.004, 0.2, -0.95, LIP), P(-hw, hh - 0.04, z0 - 0.004, 0.2, -0.95, LIP));
  // nervures : profil trapézoïdal répété
  const x0 = -hw + post;
  const x1 = hw - post;
  const n = Math.max(3, Math.round((x1 - x0) / 0.29));
  const step = (x1 - x0) / n;
  const v0 = -hh + rail;
  const v1 = hh - rail;
  const zi = z0 + 0.1;
  const zo = z0 + 0.035;
  const S = (u: number, z: number, nu: number, nz: number): [number, number] => {
    const mk = (v: number) => g.v(f.x + u * f.c - v * f.s, f.y + u * f.s + v * f.c, z, nu * f.c, nu * f.s, nz, u / m + uv[0], -v / m + uv[1], c, v1 - v + rail, z > zo ? 0.82 : 1, FRONT);
    return [mk(v1), mk(v0)];
  };
  const strip = (a: [number, number], b: [number, number]) => g.quad(a[0], b[0], b[1], a[1]);
  for (let k = 0; k < n; k++) {
    const u = x0 + k * step;
    strip(S(u, zi, 0, -1), S(u + step * 0.3, zi, 0, -1));
    strip(S(u + step * 0.3, zi, -0.72, -0.7), S(u + step * 0.46, zo, -0.72, -0.7));
    strip(S(u + step * 0.46, zo, 0, -1), S(u + step * 0.84, zo, 0, -1));
    strip(S(u + step * 0.84, zo, 0.72, -0.7), S(u + step, zi, 0.72, -0.7));
  }
  // coins ISO
  const mt = mold.geo('metal');
  for (const u of [-hw - 0.01, hw - post - 0.01]) for (const v of [-hh - 0.005, hh - 0.13]) mt.box(f, u, v, z0 - 0.02, u + post + 0.02, v + 0.135, z0 + 0.2, 0x8a8f90, 1.2);
}

/** Poutrelle en I : deux semelles, une âme en retrait, des raidisseurs. */
export function ibeam(mold: Mold, f: Frame, w: number, h: number, z0: number, z1: number, color: number, ao: Occlusion = OPEN): void {
  const g = mold.geo('beam');
  const hw = w / 2;
  const hh = h / 2;
  const t = Math.min(0.11, h * 0.22);
  const m = 2;
  const e = ao(f.x - f.s * hh, f.y + f.c * hh, -f.s, f.c);
  g.box(f, -hw, hh - t, z0, hw, hh, z1, color, m, { ao: e });
  g.box(f, -hw, -hh, z0, hw, -hh + t, z1, color, m, { down: 0.9 });
  const zc = (z0 + z1) / 2;
  g.box(f, -hw + 0.02, -hh + t, zc - 0.05, hw - 0.02, hh - t, zc + 0.05, mixHex(color, 0x07090b, 0.36), m, { ao: 0.75, down: 0.5 });
  const n = Math.max(1, Math.round(w / 1.6));
  if (h > 0.3) for (let k = 0; k <= n; k++) {
    const u = -hw + 0.05 + ((w - 0.13) * k) / n;
    g.box(f, u, -hh + t, z0 + 0.05, u + 0.05, hh - t, z1 - 0.05, mixHex(color, 0x07090b, 0.12), m, { ao: 0.9 });
  }
  const P = (u: number, v: number, nv: number) => g.v(f.x + u * f.c - v * f.s, f.y + u * f.s + v * f.c, z0 - 0.004, -nv * f.s, nv * f.c, -0.8, u / m, 0, mixHex(color, 0xffffff, 0.5), 0, 1, LIP);
  g.quad(P(-hw, hh, 0.6), P(hw, hh, 0.6), P(hw, hh - 0.035, 0.2), P(-hw, hh - 0.035, 0.2));
}

/** Tuyau couché : cylindre complet, brides boulonnées, extrémités fermées. */
export function pipe(mold: Mold, f: Frame, w: number, h: number, color: number): void {
  const g = mold.geo('pipe');
  const r = h / 2;
  const hw = w / 2;
  g.tube(f, -hw, hw, 0, 0, r, color, 2, 20);
  const n = Math.max(1, Math.round(w / 3.2));
  for (let k = 0; k <= n; k++) {
    const u = -hw + 0.06 + ((w - 0.24) * k) / n;
    g.tube(f, u, u + 0.12, 0, 0, r * 1.09 + 0.012, mixHex(color, 0x0a0d10, 0.25), 2, 20);
  }
}

/** Tuyau, bobine ou pneu vu en bout : une tranche cylindrique et une face dessinée. */
export function drum(mold: Mold, cx: number, cy: number, r: number, skin: Skin, color: number, dz = 0): void {
  const L = SKIN_LOOK[skin];
  const z0 = L.z0 + dz;
  const z1 = L.z1 + dz;
  if (skin === 'spool' || skin === 'tire') {
    const g = mold.geo(skin === 'spool' ? 'obj/spool' : 'obj/tyre');
    disc(g, cx, cy, z0, r);
    if (skin === 'spool') {
      // bobine : deux joues de bois et le câble enroulé entre elles
      const w = mold.geo('wood');
      w.rim(cx, cy, z0, z0 + 0.16, r, 0xc9b190, 2);
      w.rim(cx, cy, z1 - 0.16, z1, r, 0xc9b190, 2);
      mold.geo('plain').rim(cx, cy, z0 + 0.16, z1 - 0.16, r * 0.86, 0x2a2d30, 0.35);
    } else mold.geo('tire').rim(cx, cy, z0, z1, r, 0xffffff, 1.2);
    return;
  }
  const g = mold.geo(skin === 'pipe' ? 'pipe' : skin);
  g.rim(cx, cy, z0 - 0.5, z1 + 0.6, r, color, L.m, 28);
  g.disc(cx, cy, z0 - 0.5, r * 0.8, r, mixHex(color, 0xffffff, 0.12), L.m, { seg: 28, kind: ROUND, bevel: 0.35 });
  // intérieur du tuyau : paroi sombre visible par la bouche
  g.rim(cx, cy, z0 - 0.5, z0 + 0.9, r * 0.8, mixHex(color, 0x000000, 0.7), L.m, 28, 0.35);
  g.disc(cx, cy, z0 + 0.9, 0, r * 0.8, 0x07090a, L.m, { seg: 28, ao: 0.15 });
}
/** face ronde découpée dans une image : crop = centre et demi-axes du cercle en coordonnées de texture */
export function disc(g: Geo, cx: number, cy: number, z: number, r: number, color = 0xffffff, seg = 32, crop: readonly [number, number, number, number] = [0.5, 0.5, 0.4925, 0.4925]): void {
  const [uc, vc, ur, vr] = crop;
  const o = g.v(cx, cy, z, 0, 0, -1, uc, vc, color, 0, 1, ROUND);
  let p = -1;
  for (let k = 0; k <= seg; k++) {
    const a = (k / seg) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // 0,985 : reste à l'intérieur de l'image, dont le bord est transparent
    const v = g.v(cx + c * r, cy + s * r, z, c * 0.25, s * 0.25, -0.95, uc + c * ur, vc - s * vr, color, 0, 1, ROUND);
    if (k) g.tri(o, p, v);
    p = v;
  }
}

/** Palette : planches sur dés, avec les vides entre elles. */
function pallet(mold: Mold, f: Frame, w: number, h: number, z0: number, z1: number): void {
  const g = mold.geo('pallet');
  const hw = w / 2;
  const hh = h / 2;
  const t = Math.min(0.05, h * 0.3);
  g.box(f, -hw, hh - t, z0, hw, hh, z1, 0xffffff, 1.2);
  g.box(f, -hw, -hh, z0, hw, -hh + t, z1, 0xd8d0c4, 1.2);
  const n = Math.max(2, Math.round(w / 0.7));
  for (let k = 0; k < n; k++) {
    const u = -hw + ((w - 0.16) * k) / (n - 1);
    g.box(f, u, -hh + t, z0 + 0.02, u + 0.16, hh - t, z1, 0xd8d0c4, 1.2);
  }
  g.box(f, -hw + 0.02, -hh + t, 0.1, hw - 0.02, hh - t, 0.14, 0x3a3029, 1.2, { ao: 0.4 });
}

/** Point d'entrée : un solide du jeu devient le bon volume selon sa matière et sa forme. */
export function solid(mold: Mold, pts: ArrayLike<number>, skin: Skin, o: ShapeOpts = {}): void {
  const L = SKIN_LOOK[skin];
  const [a, b] = o.z ?? [L.z0, L.z1];
  const dz = o.dz ?? 0;
  const z0 = a + dz;
  const z1 = b + dz;
  const paint = o.paint === undefined ? null : CONTAINER_PAINTS[((o.paint % 8) + 8) % 8];
  const r = discRadius(pts);
  if (r) {
    const [cx, cy] = centroid(pts);
    drum(mold, cx, cy, r, skin, paint ?? 0xb9bfc0, dz);
    return;
  }
  const q = asRect(pts);
  if (q) {
    if (skin === 'container' && q.h > 0.8) return container(mold, q.f, q.w, q.h, z0, z1, o.paint ?? 0, o.ao);
    if (skin === 'beam') return ibeam(mold, q.f, q.w, q.h, z0, z1, paint ?? o.beamPaint ?? 0x8a4a34, o.ao);
    if (skin === 'pipe') {
      // un tuyau vertical se construit dans un repère tourné d'un quart de tour
      const up = q.h > q.w;
      return pipe(mold, up ? { x: q.f.x, y: q.f.y, c: -q.f.s, s: q.f.c } : q.f, Math.max(q.w, q.h), Math.min(q.w, q.h), paint ?? 0xaab4b4);
    }
    if (skin === 'pallet' && q.h < 0.4) return pallet(mold, q.f, q.w, q.h, z0, z1);
  }
  const g = mold.geo(skin);
  const color = paint && (skin === 'container' || skin === 'beam' || skin === 'pipe') ? paint : paint ? mixHex(0xffffff, paint, 0.55) : skin === 'beam' ? (o.beamPaint ?? 0x8a4a34) : 0xffffff;
  const wall = o.wall && (skin === 'asphalt' || skin === 'wet') ? { g: mold.geo(o.wall), m: SKIN_LOOK[o.wall].m, crust: 0.24 } : undefined;
  extrude(g, pts, z0, z1, L.m, color, { ao: o.ao, lip: mixHex(color, L.lip, 0.5), wall });
}

/** Segment de tube entre deux points du monde (étais, garde-corps). */
export function strut(g: Geo, x0: number, y0: number, x1: number, y1: number, z: number, r: number, color: number, ao = 1, down0 = 0, down1 = 0): void {
  const l = Math.hypot(x1 - x0, y1 - y0);
  g.tube(frame(x0, y0, Math.atan2(y1 - y0, x1 - x0)), 0, l, 0, z, r, color, 1.5, 7, ao, down0, down1);
}
