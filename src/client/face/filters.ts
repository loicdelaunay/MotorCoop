/** Filtres d'image sur tableaux flottants. Couleurs sRGB 0..1 entrelacées (rgb), alpha à part. */
import { clamp } from './geometry';

/** Image carrée de travail. */
export interface Picture {
  size: number;
  /** 3 valeurs par pixel */
  rgb: Float32Array;
  a: Float32Array;
}

export const LUMA = [0.2126, 0.7152, 0.0722] as const;
export const luma = (rgb: ArrayLike<number>, i: number): number => rgb[i] * LUMA[0] + rgb[i + 1] * LUMA[1] + rgb[i + 2] * LUMA[2];

/** Lecture bilinéaire d'un canal parmi n, coordonnées en pixels. */
export function sample(src: ArrayLike<number>, size: number, n: number, c: number, x: number, y: number): number {
  const px = clamp(x, 0, size - 1.001);
  const py = clamp(y, 0, size - 1.001);
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const fx = px - x0;
  const fy = py - y0;
  const i = (y0 * size + x0) * n + c;
  const j = i + size * n;
  return (src[i] * (1 - fx) + src[i + n] * fx) * (1 - fy) + (src[j] * (1 - fx) + src[j + n] * fx) * fy;
}

/** Flou gaussien d'un tableau à n canaux. Au-delà de 5 pixels, trois moyennes glissantes suffisent. */
export function blur(src: Float32Array, size: number, n: number, sigma: number): Float32Array {
  if (sigma > 5) {
    const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
    let v = src;
    for (let k = 0; k < 3; k++) v = boxBlur(boxBlur(v, size, n, r, n, size * n), size, n, r, size * n, n);
    return v;
  }
  const r = Math.max(1, Math.ceil(sigma * 2.6));
  const k = new Float32Array(r * 2 + 1);
  let t = 0;
  for (let i = -r; i <= r; i++) t += k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= t;
  const pass = (from: Float32Array, stepOf: 'x' | 'y') => {
    const out = new Float32Array(from.length);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const o = (y * size + x) * n;
        for (let i = -r; i <= r; i++) {
          const q = stepOf === 'x' ? (y * size + Math.min(size - 1, Math.max(0, x + i))) * n : (Math.min(size - 1, Math.max(0, y + i)) * size + x) * n;
          const w = k[i + r];
          for (let c = 0; c < n; c++) out[o + c] += from[q + c] * w;
        }
      }
    return out;
  };
  return pass(pass(src, 'x'), 'y');
}

/** Moyenne glissante de rayon r ; step = pas entre deux pixels de la ligne, jump = pas entre deux lignes. */
function boxBlur(src: Float32Array, size: number, n: number, r: number, step: number, jump: number): Float32Array {
  const out = new Float32Array(src.length);
  const w = 1 / (r * 2 + 1);
  for (let l = 0; l < size; l++)
    for (let c = 0; c < n; c++) {
      const o = l * jump + c;
      const get = (i: number) => src[o + Math.min(size - 1, Math.max(0, i)) * step];
      let s = 0;
      for (let i = -r; i <= r; i++) s += get(i);
      for (let i = 0; i < size; i++) {
        out[o + i * step] = s * w;
        s += get(i + r + 1) - get(i - r);
      }
    }
  return out;
}

/** Étend les couleurs de l'intérieur vers l'extérieur du masque : le fond de la photo ne bave pas sur le bord. */
export function bleed(rgb: Float32Array, inside: Float32Array, size: number, sigma: number): Float32Array {
  const pre = new Float32Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const w = inside[i];
    pre[i * 4] = rgb[i * 3] * w;
    pre[i * 4 + 1] = rgb[i * 3 + 1] * w;
    pre[i * 4 + 2] = rgb[i * 3 + 2] * w;
    pre[i * 4 + 3] = w;
  }
  const soft = blur(pre, size, 4, sigma);
  const out = rgb.slice();
  for (let i = 0; i < size * size; i++) {
    const w = soft[i * 4 + 3];
    if (inside[i] >= 1 || w < 1e-4) continue;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = rgb[i * 3 + c] * inside[i] + (soft[i * 4 + c] / w) * (1 - inside[i]);
  }
  return out;
}

const SECTORS = 8;
/**
 * Filtre de Kuwahara généralisé : chaque pixel prend la moyenne des secteurs les plus uniformes autour de lui.
 * Il aplatit la peau en touches de couleur sans jamais baver par-dessus un contour.
 */
export function kuwahara(p: Picture, radius: number, sharp: number): Float32Array {
  const { size, rgb, a } = p;
  // poids précalculés : chaque voisin appartient à un ou deux secteurs, avec un raccord doux entre eux
  const off: number[] = [];
  const sec: number[] = [];
  const wgt: number[] = [];
  const sig = radius * 0.5;
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > radius + 0.3) continue;
      const g = Math.exp((-d * d) / (2 * sig * sig));
      if (d < 0.5) {
        for (let s = 0; s < SECTORS; s++) off.push(0), sec.push(s), wgt.push(g / SECTORS);
        continue;
      }
      const ang = ((Math.atan2(dy, dx) / (Math.PI * 2)) * SECTORS + SECTORS) % SECTORS;
      const s0 = Math.floor(ang);
      const f = ang - s0;
      off.push(dy * size + dx, dy * size + dx);
      sec.push(s0 % SECTORS, (s0 + 1) % SECTORS);
      wgt.push(g * (1 - f), g * f);
    }
  const n = off.length;
  const O = Int32Array.from(off);
  const S = Uint8Array.from(sec);
  const W = Float32Array.from(wgt);
  const lum = new Float32Array(size * size);
  for (let i = 0; i < lum.length; i++) lum[i] = luma(rgb, i * 3);
  const out = rgb.slice();
  const acc = new Float32Array(SECTORS * 6);
  for (let y = radius; y < size - radius; y++)
    for (let x = radius; x < size - radius; x++) {
      const i = y * size + x;
      if (a[i] <= 0.004) continue;
      acc.fill(0);
      for (let k = 0; k < n; k++) {
        const j = i + O[k];
        const w = W[k] * a[j];
        if (w === 0) continue;
        const s = S[k] * 6;
        const l = lum[j];
        acc[s] += rgb[j * 3] * w;
        acc[s + 1] += rgb[j * 3 + 1] * w;
        acc[s + 2] += rgb[j * 3 + 2] * w;
        acc[s + 3] += l * w;
        acc[s + 4] += l * l * w;
        acc[s + 5] += w;
      }
      let r = 0;
      let g = 0;
      let b = 0;
      let t = 0;
      for (let s = 0; s < SECTORS * 6; s += 6) {
        const w = acc[s + 5];
        if (w < 1e-5) continue;
        const m = acc[s + 3] / w;
        const v = Math.max(0, acc[s + 4] / w - m * m);
        // plus un secteur est uniforme, plus il pèse
        const q = 1 / (1 + v * sharp);
        const k = q * q * q * q;
        r += (acc[s] / w) * k;
        g += (acc[s + 1] / w) * k;
        b += (acc[s + 2] / w) * k;
        t += k;
      }
      if (t > 0) {
        out[i * 3] = r / t;
        out[i * 3 + 1] = g / t;
        out[i * 3 + 2] = b / t;
      }
    }
  return out;
}

/** Direction des traits de pinceau : la tangente aux contours, lissée (tenseur de structure). */
export function flow(rgb: Float32Array, size: number, sigma: number): Float32Array {
  const lum = new Float32Array(size * size);
  for (let i = 0; i < lum.length; i++) lum[i] = luma(rgb, i * 3);
  const t = new Float32Array(size * size * 3);
  for (let y = 1; y < size - 1; y++)
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x;
      const gx = lum[i + 1 - size] + 2 * lum[i + 1] + lum[i + 1 + size] - lum[i - 1 - size] - 2 * lum[i - 1] - lum[i - 1 + size];
      const gy = lum[i + size - 1] + 2 * lum[i + size] + lum[i + size + 1] - lum[i - size - 1] - 2 * lum[i - size] - lum[i - size + 1];
      t[i * 3] = gx * gx;
      t[i * 3 + 1] = gx * gy;
      t[i * 3 + 2] = gy * gy;
    }
  const s = blur(t, size, 3, sigma);
  const out = new Float32Array(size * size * 2);
  for (let i = 0; i < size * size; i++) {
    const [e, f, g] = [s[i * 3], s[i * 3 + 1], s[i * 3 + 2]];
    // angle du gradient principal ; la tangente est à 90°
    const ang = 0.5 * Math.atan2(2 * f, e - g) + Math.PI / 2;
    out[i * 2] = Math.cos(ang);
    out[i * 2 + 1] = Math.sin(ang);
  }
  return out;
}

/** Lisse le long des traits : donne le filé du pinceau. */
export function along(p: Picture, dir: Float32Array, length: number): Float32Array {
  const { size, rgb, a } = p;
  const out = rgb.slice();
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (a[i] <= 0.004) continue;
      let r = rgb[i * 3];
      let g = rgb[i * 3 + 1];
      let b = rgb[i * 3 + 2];
      let t = 1;
      for (const sgn of [1, -1]) {
        let px = x;
        let py = y;
        let dx = dir[i * 2] * sgn;
        let dy = dir[i * 2 + 1] * sgn;
        for (let k = 1; k <= length; k++) {
          px += dx;
          py += dy;
          const qx = Math.round(px);
          const qy = Math.round(py);
          if (qx < 0 || qy < 0 || qx >= size || qy >= size) break;
          const j = qy * size + qx;
          if (a[j] < 0.5) break;
          const w = 1 - k / (length + 1);
          r += rgb[j * 3] * w;
          g += rgb[j * 3 + 1] * w;
          b += rgb[j * 3 + 2] * w;
          t += w;
          // la direction n'a pas de sens propre : on garde celui dans lequel on avance
          const s = dir[j * 2] * dx + dir[j * 2 + 1] * dy < 0 ? -1 : 1;
          dx = dir[j * 2] * s;
          dy = dir[j * 2 + 1] * s;
        }
      }
      out[i * 3] = r / t;
      out[i * 3 + 1] = g / t;
      out[i * 3 + 2] = b / t;
    }
  return out;
}

// ───────────────────────── Couleurs ─────────────────────────

export const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
export const toSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/** sRGB → OKLab : espace où une même quantité change la même chose sur une peau claire ou foncée. */
export function toLab(r: number, g: number, b: number, out: Float32Array | number[], o = 0): void {
  const [R, G, B] = [toLinear(clamp(r)), toLinear(clamp(g)), toLinear(clamp(b))];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  out[o] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[o + 1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[o + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}
export function fromLab(L: number, A: number, B: number, out: Float32Array | number[], o = 0): void {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  out[o] = toSrgb(clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s));
  out[o + 1] = toSrgb(clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s));
  out[o + 2] = toSrgb(clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s));
}

/** Percentile p (0..1) d'une liste de valeurs ; 0 si la liste est vide. */
export function percentile(v: number[], p: number): number {
  if (v.length === 0) return 0;
  const s = Float32Array.from(v).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
}

/** Bruit de valeur lissé, répétable : grain de toile et de peinture. */
export function noise(x: number, y: number, seed: number): number {
  const h = (a: number, b: number) => {
    let v = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 1274126177)) | 0;
    v = Math.imul(v ^ (v >>> 13), 1103515245);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}
