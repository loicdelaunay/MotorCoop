import { BUILTIN_FACES, type FaceSet } from '@shared/cosmetics';
import { clipped, css, disc, glow, grad, inner, line, lit, luma, mix, rng, shape, type Ctx, type Pt } from './bike/paint';

/**
 * Visages dessinés par le jeu, pour ceux qui ne veulent pas de webcam.
 * Même cadrage que FaceSet : yeux à 0,42 de la hauteur, menton à 0,93, centre à 0,5.
 * Repère de dessin : unité = côté de l'image, origine entre les yeux, y vers le haut (menton vers -0,51).
 * Dessinés de face : c'est la tête du pilote qui les tourne de trois quarts, comme une photo.
 */
const SIZE = 384;

type Mood = keyof FaceSet;
type Hair = (c: Ctx, f: Character, layer: 'back' | 'front') => void;
interface Character {
  skin: number;
  blush: number;
  lip: number;
  iris: number;
  hair: number;
  /** demi-largeurs : pommettes, mâchoire, menton */
  cheek: number;
  jaw: number;
  chin: number;
  eye: number;
  /** abaissement de la paupière au repos : regard fatigué, malicieux… */
  lid: number;
  lashes: number;
  brow: { w: number; tilt: number; color: number; mono?: boolean };
  nose: { w: number; h: number; red?: number };
  mouth: number;
  /** coin de bouche relevé d'un seul côté */
  smirk: number;
  age: number;
  style: Hair;
  extra?: (c: Ctx, f: Character, mood: Mood, m: Mouth) => void;
  teeth?: 'gap' | 'gold' | 'missing';
  seed: number;
}
interface Mouth {
  y: number;
  w: number;
  open: number;
}

const strands = (c: Ctx, r: () => number, color: number, n: number, f: (i: number, k: number) => readonly Pt[], w = 0.006) => {
  c.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    c.strokeStyle = css(lit(color, (r() - 0.45) * 0.55), 0.9);
    c.lineWidth = w * (0.6 + r() * 0.8);
    c.stroke(line(f(i, i / (n - 1 || 1)), 1));
  }
};
const mass = (c: Ctx, pts: readonly Pt[], color: number, r = 0.2) => {
  const s = shape(pts, r);
  c.fillStyle = grad(c, 0, s.y1, 0, s.y0, [[0, css(lit(color, 0.16))], [0.5, css(color)], [1, css(lit(color, -0.4))]]);
  c.fill(s.path);
  inner(c, s, 'rgba(255,246,228,0.25)', 0.006, -0.012, 0.02);
  inner(c, s, 'rgba(5,6,12,0.5)', -0.004, 0.014, 0.03);
  return s;
};

// ───────────────────────── tête ─────────────────────────
function skull(f: Character, drop: number) {
  const { cheek: k, jaw: j, chin: h } = f;
  return shape([
    [0, 0.375], [-0.2, 0.36], [-0.325, 0.2], [-k, 0.0], [-k * 0.99, -0.17], [-j, -0.36 - drop * 0.6], [-h, -0.515 - drop], [0, -0.525 - drop],
    [h, -0.515 - drop], [j, -0.36 - drop * 0.6], [k * 0.99, -0.17], [k, 0.0], [0.325, 0.2], [0.2, 0.36],
  ], 1);
}
function head(c: Ctx, f: Character, mood: Mood, drop: number): void {
  const dark = lit(mix(f.skin, 0x6a2418, 0.25), -0.35);
  for (const s of [-1, 1]) {
    const e = shape([[s * 0.29, 0.05], [s * 0.36, 0.06], [s * 0.385, -0.02], [s * 0.355, -0.12], [s * 0.3, -0.13]], 0.06);
    c.fillStyle = css(mix(f.skin, f.blush, 0.3));
    c.fill(e.path);
    inner(c, e, css(dark, 0.8), 0, 0, 0.03);
  }
  const s = skull(f, drop);
  const hot = mood === 'effort' ? 0.28 : mood === 'scream' ? 0.12 : 0;
  const skin = mix(f.skin, f.blush, hot);
  c.fillStyle = css(skin);
  c.fill(s.path);
  clipped(c, s, () => {
    glow(c, -0.12, 0.18, 0.42, lit(skin, 0.7), 0.42);
    // creux des tempes, des joues et sous les pommettes
    glow(c, 0.36, -0.05, 0.3, dark, 0.62);
    glow(c, -0.38, -0.12, 0.2, dark, 0.45);
    glow(c, 0.2, -0.45, 0.24, dark, 0.5);
    glow(c, -0.27, -0.42, 0.18, dark, 0.35);
    for (const q of [-1, 1]) {
      glow(c, q * 0.2, -0.15, 0.13, f.blush, 0.55 + hot);
      glow(c, q * 0.135, 0.01, 0.115, dark, 0.38);
      glow(c, q * 0.19, -0.105, 0.075, lit(skin, 0.8), 0.32);
    }
    glow(c, 0, -0.47 - drop, 0.09, lit(skin, 0.7), 0.35);
    // grain de peau
    const r = rng(f.seed);
    for (let i = 0; i < 420; i++) {
      c.fillStyle = r() < 0.5 ? css(lit(skin, 0.4), 0.1) : css(dark, 0.1);
      c.fillRect(r() * 0.8 - 0.4, r() - 0.6, 0.005, 0.005);
    }
  });
  inner(c, s, css(dark, 0.9), -0.012, 0.018, 0.05);
  inner(c, s, css(lit(skin, 0.75), 0.4), 0.008, -0.01, 0.025);
  c.strokeStyle = css(lit(dark, -0.45), 0.75);
  c.lineWidth = 0.008;
  c.stroke(s.path);
}

// ───────────────────────── yeux ─────────────────────────
function eyes(c: Ctx, f: Character, mood: Mood): void {
  const dark = lit(mix(f.skin, 0x5a1c14, 0.3), -0.5);
  const lidSkin = mix(f.skin, dark, 0.22);
  for (const s of [-1, 1]) {
    const x = s * 0.137;
    // un œil un peu plus fermé que l'autre : la grimace a l'air vivante
    const uneven = s > 0 ? 1 : 0.88;
    const w = f.eye * (mood === 'scream' ? 1.12 : 1);
    const up = f.eye * (mood === 'scream' ? 1.08 : mood === 'effort' ? 0.4 * uneven : 0.8 * (1 - f.lid) * uneven);
    const down = f.eye * (mood === 'scream' ? 0.88 : mood === 'effort' ? 0.2 : 0.56);
    const ball = shape([[x - w, -0.004 + s * 0.004], [x - w * 0.55, up], [x + w * 0.5, up], [x + w, 0.0 - s * 0.004], [x + w * 0.5, -down], [x - w * 0.55, -down]], 1);
    c.fillStyle = '#f7f3ea';
    c.fill(ball.path);
    clipped(c, ball, () => {
      const look = 0.01;
      const r = f.eye * (mood === 'scream' ? 0.42 : 0.55);
      const iris = disc(x + look, (up - down) * 0.28, r);
      const g = c.createRadialGradient(iris.x0 + r, iris.y0 + r, r * 0.2, iris.x0 + r, iris.y0 + r, r);
      g.addColorStop(0, css(lit(f.iris, 0.35)));
      g.addColorStop(0.7, css(f.iris));
      g.addColorStop(1, css(lit(f.iris, -0.8)));
      c.fillStyle = g;
      c.fill(iris.path);
      c.fillStyle = '#0b0c10';
      c.fill(disc(iris.x0 + r, iris.y0 + r, r * (mood === 'scream' ? 0.36 : 0.52)).path);
      c.fillStyle = '#ffffff';
      c.fill(disc(iris.x0 + r * 0.62, iris.y0 + r * 1.42, r * 0.24).path);
      c.fill(disc(iris.x0 + r * 1.4, iris.y0 + r * 0.62, r * 0.1).path);
      if (mood === 'scream')
        for (const [a, b] of [[-1, 0.3], [-0.95, -0.35], [1, 0.25], [0.96, -0.3]]) {
          // petites veines : la panique
          c.strokeStyle = 'rgba(190,50,40,0.45)';
          c.lineWidth = 0.004;
          c.stroke(line([[x + a * w, b * 0.02], [x + a * w * 0.7, b * 0.05]]));
        }
    });
    inner(c, ball, 'rgba(40,20,20,0.6)', 0, -0.014, 0.018);
    // paupière supérieure et pli
    c.lineCap = 'round';
    c.strokeStyle = css(lit(dark, -0.6));
    c.lineWidth = 0.013 + f.lashes * 0.006;
    c.stroke(line([[x - w, -0.004], [x - w * 0.55, up], [x + w * 0.5, up], [x + w, 0]], 1));
    c.lineWidth = 0.0055;
    c.strokeStyle = css(dark, 0.7);
    c.stroke(line([[x - w, -0.004], [x - w * 0.55, -down], [x + w * 0.5, -down], [x + w, 0]], 1));
    c.lineWidth = 0.008;
    c.strokeStyle = css(lidSkin);
    c.stroke(line([[x - w * 0.95, 0.018], [x - w * 0.5, up + 0.022], [x + w * 0.5, up + 0.022], [x + w * 0.98, 0.02]], 1));
    if (f.lashes > 0) {
      c.strokeStyle = '#120d10';
      c.lineWidth = 0.007;
      for (let i = 0; i < 4; i++) c.stroke(line([[x + s * w * (0.45 + i * 0.17), up * (0.62 - i * 0.17)], [x + s * w * (0.62 + i * 0.24), up * (0.62 - i * 0.1) + 0.028]]));
    }
    // cernes et pattes d'oie avec l'âge ou l'effort
    const lines = f.age + (mood === 'effort' ? 0.6 : 0);
    if (lines > 0.3) {
      c.strokeStyle = css(dark, 0.5 * Math.min(1, lines));
      c.lineWidth = 0.007;
      c.stroke(line([[x - w * 0.8, -down - 0.022], [x, -down - 0.045], [x + w * 0.8, -down - 0.02]], 1));
      for (const k of [-1, 0, 1]) c.stroke(line([[x + s * w * 1.1, k * 0.012], [x + s * w * 1.45, k * 0.034]]));
    }
    // sourcil
    const lift = mood === 'scream' ? 0.045 : mood === 'effort' ? -0.026 : 0;
    const tilt = mood === 'effort' ? -0.05 : mood === 'scream' ? 0.03 : f.brow.tilt;
    const y0 = 0.098 + lift, b = f.brow.w;
    const ix = f.brow.mono ? 0.0 : 0.05;
    const brow = shape([[s * ix, y0 + tilt - b * 0.4], [s * 0.12, y0 + tilt * 0.2 + b * 0.1], [s * 0.235, y0 - 0.02 - tilt * 0.4], [s * 0.225, y0 + 0.004 - tilt * 0.4], [s * 0.12, y0 + tilt * 0.2 + b], [s * ix, y0 + tilt + b * 0.55]], 0.04);
    c.fillStyle = css(f.brow.color, 0.92);
    c.fill(brow.path);
    const r = rng(f.seed + s + 7);
    clipped(c, { ...brow, path: shape([[s * (ix - 0.02), y0 - 0.1], [s * 0.26, y0 - 0.1], [s * 0.26, y0 + 0.12], [s * (ix - 0.02), y0 + 0.12]], 0).path }, () =>
      strands(c, r, f.brow.color, 18, (i, k) => {
        const px = s * (ix + k * 0.17), py = y0 + tilt * (1 - k * 1.4) + b * 0.1 - k * k * 0.012;
        return [[px, py - b * 0.3], [px + s * 0.016, py + b * (0.7 + r() * 0.5)]];
      }, 0.0065),
    );
  }
}

// ───────────────────────── nez et bouche ─────────────────────────
function nose(c: Ctx, f: Character, mood: Mood): void {
  const { w, h } = f.nose;
  const tint = mix(f.skin, f.nose.red ? 0xc8452f : f.blush, f.nose.red ?? 0.22);
  const dark = lit(mix(f.skin, 0x5a1c14, 0.35), -0.45);
  glow(c, 0.045, -h * 0.55, 0.08, dark, 0.45);
  c.lineCap = 'round';
  c.strokeStyle = css(dark, 0.35);
  c.lineWidth = 0.02;
  c.stroke(line([[0.045, 0.02], [0.03, -h * 0.5], [w * 0.8, -h * 0.9]], 1));
  const tip = shape([[-w * 0.42, -h * 0.55], [w * 0.42, -h * 0.55], [w * 0.95, -h * 0.86], [w * 0.82, -h * 1.12], [w * 0.3, -h * 1.17], [-w * 0.3, -h * 1.17], [-w * 0.82, -h * 1.12], [-w * 0.95, -h * 0.86]], 0.06);
  const g = c.createRadialGradient(-w * 0.2, -h * 0.82, 0, 0, -h * 0.9, w * 1.15);
  g.addColorStop(0, css(lit(tint, 0.35)));
  g.addColorStop(0.55, css(tint));
  g.addColorStop(0.85, css(mix(tint, dark, 0.5)));
  g.addColorStop(1, css(dark, 0));
  c.fillStyle = g;
  c.fill(tip.path);
  c.fillStyle = css(lit(dark, -0.55), 0.95);
  const flare = mood === 'neutral' ? 1 : 1.35;
  for (const s of [-1, 1]) c.fill(disc(s * w * 0.42, -h * 1.07, w * 0.19 * flare, h * 0.055 * flare).path);
  c.strokeStyle = css(dark, 0.75);
  c.lineWidth = 0.008;
  for (const s of [-1, 1]) c.stroke(line([[s * w * 0.72, -h * 0.76], [s * w * 1.0, -h * 0.93], [s * w * 0.72, -h * 1.1]], 1));
  // arête brillante
  c.strokeStyle = css(lit(f.skin, 0.8), 0.5);
  c.lineWidth = 0.016;
  c.stroke(line([[-0.012, 0.0], [-0.014, -h * 0.55]]));
  c.fillStyle = 'rgba(255,255,255,0.6)';
  c.fill(disc(-w * 0.2, -h * 0.79, w * 0.17, w * 0.12).path);
  if (mood === 'effort') {
    c.strokeStyle = css(dark, 0.6);
    c.lineWidth = 0.007;
    for (const k of [0, 1, 2]) c.stroke(line([[-0.032, -0.006 - k * 0.02], [0, -0.016 - k * 0.02], [0.032, -0.006 - k * 0.02]], 1));
  }
}
function teeth(c: Ctx, f: Character, x: number, y: number, w: number, h: number, n: number, upper: boolean): void {
  const r = rng(f.seed + (upper ? 3 : 4));
  for (let i = 0; i < n; i++) {
    const tw = w / n;
    const px = x - w / 2 + i * tw;
    const mid = i === Math.floor(n / 2);
    if (upper && f.teeth === 'missing' && i === Math.floor(n / 2) - 1) continue;
    const gap = upper && f.teeth === 'gap' && (mid || i === Math.floor(n / 2) - 1) ? tw * 0.16 : 0;
    const gold = upper && f.teeth === 'gold' && i === Math.floor(n / 2) + 1;
    const k = 0.86 + r() * 0.14;
    const s = shape([[px + tw * 0.04 + (mid ? gap : 0), y], [px + tw * 0.96 - (mid ? 0 : gap), y], [px + tw * 0.92 - (mid ? 0 : gap), y - h * k], [px + tw * 0.08 + (mid ? gap : 0), y - h * k]], 0.007);
    c.fillStyle = gold ? '#e2b13c' : grad(c, 0, y, 0, y - h, [[0, '#e6dcc8'], [0.4, '#fffdf4'], [1, '#efe7d6']]);
    c.fill(s.path);
    c.strokeStyle = 'rgba(60,30,24,0.5)';
    c.lineWidth = 0.004;
    c.stroke(s.path);
  }
}
function mouth(c: Ctx, f: Character, mood: Mood, drop: number): Mouth {
  const w = f.mouth;
  const dark = lit(mix(f.skin, 0x5a1c14, 0.35), -0.5);
  c.lineCap = 'round';
  if (mood === 'neutral') {
    const y = -0.315, k = f.smirk;
    const L: Pt = [-w, y + k * 0.25, 0], R: Pt = [w, y + k, 0];
    const top = shape([L, [-w * 0.42, y + 0.034], [-w * 0.1, y + 0.05], [0, y + 0.036], [w * 0.1, y + 0.052 + k * 0.2], [w * 0.45, y + 0.038 + k * 0.5], R, [w * 0.4, y - 0.004 + k * 0.4], [0, y - 0.01], [-w * 0.4, y - 0.006]], 0.03);
    const low = shape([L, [-w * 0.4, y - 0.004], [0, y - 0.008], [w * 0.4, y - 0.002 + k * 0.4], R, [w * 0.45, y - 0.052 + k * 0.3], [0, y - 0.072], [-w * 0.45, y - 0.056]], 0.05);
    c.fillStyle = css(lit(f.lip, -0.22));
    c.fill(top.path);
    c.fillStyle = css(f.lip);
    c.fill(low.path);
    inner(c, low, css(lit(f.lip, 0.8), 0.5), 0, -0.012, 0.014);
    inner(c, low, css(lit(f.lip, -0.7), 0.5), 0, 0.014, 0.02);
    c.strokeStyle = css(lit(f.lip, -0.8), 0.95);
    c.lineWidth = 0.009;
    c.stroke(line([L, [-w * 0.4, y - 0.008], [0, y - 0.004], [w * 0.45, y - 0.004 + k * 0.4], R], 0.1));
    // fossettes
    c.strokeStyle = css(dark, 0.6);
    c.lineWidth = 0.008;
    c.stroke(line([[w * 1.06, y + k + 0.022], [w * 1.16, y + k - 0.004], [w * 1.08, y + k - 0.03]], 1));
    c.stroke(line([[-w * 1.05, y + 0.016], [-w * 1.12, y - 0.004], [-w * 1.06, y - 0.022]], 1));
    glow(c, 0, y - 0.1, 0.07, dark, 0.34);
    if (f.age > 0.4) folds(c, f, dark, y, w, 0.55 * f.age);
    return { y, w, open: 0 };
  }
  if (mood === 'effort') {
    const y = -0.31, W = w * 1.34, h = 0.062;
    folds(c, f, dark, y, W, 0.75);
    const lips = shape([[-W - 0.02, y + 0.012], [-W * 0.6, y + h + 0.02], [0, y + h + 0.006], [W * 0.6, y + h + 0.026], [W + 0.025, y + 0.026], [W * 0.7, y - h - 0.018], [0, y - h - 0.03], [-W * 0.7, y - h - 0.022]], 0.05);
    c.fillStyle = css(f.lip);
    c.fill(lips.path);
    inner(c, lips, css(lit(f.lip, -0.7), 0.6), 0, 0.012, 0.02);
    const hole = shape([[-W, y + 0.012], [-W * 0.6, y + h], [0, y + h - 0.012], [W * 0.6, y + h + 0.006], [W, y + 0.024], [W * 0.68, y - h], [0, y - h - 0.004], [-W * 0.68, y - h - 0.002]], 0.04);
    c.fillStyle = '#3a0f10';
    c.fill(hole.path);
    clipped(c, hole, () => {
      teeth(c, f, 0, y + h + 0.012, W * 2.05, h + 0.012, 9, true);
      teeth(c, f, 0, y + 0.0, W * 1.9, h + 0.02, 9, false);
      c.strokeStyle = 'rgba(50,16,14,0.85)';
      c.lineWidth = 0.007;
      c.stroke(line([[-W, y + 0.002], [0, y - 0.004], [W, y + 0.008]], 0.05));
    });
    inner(c, hole, 'rgba(30,6,6,0.75)', 0, -0.01, 0.022);
    glow(c, 0, y - h - 0.05, 0.07, dark, 0.4);
    return { y, w: W, open: 0.3 };
  }
  const y = -0.335 - drop * 0.35, W = w * 1.2, up = 0.115, down = 0.135 + drop * 0.5;
  folds(c, f, dark, y + 0.03, W, 0.6);
  const lips = shape([[-W, y + 0.05], [-W * 0.55, y + up + 0.022], [0, y + up + 0.01], [W * 0.55, y + up + 0.022], [W, y + 0.05], [W * 0.98, y - 0.06], [W * 0.5, y - down - 0.022], [-W * 0.5, y - down - 0.022], [-W * 0.98, y - 0.06]], 0.12);
  c.fillStyle = css(f.lip);
  c.fill(lips.path);
  inner(c, lips, css(lit(f.lip, 0.7), 0.45), 0, -0.008, 0.012);
  const hole = shape([[-W * 0.86, y + 0.04], [-W * 0.5, y + up], [0, y + up - 0.012], [W * 0.5, y + up], [W * 0.86, y + 0.04], [W * 0.84, y - 0.055], [W * 0.42, y - down], [-W * 0.42, y - down], [-W * 0.84, y - 0.055]], 0.11);
  c.fillStyle = grad(c, 0, y + up, 0, y - down, [[0, '#5a1416'], [0.5, '#2a0709'], [1, '#4a1012']]);
  c.fill(hole.path);
  clipped(c, hole, () => {
    // luette, langue, dents
    c.fillStyle = '#b8484a';
    c.fill(shape([[-0.014, y + up], [0.014, y + up], [0.017, y + 0.012], [0, y - 0.006], [-0.017, y + 0.012]], 0.02).path);
    const t = shape([[-W * 0.62, y - down - 0.02], [-W * 0.5, y - 0.035], [-0.02, y - 0.02], [0, y - 0.036], [0.02, y - 0.02], [W * 0.5, y - 0.035], [W * 0.62, y - down - 0.02]], 0.05);
    c.fillStyle = grad(c, 0, y - 0.02, 0, y - down, [[0, '#e0706c'], [1, '#9c3438']]);
    c.fill(t.path);
    inner(c, t, 'rgba(255,220,210,0.55)', 0, -0.012, 0.014);
    c.strokeStyle = 'rgba(110,26,32,0.7)';
    c.lineWidth = 0.008;
    c.stroke(line([[0, y - 0.045], [0, y - down]]));
    teeth(c, f, 0, y + up + 0.012, W * 1.5, 0.062, 8, true);
    teeth(c, f, 0, y - down + 0.034, W * 1.1, 0.05, 7, false);
  });
  inner(c, hole, 'rgba(12,0,2,0.85)', 0, -0.016, 0.03);
  return { y, w: W, open: 1 };
}
/** Sillons du nez à la bouche. */
function folds(c: Ctx, f: Character, dark: number, y: number, w: number, a: number): void {
  c.strokeStyle = css(dark, a);
  c.lineWidth = 0.01;
  for (const s of [-1, 1]) c.stroke(line([[s * f.nose.w * 1.15, -f.nose.h * 0.85], [s * w * 1.08, y + 0.09], [s * w * 1.22, y - 0.02]], 1));
}
function sweat(c: Ctx, mood: Mood): void {
  const drops: [number, number, number][] = mood === 'effort' ? [[-0.25, 0.07, 1], [0.27, 0.03, 0.8]] : [[-0.285, 0.03, 1.1], [0.29, 0.08, 1], [0.25, -0.12, 0.7]];
  for (const [x, y, k] of drops) {
    const s = shape([[x, y + 0.045 * k, 0], [x + 0.02 * k, y], [x + 0.012 * k, y - 0.022 * k], [x - 0.012 * k, y - 0.022 * k], [x - 0.02 * k, y]], 0.03);
    c.fillStyle = 'rgba(170,220,240,0.75)';
    c.fill(s.path);
    inner(c, s, 'rgba(20,70,110,0.7)', 0, 0.006, 0.01);
    c.fillStyle = '#ffffff';
    c.fill(disc(x - 0.006 * k, y - 0.002, 0.005 * k).path);
  }
}

// ───────────────────────── coiffures et accessoires ─────────────────────────
const cropped: Hair = (c, f, layer) => {
  if (layer === 'back') return void mass(c, [[-0.36, 0.0], [-0.37, 0.22], [-0.22, 0.42], [0.22, 0.42], [0.37, 0.22], [0.36, 0.0]], f.hair);
  const r = rng(f.seed + 20);
  mass(c, [[-0.345, -0.02, 0.03], [-0.37, 0.2], [-0.24, 0.42], [0.24, 0.42], [0.37, 0.2], [0.345, -0.02, 0.03], [0.31, 0.12], [0.24, 0.25], [0.0, 0.29], [-0.24, 0.25], [-0.31, 0.12]], f.hair, 0.12);
  strands(c, r, f.hair, 46, (_, k) => [[-0.27 + k * 0.54, 0.25 + r() * 0.03], [-0.28 + k * 0.58 + (r() - 0.5) * 0.04, 0.35 + r() * 0.06]], 0.007);
};
const balding: Hair = (c, f, layer) => {
  if (layer === 'back') return void mass(c, [[-0.35, -0.12], [-0.42, 0.03], [-0.39, 0.2], [0.39, 0.2], [0.42, 0.03], [0.35, -0.12]], f.hair, 0.1);
  const r = rng(f.seed + 21);
  for (const s of [-1, 1]) {
    mass(c, [[s * 0.31, -0.08], [s * 0.39, -0.02], [s * 0.4, 0.14], [s * 0.33, 0.24], [s * 0.3, 0.13]], f.hair, 0.06);
    strands(c, r, f.hair, 14, (_, k) => [[s * 0.32, -0.06 + k * 0.26], [s * (0.4 + r() * 0.03), -0.05 + k * 0.28 + r() * 0.03]], 0.008);
  }
  // trois mèches rabattues
  strands(c, r, f.hair, 6, (_, k) => [[-0.3, 0.2 + k * 0.05], [0.0, 0.385 - k * 0.04], [0.27, 0.27 - k * 0.03]], 0.009);
};
const braids: Hair = (c, f, layer) => {
  if (layer === 'back') {
    mass(c, [[-0.34, -0.3], [-0.41, 0.05], [-0.36, 0.3], [-0.18, 0.43], [0.18, 0.43], [0.36, 0.3], [0.41, 0.05], [0.34, -0.3]], f.hair);
    for (const s of [-1, 1])
      for (const k of [0, 1]) {
        const x = s * (0.36 + k * 0.045);
        for (let i = 0; i < 9; i++) mass(c, [[x - 0.028, 0.02 - i * 0.05], [x, 0.05 - i * 0.05], [x + 0.028, 0.02 - i * 0.05], [x, -0.02 - i * 0.05]], lit(f.hair, i % 2 ? 0.1 : 0), 0.03);
        c.fillStyle = k ? '#e0a93c' : '#c8553d';
        c.fill(disc(x, -0.44, 0.02, 0.026).path);
      }
    return;
  }
  const top = mass(c, [[-0.33, 0.04, 0.02], [-0.375, 0.2], [-0.22, 0.425], [0.22, 0.425], [0.375, 0.2], [0.33, 0.04, 0.02], [0.27, 0.2], [0.0, 0.265], [-0.27, 0.2]], f.hair, 0.12);
  // raies des nattes collées
  clipped(c, top, () => {
    for (let i = -4; i <= 4; i++) {
      c.strokeStyle = css(mix(f.skin, f.hair, 0.3), 0.9);
      c.lineWidth = 0.007;
      c.stroke(line([[i * 0.062, 0.2], [i * 0.075, 0.33], [i * 0.06, 0.45]], 1));
    }
  });
};
const perm: Hair = (c, f, layer) => {
  const r = rng(f.seed + (layer === 'back' ? 22 : 23));
  const curl = (x: number, y: number, s: number) => {
    const d = disc(x, y, s);
    const g = c.createRadialGradient(x - s * 0.35, y + s * 0.4, 0, x, y, s);
    g.addColorStop(0, css(lit(f.hair, 0.55)));
    g.addColorStop(0.6, css(f.hair));
    g.addColorStop(1, css(lit(f.hair, -0.42)));
    c.fillStyle = g;
    c.fill(d.path);
    c.strokeStyle = css(lit(f.hair, -0.45), 0.55);
    c.lineWidth = 0.006;
    c.beginPath();
    c.arc(x, y, s * 0.55, r() * 6, r() * 6 + 4);
    c.stroke();
  };
  if (layer === 'back') for (let i = 0; i < 40; i++) {
    const a = -0.5 + (i / 39) * (Math.PI + 1.0);
    curl(Math.cos(a) * (0.38 + r() * 0.05), 0.04 + Math.sin(a) * (0.32 + r() * 0.03), 0.05 + r() * 0.02);
  } else for (let i = 0; i < 30; i++) {
    const a = 0.25 + (i / 29) * (Math.PI - 0.5);
    curl(Math.cos(a) * (0.31 + r() * 0.04), 0.06 + Math.sin(a) * (0.27 + r() * 0.04), 0.046 + r() * 0.018);
  }
};
const messy: Hair = (c, f, layer) => {
  const r = rng(f.seed + (layer === 'back' ? 24 : 25));
  if (layer === 'back') {
    mass(c, [[-0.3, -0.46], [-0.4, -0.25], [-0.41, 0.1], [-0.3, 0.38], [0, 0.45], [0.3, 0.38], [0.41, 0.1], [0.4, -0.25], [0.3, -0.46]], lit(f.hair, -0.15));
    strands(c, r, f.hair, 40, (i, k) => {
      const s = i % 2 ? 1 : -1;
      return [[s * 0.3, 0.3 - k * 0.1], [s * (0.4 + r() * 0.03), 0], [s * (0.33 + r() * 0.08), -0.34 - r() * 0.14]];
    }, 0.012);
    return;
  }
  mass(c, [[-0.34, -0.1, 0.02], [-0.385, 0.18], [-0.24, 0.42], [0.22, 0.43], [0.385, 0.18], [0.34, -0.1, 0.02], [0.3, 0.12], [0.14, 0.24], [-0.04, 0.2], [-0.12, 0.27], [-0.29, 0.13]], f.hair, 0.09);
  strands(c, r, f.hair, 44, (_, k) => [[-0.05 + (r() - 0.5) * 0.06, 0.41], [-0.3 + k * 0.6, 0.34 + r() * 0.04], [-0.35 + k * 0.7, 0.12 + r() * 0.1 + Math.abs(k - 0.45) * -0.12 + 0.06]], 0.009);
};
const topknot: Hair = (c, f, layer) => {
  if (layer === 'back') return void mass(c, [[-0.35, -0.08], [-0.375, 0.2], [-0.2, 0.42], [0.2, 0.42], [0.375, 0.2], [0.35, -0.08]], f.hair);
  const r = rng(f.seed + 26);
  mass(c, [[-0.325, 0.0, 0.02], [-0.36, 0.2], [-0.2, 0.415], [0.2, 0.415], [0.36, 0.2], [0.325, 0.0, 0.02], [0.285, 0.17], [0.0, 0.305], [-0.285, 0.17]], f.hair, 0.1);
  strands(c, r, f.hair, 40, (_, k) => [[-0.29 + k * 0.58, 0.19 + Math.sin(k * Math.PI) * 0.1], [-0.16 + k * 0.32, 0.36], [0, 0.42]], 0.007);
};

function moustache(c: Ctx, f: Character, m: Mouth): void {
  const r = rng(f.seed + 30);
  const y = Math.max(m.y + 0.075 + m.open * 0.055, -0.27);
  for (const s of [-1, 1]) {
    mass(c, [[0, y + 0.03], [s * 0.09, y + 0.04], [s * 0.2, y - 0.02], [s * 0.255, y + 0.012, 0.02], [s * 0.215, y - 0.068], [s * 0.09, y - 0.05], [0, y - 0.02]], f.hair, 0.06);
    strands(c, r, f.hair, 24, (_, k) => [[s * 0.012, y + 0.02 - k * 0.03], [s * 0.1, y + 0.026 - k * 0.07], [s * (0.18 + r() * 0.06), y - 0.03 - k * 0.03 + r() * 0.02]], 0.0065);
  }
}
function beard(c: Ctx, f: Character, m: Mouth): void {
  const r = rng(f.seed + 31);
  const d = m.open * 0.05;
  const outer: Pt[] = [[-0.335, 0.02, 0.03], [-0.35, -0.2], [-0.29, -0.42 - d], [-0.15, -0.575 - d], [0.15, -0.575 - d], [0.29, -0.42 - d], [0.35, -0.2], [0.335, 0.02, 0.03]];
  const W = m.w * (m.open ? 1.1 : 1.05), up = 0.05 + m.open * 0.09, down = 0.075 + m.open * 0.1;
  const s = shape([...outer, [0.27, -0.14], [0.19, -0.205], [0.06, -0.222], [-0.06, -0.222], [-0.19, -0.205], [-0.27, -0.14]], 0.08);
  // la bouche reste dégagée
  const hole = shape([[W, m.y], [W * 0.6, m.y + up], [-W * 0.6, m.y + up], [-W, m.y], [-W * 0.6, m.y - down], [W * 0.6, m.y - down]], 0.08);
  const path = new Path2D(s.path);
  path.addPath(hole.path);
  c.save();
  c.clip(path, 'evenodd');
  c.fillStyle = grad(c, 0, 0, 0, -0.58, [[0, css(lit(f.hair, 0.05), 0.75)], [0.3, css(f.hair)], [1, css(lit(f.hair, -0.35))]]);
  c.fill(s.path);
  strands(c, r, lit(f.hair, 0.12), 190, () => {
    const a = Math.PI + r() * Math.PI, q = 0.2 + r() * 0.15;
    const x = Math.cos(a) * q * 1.02, y = -0.2 + Math.sin(a) * q * 1.08;
    return [[x, y], [x * 1.12, y - 0.045], [x * 1.1 + (r() - 0.5) * 0.03, y - 0.085]];
  }, 0.0065);
  c.restore();
}
function glasses(c: Ctx, o: { rx: number; ry: number; color: number; cat?: boolean; tint?: string }): void {
  for (const s of [-1, 1]) {
    const x = s * 0.142;
    const f = o.cat
      ? shape([[x - s * o.rx * 0.95, 0.03], [x, o.ry * 0.95], [x + s * o.rx * 1.4, o.ry * 1.35, 0.03], [x + s * o.rx * 0.95, -o.ry * 0.5], [x, -o.ry * 1.15], [x - s * o.rx * 0.85, -o.ry * 0.6]], 0.08)
      : disc(x, -0.002, o.rx, o.ry);
    c.fillStyle = o.tint ?? 'rgba(200,225,235,0.14)';
    c.fill(f.path);
    clipped(c, f, () => {
      c.fillStyle = 'rgba(255,255,255,0.3)';
      c.fill(shape([[x - 0.06, 0.1], [x - 0.02, 0.1], [x - 0.06, -0.1], [x - 0.1, -0.1]], 0).path);
    });
    for (const [w, col, dy] of [[0.024, lit(o.color, -0.6), 0], [0.016, o.color, 0], [0.004, lit(o.color, 0.65), 0.005]] as const) {
      c.save();
      c.translate(0, dy);
      c.lineWidth = w;
      c.strokeStyle = css(col);
      c.stroke(f.path);
      c.stroke(line([[s * (0.142 + o.rx), 0.01], [s * 0.36, 0.03]]));
      c.restore();
    }
  }
  c.strokeStyle = css(o.color);
  c.lineWidth = 0.016;
  c.stroke(line([[-0.142 + o.rx * 0.95, 0.01], [0, 0.034], [0.142 - o.rx * 0.95, 0.01]], 1));
}

/** Six pilotes : un docker à la retraite, une mécano, un soudeur barbu, une mamie, un livreur, une cascadeuse. */
const CAST: readonly Character[] = [
  {
    skin: 0xe2a684, blush: 0xd4583f, lip: 0xb0604f, iris: 0x4f86a8, hair: 0xb9b6ae, cheek: 0.345, jaw: 0.3, chin: 0.16, eye: 0.062, lid: 0.22, lashes: 0,
    brow: { w: 0.05, tilt: 0.004, color: 0x9c988f }, nose: { w: 0.085, h: 0.17, red: 0.55 }, mouth: 0.115, smirk: 0.022, age: 1, style: balding, teeth: 'gold', seed: 101,
    extra: (c, f, _mood, m) => {
      wrinkles(c, f, 0.45);
      moustache(c, f, m);
    },
  },
  {
    skin: 0x7a4a30, blush: 0x9c3f2c, lip: 0x8c3b36, iris: 0x4a2a18, hair: 0x1c1618, cheek: 0.325, jaw: 0.255, chin: 0.115, eye: 0.076, lid: 0.08, lashes: 1,
    brow: { w: 0.026, tilt: -0.004, color: 0x1c1315 }, nose: { w: 0.08, h: 0.155 }, mouth: 0.135, smirk: 0.026, age: 0, style: braids, teeth: 'gap', seed: 211,
    extra: (c) => {
      for (const s of [-1, 1]) {
        c.strokeStyle = '#e8b84a';
        c.lineWidth = 0.013;
        c.beginPath();
        c.arc(s * 0.362, -0.185, 0.047, 0, 7);
        c.stroke();
      }
      // trace de cambouis : elle sort de sous une moto
      c.strokeStyle = 'rgba(16,14,16,0.55)';
      c.lineWidth = 0.026;
      c.stroke(line([[0.15, -0.12], [0.215, -0.135], [0.262, -0.115]], 1));
      c.lineWidth = 0.014;
      c.stroke(line([[0.16, -0.158], [0.24, -0.168]], 1));
    },
  },
  {
    skin: 0xb87a50, blush: 0xb04a30, lip: 0x9a4f42, iris: 0x5a3a1c, hair: 0x201a18, cheek: 0.335, jaw: 0.31, chin: 0.18, eye: 0.06, lid: 0.16, lashes: 0,
    brow: { w: 0.052, tilt: -0.012, color: 0x1a1413, mono: true }, nose: { w: 0.088, h: 0.185 }, mouth: 0.115, smirk: 0.012, age: 0.35, style: cropped, teeth: 'missing', seed: 307,
    extra: (c, f, _mood, m) => {
      beard(c, f, m);
      // cicatrice au sourcil
      c.strokeStyle = css(lit(f.skin, 0.55), 0.95);
      c.lineWidth = 0.011;
      c.stroke(line([[0.165, 0.15], [0.182, 0.09], [0.176, 0.055]], 1));
    },
  },
  {
    skin: 0xecc2a2, blush: 0xe0705f, lip: 0xc42a3c, iris: 0x5f8f5a, hair: 0xc9b9d8, cheek: 0.335, jaw: 0.265, chin: 0.12, eye: 0.06, lid: 0.18, lashes: 1,
    brow: { w: 0.018, tilt: 0.012, color: 0x8a6a72 }, nose: { w: 0.07, h: 0.165, red: 0.18 }, mouth: 0.105, smirk: 0.018, age: 1, style: perm, seed: 401,
    extra: (c, f) => {
      wrinkles(c, f, 0.38);
      glasses(c, { rx: 0.1, ry: 0.08, color: 0xb0305a, cat: true });
      for (const s of [-1, 1]) {
        c.fillStyle = '#f2efe6';
        c.fill(disc(s * 0.355, -0.16, 0.026).path);
        inner(c, disc(s * 0.355, -0.16, 0.026), 'rgba(90,80,100,0.6)', -0.004, 0.008, 0.012);
      }
    },
  },
  {
    skin: 0xe6b98c, blush: 0xd46a4c, lip: 0xb9645a, iris: 0x33241c, hair: 0x17161a, cheek: 0.325, jaw: 0.265, chin: 0.125, eye: 0.058, lid: 0.26, lashes: 0,
    brow: { w: 0.03, tilt: 0.01, color: 0x1b181b }, nose: { w: 0.07, h: 0.15 }, mouth: 0.125, smirk: 0.034, age: 0.1, style: topknot, seed: 503,
    extra: (c, f, _mood, m) => {
      glasses(c, { rx: 0.098, ry: 0.09, color: 0x2b2f36, tint: 'rgba(240,190,70,0.2)' });
      // barbichette et trois poils de moustache
      const r = rng(9);
      const y = -0.455 - (m.open === 1 ? 0.082 : 0);
      const l = m.open === 1 ? 0.5 : 1;
      mass(c, [[-0.05, y + 0.03 * l], [0.05, y + 0.03 * l], [0.04, y - 0.06 * l], [0.0, y - 0.09 * l, 0.02], [-0.04, y - 0.06 * l]], f.hair, 0.03);
      strands(c, r, f.hair, 14, (_, k) => [[-0.044 + k * 0.088, y + 0.03 * l], [-0.025 + k * 0.05, y - 0.05 * l], [(r() - 0.5) * 0.02, y - 0.1 * l]], 0.006);
      for (const s of [-1, 1]) strands(c, r, f.hair, 6, (_, k) => [[s * (0.03 + k * 0.05), m.y + 0.085 + m.open * 0.06], [s * (0.07 + k * 0.07), m.y + 0.062 + m.open * 0.06]], 0.005);
    },
  },
  {
    skin: 0xf4cdb2, blush: 0xe87a66, lip: 0xd07068, iris: 0x3f9a7a, hair: 0xc8541f, cheek: 0.32, jaw: 0.245, chin: 0.105, eye: 0.075, lid: 0.04, lashes: 0.6,
    brow: { w: 0.024, tilt: 0.008, color: 0xa8481c }, nose: { w: 0.064, h: 0.135, red: 0.25 }, mouth: 0.13, smirk: 0.04, age: 0, style: messy, teeth: 'missing', seed: 601,
    extra: (c, f) => {
      const r = rng(f.seed);
      for (let i = 0; i < 46; i++) {
        const x = (r() - 0.5) * 0.5, y = -0.07 - r() * 0.12 + Math.abs(x) * 0.12;
        c.fillStyle = `rgba(178,84,40,${0.4 + r() * 0.35})`;
        c.fill(disc(x, y, 0.004 + r() * 0.006).path);
      }
      // sparadrap et anneau de nez
      c.save();
      c.translate(-0.2, -0.19);
      c.rotate(0.5);
      const p = shape([[-0.062, -0.022], [0.062, -0.022], [0.062, 0.022], [-0.062, 0.022]], 0.018);
      c.fillStyle = '#e8b98a';
      c.fill(p.path);
      inner(c, p, 'rgba(120,60,30,0.5)', 0, 0.004, 0.008);
      c.fillStyle = '#f7e6d0';
      c.fillRect(-0.02, -0.019, 0.04, 0.038);
      c.restore();
      c.strokeStyle = '#d8dee2';
      c.lineWidth = 0.009;
      c.beginPath();
      c.arc(0.036, -0.158, 0.018, 2.4, 6.4);
      c.stroke();
    },
  },
];
function wrinkles(c: Ctx, f: Character, a: number): void {
  c.strokeStyle = css(lit(mix(f.skin, 0x5a1c14, 0.35), -0.4), a);
  c.lineWidth = 0.008;
  for (const [y, w] of [[0.18, 0.17], [0.215, 0.2], [0.25, 0.16]]) c.stroke(line([[-w, y], [-w * 0.4, y + 0.018], [w * 0.4, y + 0.008], [w, y + 0.014]], 0.1));
}

function paintFace(f: Character, mood: Mood): string {
  const el = document.createElement('canvas');
  el.width = el.height = SIZE;
  const c = el.getContext('2d');
  if (!c) return '';
  c.setTransform(SIZE, 0, 0, -SIZE, SIZE / 2, SIZE * 0.42);
  c.lineJoin = 'round';
  const drop = mood === 'scream' ? 0.045 : 0;
  f.style(c, f, 'back');
  head(c, f, mood, drop);
  const m = mouth(c, f, mood, drop);
  nose(c, f, mood);
  eyes(c, f, mood);
  if (mood === 'effort') {
    // veine de l'effort
    c.lineCap = 'round';
    c.strokeStyle = css(lit(mix(f.skin, 0x7a2030, 0.55), luma(f.skin) < 0.35 ? 0.1 : -0.1), 0.75);
    c.lineWidth = 0.013;
    c.stroke(line([[0.2, 0.25], [0.225, 0.2], [0.2, 0.17], [0.235, 0.125]], 0.03));
    c.stroke(line([[0.216, 0.185], [0.262, 0.19]], 0.03));
  }
  f.extra?.(c, f, mood, m);
  f.style(c, f, 'front');
  if (mood !== 'neutral') sweat(c, mood);
  return el.toDataURL('image/png');
}

const ready = new Map<number, FaceSet>();
/** Visage dessiné n° i (0..BUILTIN_FACES - 1), calculé une seule fois. */
export async function builtinFace(i: number): Promise<FaceSet> {
  const k = ((Math.trunc(i) % BUILTIN_FACES) + BUILTIN_FACES) % BUILTIN_FACES || 0;
  let f = ready.get(k);
  if (!f) {
    const who = CAST[k % CAST.length];
    f = { neutral: paintFace(who, 'neutral'), effort: paintFace(who, 'effort'), scream: paintFace(who, 'scream') };
    ready.set(k, f);
  }
  return f;
}
