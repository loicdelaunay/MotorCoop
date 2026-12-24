/**
 * Remet la photo d'aplomb : balance des blancs, exposition, contraste.
 * Règle : on corrige la LUMIÈRE, jamais la carnation. L'exposition se cale donc sur le blanc des yeux
 * (qui est le même chez tout le monde) et non sur la clarté de la peau, et la balance n'intervient
 * que si la peau sort de la plage de teintes que prennent toutes les peaux humaines.
 */
import { EYE_L, EYE_R, IRIS_L, IRIS_R, SKIN_PATCHES } from './topology';
import { at, clamp, insideDistance, smoothstep, type Pt } from './geometry';
import { luma, percentile, toLinear, toSrgb } from './filters';

export interface FaceColors {
  /** couleur moyenne de la peau, du blanc de l'œil et de l'iris après correction (sRGB) */
  skin: [number, number, number];
  sclera: [number, number, number];
  iris: [number, number, number];
  /** éclairement relatif des côtés gauche et droit de l'image */
  side: [number, number];
}

/** Bornes des rapports rouge/vert et bleu/vert de la peau en lumière linéaire, toutes carnations confondues. */
const SKIN_RG = [1.3, 2.75] as const;
const SKIN_BG = [0.36, 0.86] as const;
/** clarté visée pour le blanc de l'œil, ombre des paupières comprise */
const SCLERA_TARGET = 0.76;

type Rgb = [number, number, number];
/** brun foncé : la couleur d'yeux la plus répandue */
const DEFAULT_IRIS: Rgb = [0.3, 0.2, 0.13];

function patch(rgb: Float32Array, size: number, x: number, y: number, r: number): Rgb | null {
  const s: Rgb = [0, 0, 0];
  let n = 0;
  for (let j = Math.floor((y - r) * size); j <= (y + r) * size; j++)
    for (let i = Math.floor((x - r) * size); i <= (x + r) * size; i++) {
      if (i < 0 || j < 0 || i >= size || j >= size) continue;
      const k = (j * size + i) * 3;
      s[0] += rgb[k];
      s[1] += rgb[k + 1];
      s[2] += rgb[k + 2];
      n++;
    }
  return n ? [s[0] / n, s[1] / n, s[2] / n] : null;
}

function skinColor(rgb: Float32Array, size: number, pts: Float32Array): Rgb {
  // médiane des zones, canal par canal : une mèche ou un reflet ne fausse pas la mesure
  const all = SKIN_PATCHES.flatMap((ids) => ids.map((i) => patch(rgb, size, pts[i * 3], pts[i * 3 + 1], 0.008))).filter((v): v is Rgb => v !== null);
  return [0, 1, 2].map((c) => percentile(all.map((v) => v[c]), 0.55)) as Rgb;
}

/** Pixels du blanc de l'œil : dans la paupière, hors de l'iris. */
function scleraPixels(rgb: Float32Array, size: number, pts: Float32Array): Rgb[] {
  const out: Rgb[] = [];
  for (const [ring, iris] of [
    [EYE_R, IRIS_R],
    [EYE_L, IRIS_L],
  ] as const) {
    const poly = ring.map((i) => at(pts, i));
    const c = at(pts, iris[0]);
    const r = irisRadius(pts, iris);
    const [x0, x1] = [Math.min(...poly.map((p) => p[0])), Math.max(...poly.map((p) => p[0]))];
    const [y0, y1] = [Math.min(...poly.map((p) => p[1])), Math.max(...poly.map((p) => p[1]))];
    for (let j = Math.floor(y0 * size); j <= y1 * size; j++)
      for (let i = Math.floor(x0 * size); i <= x1 * size; i++) {
        const [x, y] = [(i + 0.5) / size, (j + 0.5) / size];
        if (i < 0 || j < 0 || i >= size || j >= size || Math.hypot(x - c[0], y - c[1]) < r * 1.15 || insideDistance(x, y, poly) < 0.004) continue;
        const k = (j * size + i) * 3;
        out.push([rgb[k], rgb[k + 1], rgb[k + 2]]);
      }
  }
  return out;
}

export function irisRadius(pts: Float32Array, iris: readonly number[]): number {
  const c = at(pts, iris[0]);
  const d = iris.slice(1).map((i) => Math.hypot(pts[i * 3] - c[0], pts[i * 3 + 1] - c[1]));
  return clamp(d.reduce((a, b) => a + b, 0) / d.length, 0.018, 0.032);
}

/**
 * Corrige rgb sur place. cover = 1 là où la photo existe (0 hors cadre).
 * exact = les points viennent de l'IA ; placés à la main, ils sont trop approximatifs pour viser le blanc de l'œil.
 */
export function correctPhoto(rgb: Float32Array, cover: Float32Array, size: number, pts: Float32Array, exact = true): FaceColors {
  const skin = skinColor(rgb, size, pts).map(toLinear) as Rgb;
  const eyes = (exact ? scleraPixels(rgb, size, pts) : []).sort((a, b) => luma(b, 0) - luma(a, 0));
  const bright = eyes.slice(Math.floor(eyes.length * 0.08), Math.max(1, Math.floor(eyes.length * 0.35)));
  const white: Rgb | null = bright.length >= 6 ? ([0, 1, 2].map((c) => toLinear(bright.reduce((s, v) => s + v[c], 0) / bright.length)) as Rgb) : null;

  // ── Balance des blancs ──
  const gain: Rgb = [1, 1, 1];
  const rg = skin[0] / Math.max(1e-4, skin[1]);
  const bg = skin[2] / Math.max(1e-4, skin[1]);
  gain[0] = clamp(rg, SKIN_RG[0], SKIN_RG[1]) / Math.max(1e-3, rg);
  gain[2] = clamp(bg, SKIN_BG[0], SKIN_BG[1]) / Math.max(1e-3, bg);
  if (white) {
    // le blanc de l'œil devrait être presque neutre : on fait un tiers du chemin, il reflète aussi les paupières
    gain[0] *= clamp(white[1] / Math.max(1e-3, white[0] * gain[0]) / 0.94, 0.7, 1.4) ** 0.35;
    gain[2] *= clamp(white[1] / Math.max(1e-3, white[2] * gain[2]) / 1.06, 0.7, 1.4) ** 0.35;
  }

  // ── Exposition ──
  const frame: number[] = [];
  for (let i = 0; i < size * size; i += 7) if (cover[i] > 0.5) frame.push(luma(rgb, i * 3));
  const high = percentile(frame, 0.98);
  // 1 = l'image entière manque de lumière, 0 = elle a de vraies hautes lumières et ne doit pas être poussée fort
  const dim = smoothstep(0.85, 0.5, high);
  let expo = 1;
  if (white) expo = (toLinear(SCLERA_TARGET) / Math.max(0.004, luma(white, 0))) ** (0.75 + 0.2 * dim);
  else if (high < 0.8) expo = toLinear(0.88) / Math.max(0.01, toLinear(high));
  expo = clamp(expo, 0.72, 1.35 + 7.5 * dim);
  const k = gain.map((g) => g * expo);

  // ── Contraste, autour de la clarté moyenne du visage ──
  const box: number[] = [];
  const convert = (v: number, c: number) => {
    const l = toLinear(v) * k[c];
    // épaule douce : les reflets du front ne brûlent pas
    return toSrgb(l < 0.6 ? l : 0.6 + 0.4 * (1 - Math.exp(-(l - 0.6) / 0.4)));
  };
  for (let i = 0; i < rgb.length; i++) rgb[i] = convert(rgb[i], i % 3);
  for (let y = Math.floor(size * 0.25); y < size * 0.9; y += 3)
    for (let x = Math.floor(size * 0.22); x < size * 0.78; x += 3) if (cover[y * size + x] > 0.5) box.push(luma(rgb, (y * size + x) * 3));
  const [lo, mid, hi] = [percentile(box, 0.04), percentile(box, 0.5), percentile(box, 0.96)];
  const slope = clamp(0.62 / Math.max(0.1, hi - lo), 1, 1.38);
  for (let i = 0; i < rgb.length; i += 3) {
    const l = luma(rgb, i);
    const d = l - mid;
    // le contraste s'éteint vers le noir et le blanc : aucune zone ne bouche ni ne brûle
    const target = clamp(mid + d * (1 + (slope - 1) * (1 - smoothstep(0.25, 0.6, Math.abs(d)))));
    const m = l > 0.004 ? target / l : 1;
    for (let c = 0; c < 3; c++) {
      const v = rgb[i + c] * m;
      rgb[i + c] = clamp(target + (v - target) * 1.05);
    }
  }

  // ── Éclairage de côté : à 40 pixels de haut, une moitié de visage dans le noir ne se lit plus ──
  const cheek = (ids: readonly number[]) => {
    const v = ids.map((i) => patch(rgb, size, pts[i * 3], pts[i * 3 + 1], 0.012)).filter((q): q is Rgb => q !== null);
    return v.length ? v.reduce((s, q) => s + luma(q, 0), 0) / v.length : 0;
  };
  const [cl, cr] = [cheek(SKIN_PATCHES[0]), cheek(SKIN_PATCHES[1])];
  const avg = Math.max(0.02, (cl + cr) / 2);
  const side = [clamp(cl / avg, 0.5, 1.4), clamp(cr / avg, 0.5, 1.4)];
  // on rend à chaque joue près de la moitié de l'écart : le relief reste, la clarté moyenne de la peau ne bouge pas
  const FILL = 0.45;
  const fill = Float32Array.from({ length: size }, (_, x) => {
    const t = smoothstep(0.25, 0.75, x / size);
    return (side[0] + (side[1] - side[0]) * t) ** -FILL;
  });
  for (let i = 0; i < rgb.length; i++) rgb[i] = clamp(rgb[i] * fill[((i / 3) | 0) % size]);

  const after = skinColor(rgb, size, pts);
  return {
    skin: after,
    sclera: scleraColor(exact ? scleraPixels(rgb, size, pts) : []),
    iris: irisColor(rgb, size, exact ? pts : null),
    side: [side[0] ** (1 - FILL), side[1] ** (1 - FILL)],
  };
}

function scleraColor(px: Rgb[]): Rgb {
  const ref: Rgb = [0.86, 0.835, 0.81];
  if (px.length < 6) return ref;
  const s = px.sort((a, b) => luma(b, 0) - luma(a, 0)).slice(0, Math.ceil(px.length * 0.3));
  // on garde un peu de la teinte réelle de l'œil, sans jamais descendre vers un gris sale
  return ref.map((r, c) => r * 0.7 + 0.3 * clamp(s.reduce((t, v) => t + v[c], 0) / s.length, 0.55, 1)) as Rgb;
}

function irisColor(rgb: Float32Array, size: number, pts: Float32Array | null): Rgb {
  const px: Rgb[] = [];
  if (!pts) return DEFAULT_IRIS;
  for (const [ring, iris] of [
    [EYE_R, IRIS_R],
    [EYE_L, IRIS_L],
  ] as const) {
    const poly: Pt[] = ring.map((i) => at(pts, i));
    const c = at(pts, iris[0]);
    const r = irisRadius(pts, iris);
    const n = Math.ceil(r * size);
    for (let j = -n; j <= n; j++)
      for (let i = -n; i <= n; i++) {
        const [x, y] = [c[0] + i / size, c[1] + j / size];
        const d = Math.hypot(i, j) / size / r;
        if (d < 0.45 || d > 0.85 || insideDistance(x, y, poly) < 0.003) continue;
        const k = (clamp(Math.floor(y * size), 0, size - 1) * size + clamp(Math.floor(x * size), 0, size - 1)) * 3;
        px.push([rgb[k], rgb[k + 1], rgb[k + 2]]);
      }
  }
  if (px.length < 8) return DEFAULT_IRIS;
  // la médiane ignore le reflet et les cils ; on éclaircit un peu, un iris d'œil grand ouvert prend la lumière
  const m = [0, 1, 2].map((c) => percentile(px.map((v) => v[c]), 0.55));
  const l = Math.max(0.03, luma(m, 0));
  const lift = clamp(0.27 / l, 0.85, 1.6);
  return m.map((v) => clamp((l + (v - l) * 1.35) * lift)) as Rgb;
}
