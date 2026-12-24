/**
 * Boîte à peinture : volumes, métal, caoutchouc et tissu dessinés dans un canvas 2D.
 * Tout est exprimé en mètres, y vers le haut (le contexte reçoit une transformation qui inverse y),
 * pour que les coordonnées soient exactement celles de GEO.
 * Lumière principale en haut à gauche, comme sur les images générées.
 */
export type Ctx = CanvasRenderingContext2D;
/** x, y, arrondi du sommet en mètres (borné à la demi-arête ; ≥ 1 = courbe très douce) */
export type Pt = readonly [number, number, number?];

/** Un tracé et sa boîte englobante : les ombres internes en ont besoin pour rester rapides. */
export interface Shape {
  path: Path2D;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

// ───────────────────────── couleurs ─────────────────────────
const ch = (h: number, s: number) => (h >> s) & 255;
export const mix = (a: number, b: number, t: number): number => {
  const m = (s: number) => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * t);
  return (m(16) << 16) | (m(8) << 8) | m(0);
};
export const css = (h: number, a = 1): string => `rgba(${ch(h, 16)},${ch(h, 8)},${ch(h, 0)},${a})`;
/** Éclaircit vers un blanc chaud (k > 0) ou assombrit vers un bleu nuit (k < 0) : les ombres restent colorées. */
export const lit = (h: number, k: number): number => (k >= 0 ? mix(h, 0xfff6e4, k) : mix(h, 0x0a1018, -k));
export const luma = (h: number): number => (ch(h, 16) * 0.3 + ch(h, 8) * 0.59 + ch(h, 0) * 0.11) / 255;

/** Hasard reproductible : une même moto a toujours les mêmes rayures. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ───────────────────────── tracés ─────────────────────────
const box = (pts: readonly Pt[], pad = 0) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
};
function trace(p: Path2D, pts: readonly Pt[], r: number, closed: boolean): void {
  const n = pts.length;
  const at = (i: number) => pts[(i + n) % n];
  // chaque sommet est remplacé par une quadratique entre deux points posés sur ses arêtes
  const cut = (i: number, j: number) => {
    const a = at(i), b = at(j);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1e-9;
    const d = Math.min(a[2] ?? r, len / 2) / len;
    return [a[0] + dx * d, a[1] + dy * d] as const;
  };
  if (closed) {
    p.moveTo(...cut(0, 1));
    for (let i = 1; i <= n; i++) {
      p.lineTo(...cut(i, i - 1));
      p.quadraticCurveTo(at(i)[0], at(i)[1], ...cut(i, i + 1));
    }
    p.closePath();
  } else {
    p.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n - 1; i++) {
      p.lineTo(...cut(i, i - 1));
      p.quadraticCurveTo(pts[i][0], pts[i][1], ...cut(i, i + 1));
    }
    p.lineTo(pts[n - 1][0], pts[n - 1][1]);
  }
}
/** Forme fermée à sommets arrondis. */
export function shape(pts: readonly Pt[], r = 1): Shape {
  const path = new Path2D();
  trace(path, pts, r, true);
  return { path, ...box(pts) };
}
/** Ligne ouverte arrondie, à donner à tube() ou à stroke(). */
export function line(pts: readonly Pt[], r = 1): Path2D {
  const path = new Path2D();
  trace(path, pts, r, false);
  return path;
}
export function disc(x: number, y: number, r: number, ry = r): Shape {
  const path = new Path2D();
  path.ellipse(x, y, r, ry, 0, 0, Math.PI * 2);
  return { path, x0: x - r, y0: y - ry, x1: x + r, y1: y + ry };
}
export const rect = (x: number, y: number, w: number, h: number, r = 0.01): Shape =>
  shape([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], r);

/** Dessine dans un repère local tourné (les décalcomanies et le texte s'en servent). */
export function at(c: Ctx, x: number, y: number, a: number, draw: () => void, sx = 1, sy = 1): void {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  c.scale(sx, sy);
  draw();
  c.restore();
}
export function clipped(c: Ctx, s: Shape, draw: () => void): void {
  c.save();
  c.clip(s.path);
  draw();
  c.restore();
}
/** pixels par mètre du contexte courant */
export const scaleOf = (c: Ctx): number => {
  const m = c.getTransform();
  return Math.hypot(m.a, m.b);
};

// ───────────────────────── lumière ─────────────────────────
export function grad(c: Ctx, x0: number, y0: number, x1: number, y1: number, stops: readonly (readonly [number, string])[]): CanvasGradient {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  for (const [t, s] of stops) g.addColorStop(t, s);
  return g;
}
export function glow(c: Ctx, x: number, y: number, r: number, color: number, a: number, mode: GlobalCompositeOperation = 'source-over'): void {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, css(color, a));
  g.addColorStop(0.45, css(color, a * 0.38));
  g.addColorStop(1, css(color, 0));
  c.save();
  c.globalCompositeOperation = mode;
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
  c.restore();
}
/**
 * Ombre ou lumière interne : seule la portion à l'intérieur de la forme est peinte. (dx, dy) en mètres,
 * sens où glisse l'ombre. La forme en négatif est dessinée très loin et seule son ombre retombe ici,
 * sinon l'anticrénelage du détourage laisse un liseré noir.
 */
export function inner(c: Ctx, s: Shape, color: string, dx: number, dy: number, blur: number): void {
  const m = c.getTransform();
  const k = scaleOf(c);
  const pad = blur * 2 + Math.abs(dx) + Math.abs(dy) + 0.02;
  const far = (s.x1 - s.x0) + pad * 4 + 4;
  const p = new Path2D();
  p.rect(s.x0 - pad, s.y0 - pad, s.x1 - s.x0 + pad * 2, s.y1 - s.y0 + pad * 2);
  p.addPath(s.path);
  c.save();
  c.clip(s.path);
  c.shadowColor = color;
  c.shadowBlur = blur * k;
  // les décalages d'ombre ignorent la transformation : on convertit à la main
  c.shadowOffsetX = m.a * (dx + far) + m.c * dy;
  c.shadowOffsetY = m.b * (dx + far) + m.d * dy;
  c.translate(-far, 0);
  c.fillStyle = '#000';
  c.fill(p, 'evenodd');
  c.restore();
}
/** Ombre portée douce sous une pièce posée sur une autre. */
export function drop(c: Ctx, s: Shape, a = 0.55, dy = -0.012, blur = 0.02): void {
  const k = scaleOf(c);
  c.save();
  c.shadowColor = `rgba(4,8,14,${a})`;
  c.shadowBlur = blur * k;
  c.shadowOffsetX = 0.004 * k;
  c.shadowOffsetY = -dy * k;
  c.fillStyle = '#101418';
  c.fill(s.path);
  c.restore();
}
/** Liseré sombre : sépare les pièces entre elles et détache la silhouette du décor. */
export function edge(c: Ctx, s: Shape, w = 0.007, a = 0.6): void {
  c.save();
  c.clip(s.path);
  c.strokeStyle = `rgba(6,10,16,${a})`;
  c.lineWidth = w * 2;
  c.stroke(s.path);
  c.restore();
}

/** Carrosserie peinte : dégradé de ciel, ligne d'horizon réfléchie, arête brillante, ventre dans l'ombre. */
export function painted(c: Ctx, s: Shape, color: number, o: { decal?: () => void; gloss?: number; dirt?: number; seed?: number; shadow?: boolean } = {}): void {
  const gloss = o.gloss ?? 1;
  const h = s.y1 - s.y0;
  const dark = 1 - luma(color);
  if (o.shadow !== false) drop(c, s, 0.5);
  c.fillStyle = css(color);
  c.fill(s.path);
  if (o.decal) clipped(c, s, o.decal);
  clipped(c, s, () => {
    c.fillStyle = grad(c, 0, s.y1, 0, s.y0, [
      [0, `rgba(255,248,232,${0.34 * gloss})`],
      [0.3, `rgba(255,248,232,${0.1 * gloss})`],
      [0.46, 'rgba(255,248,232,0)'],
      [0.5, 'rgba(8,14,24,0.08)'],
      [1, 'rgba(8,14,24,0.6)'],
    ]);
    c.fillRect(s.x0, s.y0, s.x1 - s.x0, h);
  });
  inner(c, s, 'rgba(5,9,18,0.75)', -0.006, 0.022, Math.min(0.05, h * 0.3));
  inner(c, s, `rgba(255,250,238,${(0.5 + dark * 0.25) * gloss})`, 0.003, -0.009, 0.01);
  // reflet : la bande entre le contour et le même contour décalé vers le bas
  clipped(c, s, () => {
    const d = Math.min(0.03, h * 0.16);
    const band = new Path2D(s.path);
    band.addPath(s.path, new DOMMatrix([1, 0, 0, 1, 0.01, -d]));
    c.translate(0.004, -0.012);
    c.fillStyle = grad(c, s.x0, s.y1, s.x1, s.y0, [
      [0, `rgba(255,252,244,${0.42 * gloss})`],
      [0.55, `rgba(255,252,244,${0.26 * gloss})`],
      [1, 'rgba(255,252,244,0)'],
    ]);
    c.beginPath();
    c.rect(s.x0 - 1, s.y0 + h * 0.42, s.x1 - s.x0 + 2, h);
    c.clip();
    c.fill(band, 'evenodd');
  });
  if (o.dirt) grime(c, s, o.dirt, o.seed ?? 1);
  edge(c, s);
}

export const STEEL = 0x9aa3a8;
export const DARK = 0x33383d;
export const ALLOY = 0xb9c0c2;
export const CHROME = 0xd6dde0;
export const GOLD = 0xc79a3e;
export const BRASS = 0xc08a3a;

/** Métal : bandes de reflets perpendiculaires à la direction (dx, dy). */
export function metal(c: Ctx, s: Shape, base = STEEL, o: { a?: number; shine?: number; shadow?: boolean; edge?: number } = {}): void {
  const shine = o.shine ?? 0.6;
  const a = o.a ?? -Math.PI / 2;
  const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
  const half = (Math.abs(Math.cos(a)) * (s.x1 - s.x0) + Math.abs(Math.sin(a)) * (s.y1 - s.y0)) / 2;
  const ux = Math.cos(a) * half, uy = Math.sin(a) * half;
  if (o.shadow !== false) drop(c, s, 0.5);
  c.fillStyle = grad(c, cx - ux, cy - uy, cx + ux, cy + uy, [
    [0, css(lit(base, 0.25 * shine))],
    [0.18, css(lit(base, 0.75 * shine))],
    [0.32, css(lit(base, 0.1))],
    [0.56, css(lit(base, -0.42))],
    [0.72, css(lit(base, -0.62))],
    [0.88, css(lit(base, -0.3))],
    [1, css(lit(base, -0.55))],
  ]);
  c.fill(s.path);
  inner(c, s, 'rgba(255,255,255,0.45)', 0.002, -0.005, 0.005);
  inner(c, s, 'rgba(4,8,14,0.6)', -0.003, 0.008, 0.012);
  edge(c, s, o.edge ?? 0.005, 0.65);
}
/** Fonte ou aluminium brut : volume doux, sans reflet dur. */
export function cast(c: Ctx, s: Shape, base = DARK, o: { shadow?: boolean; seed?: number } = {}): void {
  if (o.shadow !== false) drop(c, s, 0.55);
  c.fillStyle = grad(c, s.x0, s.y1, s.x0 + (s.x1 - s.x0) * 0.35, s.y0, [
    [0, css(lit(base, 0.32))],
    [0.35, css(base)],
    [1, css(lit(base, -0.6))],
  ]);
  c.fill(s.path);
  speckle(c, s, o.seed ?? 3, 0.09);
  inner(c, s, 'rgba(255,248,232,0.4)', 0.003, -0.006, 0.008);
  inner(c, s, 'rgba(4,7,12,0.7)', -0.004, 0.012, 0.022);
  edge(c, s, 0.005, 0.7);
}
export function rubber(c: Ctx, s: Shape, base = 0x24272b): void {
  drop(c, s, 0.45);
  c.fillStyle = grad(c, 0, s.y1, 0, s.y0, [
    [0, css(lit(base, 0.2))],
    [0.4, css(base)],
    [1, css(lit(base, -0.55))],
  ]);
  c.fill(s.path);
  inner(c, s, 'rgba(210,225,240,0.28)', 0.002, -0.006, 0.008);
  edge(c, s, 0.005, 0.7);
}

/** Tube : plusieurs traits de plus en plus fins et décalés vers la lumière. */
export function tube(c: Ctx, path: Path2D, w: number, base: number, o: { shine?: number; cap?: CanvasLineCap; shadow?: number } = {}): void {
  const shine = o.shine ?? 0.6;
  const k = scaleOf(c);
  c.save();
  c.lineCap = o.cap ?? 'round';
  c.lineJoin = 'round';
  c.save();
  c.shadowColor = `rgba(4,8,14,${o.shadow ?? 0.5})`;
  c.shadowBlur = w * 0.5 * k;
  c.shadowOffsetY = w * 0.3 * k;
  c.strokeStyle = css(lit(base, -0.8));
  c.lineWidth = w;
  c.stroke(path);
  c.restore();
  const pass = (f: number, dx: number, dy: number, col: string) => {
    c.save();
    c.translate(dx * w, dy * w);
    c.lineWidth = w * f;
    c.strokeStyle = col;
    c.stroke(path);
    c.restore();
  };
  pass(0.8, 0, 0, css(lit(base, -0.42)));
  pass(0.6, -0.05, 0.08, css(base));
  pass(0.34, -0.09, 0.15, css(lit(base, 0.28 * shine)));
  pass(0.13, -0.12, 0.2, css(lit(base, 0.95 * shine), 0.9));
  c.restore();
}
export function bolt(c: Ctx, x: number, y: number, r: number, base = STEEL): void {
  const g = c.createRadialGradient(x - r * 0.35, y + r * 0.4, 0, x, y, r);
  g.addColorStop(0, css(lit(base, 0.7)));
  g.addColorStop(0.6, css(lit(base, -0.15)));
  g.addColorStop(1, css(lit(base, -0.7)));
  c.fillStyle = 'rgba(4,8,14,0.55)';
  c.beginPath();
  c.arc(x + r * 0.15, y - r * 0.25, r * 1.25, 0, 7);
  c.fill();
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
  c.fillStyle = css(lit(base, -0.75), 0.9);
  c.beginPath();
  for (let i = 0; i < 6; i++) c.lineTo(x + Math.cos(i * 1.047) * r * 0.45, y + Math.sin(i * 1.047) * r * 0.45);
  c.fill();
}

// ───────────────────────── matière ─────────────────────────
export function speckle(c: Ctx, s: Shape, seed: number, a: number): void {
  const r = rng(seed);
  const w = s.x1 - s.x0, h = s.y1 - s.y0;
  const n = Math.min(500, Math.ceil(w * h * 9000));
  clipped(c, s, () => {
    for (let i = 0; i < n; i++) {
      const d = 0.0015 + r() * 0.003;
      c.fillStyle = r() < 0.5 ? `rgba(255,250,240,${a * r()})` : `rgba(0,3,8,${a * 1.6 * r()})`;
      c.fillRect(s.x0 + r() * w, s.y0 + r() * h, d, d);
    }
  });
}
/** Boue projetée par les roues : dense en bas, quelques éclats plus haut, micro-rayures. */
export function grime(c: Ctx, s: Shape, amount: number, seed: number): void {
  const r = rng(seed * 7919);
  const w = s.x1 - s.x0, h = s.y1 - s.y0;
  clipped(c, s, () => {
    c.fillStyle = grad(c, 0, s.y0 + h * 0.55, 0, s.y0, [
      [0, 'rgba(62,48,34,0)'],
      [1, `rgba(62,48,34,${0.55 * amount})`],
    ]);
    c.fillRect(s.x0, s.y0, w, h);
    const n = Math.min(260, Math.ceil(w * h * 2600 * amount));
    for (let i = 0; i < n; i++) {
      const v = r() ** 2.2;
      const d = 0.0012 + r() ** 3 * 0.006;
      c.fillStyle = `rgba(${58 + r() * 30},${46 + r() * 20},${32 + r() * 14},${0.3 + r() * 0.5})`;
      c.beginPath();
      c.ellipse(s.x0 + r() * w, s.y0 + v * h, d, d * (0.6 + r() * 0.6), 0, 0, 7);
      c.fill();
    }
    c.lineWidth = 0.0012;
    for (let i = 0; i < 9 * amount; i++) {
      const x = s.x0 + r() * w, y = s.y0 + r() * h, l = 0.02 + r() * 0.06;
      c.strokeStyle = `rgba(255,252,244,${0.1 + r() * 0.16})`;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + l, y + l * (r() - 0.6) * 0.5);
      c.stroke();
    }
  });
}
/**
 * Tissu : volume cylindrique le long de l'axe y, plis donnés sous forme de traits.
 * light = -1..1, position de la crête lumineuse dans la largeur.
 */
export function cloth(c: Ctx, s: Shape, color: number, o: { folds?: readonly (readonly Pt[])[]; light?: number; seed?: number; shadow?: boolean; decal?: () => void } = {}): void {
  const w = s.x1 - s.x0;
  const p = 0.5 + (o.light ?? -0.2) * 0.5;
  if (o.shadow !== false) drop(c, s, 0.4);
  c.fillStyle = css(color);
  c.fill(s.path);
  if (o.decal) clipped(c, s, o.decal);
  clipped(c, s, () => {
    c.fillStyle = grad(c, s.x0, 0, s.x1, 0, [
      [0, 'rgba(6,10,20,0.62)'],
      [Math.max(0.02, p - 0.28), 'rgba(6,10,20,0.16)'],
      [p, 'rgba(255,246,228,0.2)'],
      [Math.min(0.98, p + 0.3), 'rgba(6,10,20,0.12)'],
      [1, 'rgba(6,10,20,0.58)'],
    ]);
    c.fillRect(s.x0, s.y0, w, s.y1 - s.y0);
    c.lineCap = 'round';
    for (const f of o.folds ?? []) {
      const l = line(f);
      c.save();
      c.lineWidth = 0.013;
      c.strokeStyle = 'rgba(5,8,16,0.3)';
      c.stroke(l);
      c.lineWidth = 0.005;
      c.strokeStyle = 'rgba(5,8,16,0.42)';
      c.stroke(l);
      c.translate(-0.004, 0.008);
      c.lineWidth = 0.006;
      c.strokeStyle = 'rgba(255,246,228,0.26)';
      c.stroke(l);
      c.restore();
    }
  });
  speckle(c, s, o.seed ?? 11, 0.05);
  inner(c, s, 'rgba(255,246,228,0.3)', 0.003, -0.005, 0.007);
  edge(c, s, 0.006, 0.62);
}
/** Couture piquée. */
export function stitch(c: Ctx, path: Path2D, color = 'rgba(255,246,228,0.45)', w = 0.0028): void {
  c.save();
  c.setLineDash([0.009, 0.007]);
  c.lineWidth = w;
  c.strokeStyle = color;
  c.stroke(path);
  c.restore();
}

/** Texte centré : y est inversé dans tout l'atelier, on le remet à l'endroit ici. */
export function label(c: Ctx, text: string, x: number, y: number, size: number, color: string, o: { a?: number; stretch?: number } = {}): void {
  c.save();
  c.translate(x, y);
  c.rotate(o.a ?? 0);
  // la police est réglée en pixels : on dessine grand puis on réduit, sinon les petites tailles sont arrondies
  const k = size / 100;
  c.scale(k * (o.stretch ?? 1), -k);
  c.font = '900 100px "Big Shoulders Stencil", "Sofia Sans Semi Condensed", Impact, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const m = c.measureText(text);
  c.fillStyle = color;
  c.fillText(text, 0, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  c.restore();
}
