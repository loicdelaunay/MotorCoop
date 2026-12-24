import { grad, line, rng, scaleOf, type Ctx, type Pt, type Shape } from './paint';

/**
 * Métal et caoutchouc au trait : contour sombre fin, trois ou quatre valeurs nettes, usure discrète.
 * C'est la manière des images peintes ; les pièces mobiles dessinées ici se posent à côté d'elles sans jurer.
 */
export const INK = '#0c0d0f';
/** épaisseur du contour des images, une fois calées sur la moto */
export const STROKE = 0.0062;

const ch = (h: number, s: number) => (h >> s) & 255;
/** k > 0 éclaircit, k < 0 assombrit, sans changer la teinte. */
const val = (h: number, k: number): string => {
  const f = (v: number) => Math.round(k >= 0 ? v + (250 - v) * k : v * (1 + k));
  return `rgb(${f(ch(h, 16))},${f(ch(h, 8))},${f(ch(h, 0))})`;
};

export function outline(c: Ctx, s: Shape | Path2D, w = STROKE): void {
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = INK;
  c.lineWidth = w * 2;
  c.stroke(s instanceof Path2D ? s : s.path);
  c.restore();
}
/** Pièce pleine : a = direction d'où vient la lumière en travers de la pièce (radians). */
export function part(c: Ctx, s: Shape, base: number, o: { a?: number; shine?: number; outline?: number; scratch?: number } = {}): void {
  const a = o.a ?? Math.PI / 2;
  const k = o.shine ?? 0.5;
  const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
  const half = (Math.abs(Math.cos(a)) * (s.x1 - s.x0) + Math.abs(Math.sin(a)) * (s.y1 - s.y0)) / 2;
  const ux = Math.cos(a) * half, uy = Math.sin(a) * half;
  if (o.outline !== 0) outline(c, s, o.outline);
  c.fillStyle = grad(c, cx + ux, cy + uy, cx - ux, cy - uy, [
    [0, val(base, 0.12 * k)],
    [0.13, val(base, 0.75 * k)],
    [0.25, val(base, 0.7 * k)],
    [0.33, val(base, 0.06)],
    [0.6, val(base, -0.08)],
    [0.7, val(base, -0.38)],
    [0.9, val(base, -0.5)],
    [1, val(base, -0.34)],
  ]);
  c.fill(s.path);
  if (o.scratch) scratches(c, s, o.scratch);
}
function scratches(c: Ctx, s: Shape, seed: number): void {
  const r = rng(seed);
  c.save();
  c.clip(s.path);
  c.lineCap = 'round';
  for (let i = 0; i < 14; i++) {
    const x = s.x0 + r() * (s.x1 - s.x0), y = s.y0 + r() * (s.y1 - s.y0), l = 0.012 + r() * 0.035;
    c.strokeStyle = r() < 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.25)';
    c.lineWidth = 0.0014;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + l * (r() - 0.3), y + l * (r() - 0.5) * 0.6);
    c.stroke();
  }
  c.restore();
}
/** Tube au trait : reflet net décalé vers la lumière. */
export function pipe(c: Ctx, path: Path2D, w: number, base: number, o: { shine?: number; cap?: CanvasLineCap; outline?: boolean } = {}): void {
  const k = o.shine ?? 0.55;
  c.save();
  c.lineCap = o.cap ?? 'round';
  c.lineJoin = 'round';
  const pass = (f: number, dx: number, dy: number, col: string) => {
    c.save();
    c.translate(dx * w, dy * w);
    c.lineWidth = f;
    c.strokeStyle = col;
    c.stroke(path);
    c.restore();
  };
  if (o.outline !== false) pass(w + STROKE * 2, 0, 0, INK);
  pass(w, 0, 0, val(base, -0.46));
  pass(w * 0.76, -0.07, 0.09, val(base, -0.06));
  pass(w * 0.4, -0.13, 0.17, val(base, 0.36 * k));
  pass(w * 0.17, -0.15, 0.2, val(base, 0.95 * k));
  c.restore();
}
/** Vis à tête ronde, comme sur les carters peints. */
export function screw(c: Ctx, x: number, y: number, r: number, base = 0x8f8f8f): void {
  const dot = (q: number, col: string, dx = 0, dy = 0) => {
    c.fillStyle = col;
    c.beginPath();
    c.arc(x + dx, y + dy, q, 0, 7);
    c.fill();
  };
  dot(r + STROKE * 0.8, INK);
  dot(r, val(base, -0.35));
  dot(r * 0.8, val(base, 0.15), -r * 0.1, r * 0.12);
  dot(r * 0.42, '#1b1c1e');
}
/** Trait intérieur : pli, joint, gravure. */
export function crease(c: Ctx, pts: readonly Pt[], w = STROKE * 0.75, color = 'rgba(12,13,15,0.85)'): void {
  c.save();
  c.lineCap = 'round';
  c.strokeStyle = color;
  c.lineWidth = w;
  c.stroke(line(pts));
  c.restore();
}
/** Lueur d'une lampe allumée, douce, dans la pièce elle-même. */
export function lit(c: Ctx, x: number, y: number, rx: number, ry: number, a: number, core: string, rim: string): void {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  c.shadowColor = rim;
  c.shadowBlur = 0.03 * scaleOf(c);
  c.fillStyle = core;
  c.beginPath();
  c.ellipse(0, 0, rx, ry, 0, 0, 7);
  c.fill();
  c.restore();
}
