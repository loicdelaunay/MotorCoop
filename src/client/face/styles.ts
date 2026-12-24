/** Trois finitions calculées sur l'appareil : Photo, Peint et Pochoir. */
import { EYE_L, EYE_R, LIPS_INNER_LOWER, LIPS_INNER_UPPER, P } from './topology';
import { clamp, lerp, smoothstep, spline, type Pt } from './geometry';
import { along, blur, flow, fromLab, kuwahara, luma, noise, percentile, toLab, type Picture } from './filters';
import { polyline, type Composed } from './compose';
import type { ExpressionId } from './protocol';

export type StyleId = 'photo' | 'paint' | 'stencil';
export const STYLES: readonly StyleId[] = ['paint', 'photo', 'stencil'];

export function stylize(c: Composed, style: StyleId, kind: ExpressionId): Picture {
  if (style === 'photo') return photo(c);
  return style === 'paint' ? paint(c, kind) : stencil(c, kind);
}

// ───────────────────────── Photo ─────────────────────────

/** Accentuation légère : l'image finira à quelques dizaines de pixels, elle doit rester nette. */
function photo(c: Composed): Picture {
  const { size } = c;
  const soft = blur(c.rgb, size, 3, size / 260);
  const rgb = new Float32Array(c.rgb.length);
  for (let i = 0; i < rgb.length; i++) rgb[i] = clamp(c.rgb[i] + (c.rgb[i] - soft[i]) * 0.55);
  return { size, rgb, a: c.a };
}

// ───────────────────────── Traits guidés par les points ─────────────────────────

interface Stroke {
  line: Pt[];
  /** épaisseur au milieu du trait */
  width: number;
  ink: number;
}

/** Les traits qu'un peintre poserait : cils, narines, jonction des lèvres. */
function strokes(c: Composed, kind: ExpressionId): Stroke[] {
  const p = c.points;
  const out: Stroke[] = [];
  for (const ring of [EYE_R, EYE_L]) {
    const outer = ring === EYE_R ? -1 : 1;
    const lid = ring.slice(0, 9).map(p);
    // le trait de cils dépasse un peu vers l'extérieur
    const tip = outer < 0 ? lid[0] : lid[8];
    const wing: Pt = [tip[0] + outer * 0.012, tip[1] - 0.003];
    out.push({ line: spline(outer < 0 ? [wing, ...lid] : [...lid, wing], 4), width: kind === 'neutral' ? 0.0062 : kind === 'effort' ? 0.0044 : 0.0058, ink: kind === 'effort' ? 0.72 : 0.84 });
    out.push({ line: spline([ring[8], ...ring.slice(9), ring[0]].map(p), 4), width: 0.003, ink: kind === 'effort' ? 0.3 : 0.42 });
    if (kind !== 'effort') out.push({ line: spline(lid.map(([x, y], i) => [x, y - 0.012 - 0.01 * Math.sin((Math.PI * i) / 8)] as Pt), 4), width: 0.0036, ink: 0.36 });
  }
  for (const [wing, nostril, side] of [
    [P.wingR, P.nostrilR, -1],
    [P.wingL, P.nostrilL, 1],
  ] as const) {
    const [w, n] = [p(wing), p(nostril)];
    out.push({ line: spline([[w[0] + side * 0.002, w[1] - 0.012], [w[0] + side * 0.003, w[1] + 0.002], [w[0] - side * 0.006, w[1] + 0.013]], 5), width: 0.0036, ink: 0.24 });
    out.push({ line: spline([[n[0] + side * 0.004, n[1] + 0.002], [n[0] - side * 0.01, n[1] - 0.003], [n[0] - side * 0.026, n[1] + 0.003]], 5), width: 0.0058, ink: 0.5 });
  }
  if (kind === 'neutral') {
    const lips = LIPS_INNER_UPPER.map((u, i): Pt => [(p(u)[0] + p(LIPS_INNER_LOWER[i])[0]) / 2, (p(u)[1] + p(LIPS_INNER_LOWER[i])[1]) / 2]);
    // bouche entrouverte sur la photo : pas de trait en travers des dents
    if (p(14)[1] - p(13)[1] < 0.016) out.push({ line: spline(lips, 4), width: 0.0052, ink: 0.62 });
  } else {
    out.push({ line: spline(LIPS_INNER_UPPER.map(p), 4), width: 0.0054, ink: 0.66 });
    out.push({ line: spline(LIPS_INNER_LOWER.map(p), 4), width: 0.0046, ink: 0.52 });
  }
  return out;
}

/** Encre 0..1 par pixel, traits effilés aux deux bouts. */
function inkMap(c: Composed, list: readonly Stroke[]): Float32Array {
  const { size } = c;
  const out = new Float32Array(size * size);
  const px = 1 / size;
  for (const s of list) {
    const xs = s.line.map((q) => q[0]);
    const ys = s.line.map((q) => q[1]);
    const m = s.width + px * 2;
    for (let j = Math.max(0, Math.floor((Math.min(...ys) - m) * size)); j <= Math.min(size - 1, (Math.max(...ys) + m) * size); j++)
      for (let i = Math.max(0, Math.floor((Math.min(...xs) - m) * size)); i <= Math.min(size - 1, (Math.max(...xs) + m) * size); i++) {
        const { d, t } = polyline((i + 0.5) / size, (j + 0.5) / size, s.line);
        const w = s.width * (0.28 + 0.72 * Math.sin(Math.PI * clamp(t)) ** 0.8);
        const k = j * size + i;
        out[k] = Math.max(out[k], s.ink * smoothstep(w + px, w - px, d));
      }
  }
  return out;
}

// ───────────────────────── Peint ─────────────────────────

/**
 * Rendu peint, dans l'esprit des décors du jeu : aplats qui respectent les contours, touches orientées,
 * clartés réduites à quelques paliers, ombres un peu froides et lumières un peu chaudes.
 * La teinte de la peau n'est pas remplacée : on ne touche qu'aux paliers de clarté et à la saturation.
 */
function paint(c: Composed, kind: ExpressionId): Picture {
  const { size } = c;
  const u = size / 384;
  // lignes fines repérées avant de lisser : cheveux, barbe, plis
  const fine = blur(c.rgb, size, 3, 1.1 * u);
  const wide = blur(c.rgb, size, 3, 3.2 * u);
  let pic: Picture = { size, rgb: kuwahara(c, Math.round(5 * u), 420), a: c.a };
  const dir = flow(pic.rgb, size, 4.5 * u);
  pic = { ...pic, rgb: along(pic, dir, Math.round(6 * u)) };
  const ink = inkMap(c, strokes(c, kind));
  const rgb = new Float32Array(size * size * 3);
  const lab = [0, 0, 0];
  const LEVELS = 9;
  for (let i = 0; i < size * size; i++) {
    if (c.a[i] <= 0.004) continue;
    toLab(pic.rgb[i * 3], pic.rgb[i * 3 + 1], pic.rgb[i * 3 + 2], lab);
    let [L, A, B] = lab;
    // paliers adoucis : on voit la touche, pas une marche d'escalier
    const q = L * LEVELS;
    const f = q - Math.floor(q);
    const step = (Math.floor(q) + smoothstep(0.28, 0.72, f)) / LEVELS;
    L = lerp(L, step, 0.72);
    A *= 1.1;
    B *= 1.05;
    const shadow = smoothstep(0.52, 0.2, L);
    const glow = smoothstep(0.62, 0.92, L);
    A += -0.007 * shadow + 0.001 * glow;
    B += -0.014 * shadow + 0.005 * glow;
    // poil du pinceau : bruit étiré dans le sens de la touche
    const x = i % size;
    const y = (i / size) | 0;
    const [tx, ty] = [dir[i * 2], dir[i * 2 + 1]];
    const bristle = noise((x * tx + y * ty) / (13 * u) + 50, (-x * ty + y * tx) / (1.7 * u) + 50, 9) - 0.5;
    L += bristle * 0.022 * smoothstep(0.1, 0.4, L);
    // traits fins relevés dans la photo : seulement les creux, jamais les reflets
    const line = clamp((luma(wide, i * 3) - luma(fine, i * 3) - 0.018) * 7, 0, 0.55);
    const k = Math.max(ink[i], line);
    L *= 1 - k * 0.72;
    A *= 1 - k * 0.45;
    B *= 1 - k * 0.55;
    fromLab(L, A, B, rgb, i * 3);
  }
  return { size, rgb, a: c.a };
}

// ───────────────────────── Pochoir ─────────────────────────

/** Encre, teinte moyenne et papier : hors du jaune et du bleu, réservés aux joueurs. */
export const STENCIL_INKS = [
  [0x1a, 0x26, 0x2d],
  [0xb4, 0x5c, 0x3a],
  [0xec, 0xe2, 0xcd],
] as const;

/**
 * Affiche en trois tons. Les seuils viennent du visage lui-même (percentiles), donc une peau foncée
 * et une peau claire donnent toutes deux une affiche lisible, avec autant de noir et de blanc.
 */
function stencil(c: Composed, kind: ExpressionId): Picture {
  const { size } = c;
  const u = size / 384;
  const flat = blur(kuwahara(c, Math.round(5 * u), 300), size, 3, 2.1 * u);
  const L = new Float32Array(size * size);
  const weight = new Float32Array(size * size * 2);
  for (let i = 0; i < L.length; i++) {
    L[i] = luma(flat, i * 3);
    weight[i * 2] = L[i] * c.a[i];
    weight[i * 2 + 1] = c.a[i];
  }
  // éclairage retiré en partie : sinon un côté entier du visage part au noir
  const around = blur(weight, size, 2, 34 * u);
  const values: number[] = [];
  for (let i = 0; i < L.length; i++) {
    const m = around[i * 2 + 1] > 0.02 ? around[i * 2] / around[i * 2 + 1] : L[i];
    L[i] = L[i] - 0.55 * m;
    if (c.a[i] > 0.9 && c.tone[i] < 0) values.push(L[i]);
  }
  const lo = percentile(values, 0.3);
  const hi = percentile(values, 0.66);
  const soft = Math.max(0.006, (hi - lo) * 0.1);
  const ink = inkMap(c, strokes(c, kind));
  const rgb = new Float32Array(size * size * 3);
  const tones = STENCIL_INKS.map((t) => t.map((v) => v / 255));
  for (let i = 0; i < L.length; i++) {
    if (c.a[i] <= 0.004) continue;
    const x = i % size;
    const y = (i / size) | 0;
    // bavures : le bord d'un pochoir n'est jamais parfaitement net
    const fuzz = (noise(x / (2.2 * u), y / (2.2 * u), 4) - 0.5) * (hi - lo) * 0.07;
    let a = smoothstep(lo - soft, lo + soft, L[i] + fuzz);
    let b = smoothstep(hi - soft, hi + soft, L[i] + fuzz);
    if (c.tone[i] >= 0) {
      a = c.tone[i] > 0.2 ? 1 : 0;
      b = c.tone[i] > 0.7 ? 1 : 0;
    }
    const k = smoothstep(0.3, 0.5, ink[i]);
    a *= 1 - k;
    b *= 1 - k;
    // grain de bombe de peinture
    const spray = 1 + (noise(x / (1.3 * u) + 9, y / (1.3 * u) + 9, 8) - 0.5) * 0.09;
    for (let n = 0; n < 3; n++) rgb[i * 3 + n] = clamp(lerp(lerp(tones[0][n], tones[1][n], a), tones[2][n], b) * spray);
  }
  return { size, rgb, a: c.a };
}
