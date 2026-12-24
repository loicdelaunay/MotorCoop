import { css, mixHex } from './theme';
import { canvas, rng, type Fields } from './noise';

/**
 * Dessins de secours des objets et décors. Unité : le mètre, y vers le haut, origine en bas à gauche.
 * Chaque dessin est remplacé par l'image générée obj/<clé> dès qu'elle existe (même hauteur en mètres).
 */
export interface Art {
  /** largeur et hauteur en mètres */
  w: number;
  h: number;
  /** finesse du canevas (pixels par mètre) */
  ppm: number;
  draw(g: G, w: number, h: number): void;
  /** salissure ajoutée par-dessus, 0..1 */
  dirt?: number;
}
type G = CanvasRenderingContext2D;

const lighter = (c: number, t: number) => mixHex(c, 0xffffff, t);
const darker = (c: number, t: number) => mixHex(c, 0x05080a, t);

/** tôle pliée : dégradé vertical, arête claire en haut, ombre en bas */
export function plate(g: G, x: number, y: number, w: number, h: number, c: number, o: { bevel?: number; line?: boolean } = {}): void {
  const q = g.createLinearGradient(0, y + h, 0, y);
  q.addColorStop(0, css(lighter(c, 0.16)));
  q.addColorStop(0.3, css(c));
  q.addColorStop(1, css(darker(c, 0.42)));
  g.fillStyle = q;
  g.fillRect(x, y, w, h);
  const b = o.bevel ?? Math.min(w, h) * 0.06;
  g.fillStyle = css(lighter(c, 0.5), 0.55);
  g.fillRect(x, y + h - b, w, b);
  g.fillStyle = css(darker(c, 0.8), 0.55);
  g.fillRect(x, y, w, b);
  g.fillStyle = css(lighter(c, 0.4), 0.2);
  g.fillRect(x, y, b, h);
  if (o.line !== false) {
    g.strokeStyle = 'rgba(6,10,12,.75)';
    g.lineWidth = Math.max(0.012, b * 0.4);
    g.strokeRect(x, y, w, h);
  }
}
/** barre ronde ou cornière : trois passes, ombre, corps, éclat */
export function bar(g: G, x0: number, y0: number, x1: number, y1: number, w: number, c: number): void {
  g.lineCap = 'butt';
  for (const [k, col, dx, dy] of [
    [1.25, 'rgba(5,8,10,.85)', 0, 0],
    [1, css(darker(c, 0.25)), 0, 0],
    [0.6, css(c), -w * 0.12, w * 0.12],
    [0.22, css(lighter(c, 0.45), 0.85), -w * 0.2, w * 0.2],
  ] as const) {
    g.strokeStyle = col;
    g.lineWidth = w * k;
    g.beginPath();
    g.moveTo(x0 + dx, y0 + dy);
    g.lineTo(x1 + dx, y1 + dy);
    g.stroke();
  }
}
/** cylindre debout vu de côté */
export function drumV(g: G, x: number, y: number, w: number, h: number, c: number): void {
  const q = g.createLinearGradient(x, 0, x + w, 0);
  q.addColorStop(0, css(darker(c, 0.55)));
  q.addColorStop(0.2, css(lighter(c, 0.12)));
  q.addColorStop(0.34, css(lighter(c, 0.4)));
  q.addColorStop(0.5, css(c));
  q.addColorStop(1, css(darker(c, 0.75)));
  g.fillStyle = q;
  g.fillRect(x, y, w, h);
}
export function poly(g: G, p: number[], fill: string | CanvasGradient, stroke?: string, lw = 0.03): void {
  g.beginPath();
  for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = lw;
    g.lineJoin = 'round';
    g.stroke();
  }
}
export function circle(g: G, x: number, y: number, r: number, fill: string | CanvasGradient, stroke?: string, lw = 0.03): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = lw;
    g.stroke();
  }
}
/** bille éclairée d'en haut à gauche */
export function ball(g: G, x: number, y: number, r: number, c: number, shine = 0.6): void {
  const q = g.createRadialGradient(x - r * 0.35, y + r * 0.4, r * 0.05, x, y, r);
  q.addColorStop(0, css(lighter(c, shine)));
  q.addColorStop(0.35, css(c));
  q.addColorStop(0.85, css(darker(c, 0.7)));
  q.addColorStop(1, css(darker(c, 0.5)));
  circle(g, x, y, r, q);
}
export const bolt = (g: G, x: number, y: number, r: number, c = 0x6f7a80): void => {
  circle(g, x + r * 0.2, y - r * 0.3, r * 1.15, 'rgba(0,0,0,.55)');
  ball(g, x, y, r, c, 0.55);
};
/** poutre en treillis entre deux points */
export function truss(g: G, x0: number, y0: number, x1: number, y1: number, d: number, n: number, c: number, w: number): void {
  const l = Math.hypot(x1 - x0, y1 - y0);
  const ux = (x1 - x0) / l;
  const uy = (y1 - y0) / l;
  const P = (t: number, s: number): [number, number] => [x0 + ux * l * t - uy * d * s, y0 + uy * l * t + ux * d * s];
  for (let k = 0; k < n; k++) {
    const a = P(k / n, k % 2 ? 0.5 : -0.5);
    const b = P((k + 1) / n, k % 2 ? -0.5 : 0.5);
    bar(g, a[0], a[1], b[0], b[1], w * 0.55, darker(c, 0.2));
  }
  for (const s of [-0.5, 0.5]) {
    const a = P(0, s);
    const b = P(1, s);
    bar(g, a[0], a[1], b[0], b[1], w, c);
  }
}
/** halo doux, en coordonnées du dessin */
export function halo(g: G, x: number, y: number, r: number, c: number, a = 1): void {
  const q = g.createRadialGradient(x, y, 0, x, y, r);
  q.addColorStop(0, css(c, a));
  q.addColorStop(0.3, css(c, a * 0.4));
  q.addColorStop(1, css(c, 0));
  g.fillStyle = q;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}
const wheel = (g: G, x: number, y: number, r: number, hub = 0x7b8488): void => {
  circle(g, x, y, r, '#0d0f11');
  circle(g, x, y, r * 0.93, '#1c1f22');
  ball(g, x, y, r * 0.55, hub, 0.4);
  circle(g, x, y, r * 0.16, '#15181a');
};

/** pièce brute vue de face : plafond, sol et parois fuient vers un mur du fond, une baladeuse éclaire certaines */
function bay(g: G, i: number): void {
  const w = 3.4;
  const h = 2.3;
  const lit = [0xffc070, 0, 0xdfe8ff, 0, 0xffb060, 0][i];
  const r = rng(i * 17 + 3);
  const base = lit ? mixHex(lit, 0x4a4038, 0.62) : 0x1a1d2a;
  const [a, b, c, d] = [0.62, w - 0.62, 0.34, h - 0.38];
  poly(g, [0, 0, w, 0, b, c, a, c], css(mixHex(base, 0x000000, 0.28)));
  poly(g, [0, h, w, h, b, d, a, d], css(mixHex(base, 0x000000, 0.52)));
  poly(g, [0, 0, a, c, a, d, 0, h], css(mixHex(base, 0x000000, 0.4)));
  poly(g, [w, 0, b, c, b, d, w, h], css(mixHex(base, 0x000000, 0.2)));
  g.fillStyle = css(base);
  g.fillRect(a, c, b - a, d - c);
  // ouverture sur la pièce suivante
  g.fillStyle = css(mixHex(base, 0x05060c, 0.72));
  g.fillRect(a + 0.3 + r() * 0.9, c, 0.62, 1.22);
  g.strokeStyle = 'rgba(0,0,0,.35)';
  g.lineWidth = 0.02;
  for (let k = 1; k < 4; k++) {
    g.beginPath();
    g.moveTo((w * k) / 4, h);
    g.lineTo(a + ((b - a) * k) / 4, d);
    g.stroke();
  }
  if (lit) {
    const x = 0.9 + r() * 1.6;
    bar(g, x, h, x, d - 0.12, 0.02, 0x222222);
    halo(g, x, d - 0.2, 1.7, lit, 0.85);
    circle(g, x, d - 0.2, 0.055, '#fffaf0');
  }
  // étais et matériel en contre-jour
  const ink = lit ? 0x1c1a1a : 0x0d0f18;
  for (let k = 0; k < 3; k++) {
    const x = 0.45 + k * 1.2 + r() * 0.35;
    bar(g, x, 0.04 + r() * 0.1, x, h - 0.05, 0.05, ink);
    g.fillStyle = css(ink);
    g.fillRect(x - 0.13, h - 0.08, 0.26, 0.06);
  }
  if (i % 3 === 0) {
    for (let k = 0; k < 4; k++) plate(g, 2.1, 0.06 + k * 0.13, 0.95, 0.115, mixHex(0x8a6a45, ink, 0.45), { bevel: 0.01 });
  } else if (i % 3 === 1) {
    // bâche plastique mal tendue
    g.fillStyle = 'rgba(150,175,200,.16)';
    g.beginPath();
    g.moveTo(1.7, h);
    for (let y = h; y > 0.2; y -= 0.25) g.lineTo(1.75 + 0.1 * Math.sin(y * 7), y);
    g.lineTo(w, 0.3);
    g.lineTo(w, h);
    g.fill();
  } else {
    bar(g, 0.3, 0.05, 0.85, 1.7, 0.045, ink);
    bar(g, 0.62, 0.05, 1.17, 1.7, 0.045, ink);
    for (let k = 1; k < 6; k++) bar(g, 0.3 + k * 0.092, 0.05 + k * 0.275, 0.62 + k * 0.092, 0.05 + k * 0.275, 0.03, ink);
  }
}

export const ART: Record<string, Art> = {
  crate: {
    w: 1, h: 1, ppm: 256, dirt: 0.5,
    draw(g) {
      const r = rng(3);
      for (let k = 0; k < 5; k++) plate(g, 0.03, 0.05 + k * 0.18, 0.94, 0.176, mixHex(0x8f6a43, 0x6e4f31, r()), { bevel: 0.012 });
      g.save();
      g.beginPath();
      g.rect(0.1, 0.1, 0.8, 0.8);
      g.clip();
      g.strokeStyle = 'rgba(20,12,6,.6)';
      g.lineWidth = 0.17;
      g.beginPath();
      g.moveTo(0.05, 0.04);
      g.lineTo(0.95, 0.93);
      g.stroke();
      bar(g, 0.05, 0.07, 0.95, 0.96, 0.13, 0x8a6440);
      g.restore();
      for (const [x, y, w, h] of [[0, 0, 1, 0.12], [0, 0.88, 1, 0.12], [0, 0.1, 0.12, 0.8], [0.88, 0.1, 0.12, 0.8]]) plate(g, x, y, w, h, 0x9a7349, { bevel: 0.014 });
      for (const sx of [0, 1])
        for (const sy of [0, 1]) {
          const x = sx ? 0.78 : 0;
          const y = sy ? 0.78 : 0;
          poly(g, sx ? (sy ? [1, 1, 0.78, 1, 1, 0.78] : [1, 0, 0.78, 0, 1, 0.22]) : sy ? [0, 1, 0.22, 1, 0, 0.78] : [0, 0, 0.22, 0, 0, 0.22], css(0x59646a), 'rgba(0,0,0,.6)', 0.012);
          bolt(g, x + (sx ? 0.17 : 0.05), y + (sy ? 0.17 : 0.05), 0.016);
          bolt(g, x + (sx ? 0.17 : 0.05) + (sx ? -0.09 : 0.09), y + (sy ? 0.17 : 0.05), 0.013);
        }
    },
  },
  block: {
    w: 1, h: 1, ppm: 256, dirt: 0.8,
    draw(g) {
      plate(g, 0, 0, 1, 1, 0x4d575c, { bevel: 0.03 });
      plate(g, 0.09, 0.09, 0.82, 0.82, 0x3e474c, { bevel: 0.02 });
      const q = g.createLinearGradient(0, 0.74, 0, 0.3);
      q.addColorStop(0, '#0f1315');
      q.addColorStop(1, '#2c3336');
      g.fillStyle = q;
      g.beginPath();
      g.roundRect(0.27, 0.32, 0.46, 0.4, 0.07);
      g.fill();
      bar(g, 0.32, 0.58, 0.68, 0.58, 0.075, 0x9aa3a6);
      for (const x of [0.05, 0.95]) for (const y of [0.05, 0.95]) bolt(g, x, y, 0.024);
      g.fillStyle = css(0x5fae6b, 0.92);
      for (const s of [-1, 1]) poly(g, [0.5 + s * 0.1, 0.13, 0.5 + s * 0.33, 0.2, 0.5 + s * 0.1, 0.27], css(0x5fae6b, 0.9));
    },
  },
  barrel: {
    w: 1, h: 1, ppm: 224, dirt: 0.7,
    draw(g) {
      ball(g, 0.5, 0.5, 0.5, 0x9a9a96, 0.2);
      circle(g, 0.5, 0.5, 0.42, css(0x82837f), 'rgba(10,12,12,.7)', 0.02);
      const q = g.createLinearGradient(0.2, 0.9, 0.8, 0.1);
      q.addColorStop(0, css(0xc9c9c2));
      q.addColorStop(1, css(0x6f706c));
      circle(g, 0.5, 0.5, 0.39, q);
      circle(g, 0.68, 0.62, 0.05, '#34383a', 'rgba(0,0,0,.6)', 0.014);
      circle(g, 0.34, 0.36, 0.026, '#34383a', 'rgba(0,0,0,.6)', 0.01);
      g.strokeStyle = 'rgba(255,255,255,.4)';
      g.lineWidth = 0.02;
      g.beginPath();
      g.arc(0.5, 0.5, 0.465, 1.7, 3.2);
      g.stroke();
    },
  },
  spool: {
    w: 1, h: 1, ppm: 256, dirt: 0.6,
    draw(g) {
      g.save();
      g.beginPath();
      g.arc(0.5, 0.5, 0.5, 0, 7);
      g.clip();
      const r = rng(8);
      for (let k = 0; k < 9; k++) plate(g, 0, k * 0.112, 1, 0.11, mixHex(0x9b774d, 0x6f5233, r()), { bevel: 0.01 });
      g.restore();
      g.strokeStyle = 'rgba(12,8,4,.75)';
      g.lineWidth = 0.04;
      g.beginPath();
      g.arc(0.5, 0.5, 0.48, 0, 7);
      g.stroke();
      for (let k = 0; k < 8; k++) bolt(g, 0.5 + 0.38 * Math.cos((k * Math.PI) / 4 + 0.2), 0.5 + 0.38 * Math.sin((k * Math.PI) / 4 + 0.2), 0.02);
      circle(g, 0.5, 0.5, 0.17, css(0x56605f), 'rgba(0,0,0,.7)', 0.02);
      circle(g, 0.5, 0.5, 0.085, '#0c0e10');
      for (let k = 0; k < 6; k++) bolt(g, 0.5 + 0.13 * Math.cos((k * Math.PI) / 3), 0.5 + 0.13 * Math.sin((k * Math.PI) / 3), 0.016);
    },
  },
  tyre: {
    w: 1, h: 1, ppm: 224, dirt: 0.5,
    draw(g) {
      circle(g, 0.5, 0.5, 0.5, '#0b0c0e');
      g.strokeStyle = '#24272b';
      g.lineWidth = 0.05;
      for (let k = 0; k < 36; k++) {
        const a = (k * Math.PI) / 18;
        g.beginPath();
        g.moveTo(0.5 + 0.43 * Math.cos(a), 0.5 + 0.43 * Math.sin(a));
        g.lineTo(0.5 + 0.497 * Math.cos(a + 0.05), 0.5 + 0.497 * Math.sin(a + 0.05));
        g.stroke();
      }
      ball(g, 0.5, 0.5, 0.43, 0x25282c, 0.18);
      g.strokeStyle = 'rgba(150,160,165,.22)';
      g.lineWidth = 0.014;
      for (const q of [0.4, 0.33]) {
        g.beginPath();
        g.arc(0.5, 0.5, q, 0, 7);
        g.stroke();
      }
      circle(g, 0.5, 0.5, 0.24, css(0x596267), 'rgba(0,0,0,.8)', 0.03);
      circle(g, 0.5, 0.5, 0.14, css(0x3a4145), 'rgba(0,0,0,.6)', 0.015);
      for (let k = 0; k < 6; k++) bolt(g, 0.5 + 0.19 * Math.cos((k * Math.PI) / 3), 0.5 + 0.19 * Math.sin((k * Math.PI) / 3), 0.017);
      circle(g, 0.5, 0.5, 0.07, '#0d0f10');
    },
  },
  roller: {
    w: 1, h: 1, ppm: 160, dirt: 0.4,
    draw(g) {
      circle(g, 0.5, 0.5, 0.5, '#15181a');
      g.strokeStyle = '#8d979b';
      g.lineWidth = 0.05;
      for (let k = 0; k < 18; k++) {
        const a = (k * Math.PI) / 9;
        g.beginPath();
        g.moveTo(0.5 + 0.38 * Math.cos(a), 0.5 + 0.38 * Math.sin(a));
        g.lineTo(0.5 + 0.49 * Math.cos(a), 0.5 + 0.49 * Math.sin(a));
        g.stroke();
      }
      ball(g, 0.5, 0.5, 0.39, 0x6c777c, 0.4);
      for (let k = 0; k < 3; k++) circle(g, 0.5 + 0.22 * Math.cos((k * Math.PI * 2) / 3), 0.5 + 0.22 * Math.sin((k * Math.PI * 2) / 3), 0.07, '#15191b');
      circle(g, 0.5, 0.5, 0.1, css(0xb4bcbf), 'rgba(0,0,0,.8)', 0.03);
    },
  },
  cart: {
    w: 1.6, h: 1.1, ppm: 160, dirt: 1,
    draw(g, w, h) {
      const q = g.createLinearGradient(0, h, 0, 0.24);
      q.addColorStop(0, css(0x8a5a3e));
      q.addColorStop(1, css(0x3f2a20));
      poly(g, [0, h, w, h, w - 0.16, 0.24, 0.16, 0.24], q, 'rgba(8,6,5,.8)', 0.03);
      plate(g, -0.01, h - 0.09, w + 0.02, 0.09, 0x77695f);
      for (const t of [0.2, 0.5, 0.8]) bar(g, w * t, h - 0.1, w * (0.5 + (t - 0.5) * 0.86), 0.26, 0.05, 0x6b4a38);
      for (let k = 0; k < 9; k++) bolt(g, 0.12 + (k * (w - 0.24)) / 8, h - 0.045, 0.016);
      plate(g, 0.1, 0.18, w - 0.2, 0.09, 0x3d4448);
      for (const x of [0.3, w - 0.3]) wheel(g, x, 0.18, 0.18);
    },
  },
  cone: {
    w: 0.56, h: 0.72, ppm: 160, dirt: 0.7,
    draw(g) {
      plate(g, 0, 0, 0.56, 0.07, 0x2b2e31);
      const q = g.createLinearGradient(0.1, 0, 0.46, 0);
      q.addColorStop(0, css(0xd2622c));
      q.addColorStop(0.35, css(0xf08a4c));
      q.addColorStop(1, css(0x7c2f14));
      poly(g, [0.1, 0.06, 0.46, 0.06, 0.31, 0.72, 0.25, 0.72], q);
      for (const [a, b] of [[0.24, 0.36], [0.45, 0.54]]) {
        const x = (y: number) => 0.1 + (0.15 * (y - 0.06)) / 0.66;
        poly(g, [x(a), a, 0.56 - x(a), a, 0.56 - x(b), b, x(b), b], 'rgba(232,230,220,.92)');
      }
    },
  },
  drum: {
    w: 0.62, h: 0.92, ppm: 160, dirt: 1,
    draw(g, w, h) {
      drumV(g, 0.01, 0, w - 0.02, h, 0x8a4430);
      for (const y of [0.02, 0.3, 0.6, h - 0.04]) {
        g.fillStyle = 'rgba(0,0,0,.42)';
        g.fillRect(0, y - 0.025, w, 0.025);
        g.fillStyle = 'rgba(255,220,200,.3)';
        g.fillRect(0, y, w, 0.018);
      }
    },
  },
  barrier: {
    w: 2.2, h: 0.95, ppm: 112, dirt: 0.8,
    draw(g, w, h) {
      const q = g.createLinearGradient(0, h, 0, 0);
      q.addColorStop(0, css(0xb3b0a5));
      q.addColorStop(1, css(0x5d5f5c));
      poly(g, [0, 0, w, 0, w, 0.2, w - 0.05, 0.34, w - 0.05, h, 0.05, h, 0.05, 0.34, 0, 0.2], q, 'rgba(10,12,12,.6)', 0.03);
      g.save();
      g.beginPath();
      g.rect(0.08, 0.44, w - 0.16, 0.36);
      g.clip();
      for (let k = -1; k < 6; k++) poly(g, [k * 0.46, 0.44, k * 0.46 + 0.24, 0.44, k * 0.46 + 0.5, 0.8, k * 0.46 + 0.26, 0.8], 'rgba(150,56,38,.85)');
      g.restore();
      g.fillStyle = 'rgba(255,255,255,.35)';
      g.fillRect(0.05, h - 0.03, w - 0.1, 0.03);
      for (const x of [0.4, w - 0.6]) plate(g, x, 0, 0.22, 0.09, 0x1a1c1d);
    },
  },
  forklift: {
    w: 2.9, h: 2.25, ppm: 112, dirt: 0.8,
    draw(g) {
      const c = 0xa4702c;
      bar(g, 2.2, 0.2, 2.2, 2.2, 0.11, 0x434b50);
      bar(g, 2.36, 0.2, 2.36, 1.9, 0.09, 0x59636a);
      plate(g, 2.36, 0.12, 0.54, 0.07, 0x4b5358);
      plate(g, 2.34, 0.12, 0.08, 0.6, 0x4b5358);
      bar(g, 0.7, 1.05, 0.86, 2.12, 0.08, 0x23282b);
      bar(g, 1.85, 0.95, 1.7, 2.12, 0.08, 0x23282b);
      plate(g, 0.72, 2.08, 1.16, 0.09, 0x2c3236);
      poly(g, [0.1, 0.4, 0.06, 1.02, 0.2, 1.14, 0.95, 1.14, 1.02, 0.74, 1.8, 0.74, 1.94, 1.0, 2.12, 1.0, 2.12, 0.38], css(c), 'rgba(8,8,8,.8)', 0.035);
      g.fillStyle = 'rgba(255,235,200,.28)';
      g.fillRect(0.2, 1.06, 0.74, 0.06);
      plate(g, 0.12, 0.48, 0.5, 0.34, darker(c, 0.35));
      plate(g, 0.98, 0.72, 0.5, 0.12, 0x24282a);
      plate(g, 0.92, 0.76, 0.12, 0.56, 0x24282a);
      bar(g, 1.7, 0.98, 1.52, 1.34, 0.045, 0x1c2022);
      wheel(g, 0.52, 0.3, 0.3);
      wheel(g, 1.78, 0.34, 0.34);
    },
  },
  floodlight: {
    w: 2.4, h: 7.2, ppm: 80, dirt: 0.4,
    draw(g, w, h) {
      truss(g, w / 2, 0.1, w / 2, h - 0.8, 0.34, 18, 0x4c565c, 0.075);
      plate(g, w / 2 - 0.55, 0, 1.1, 0.16, 0x33393d);
      plate(g, 0.1, h - 1.02, w - 0.2, 0.12, 0x3b4348);
      for (const y of [h - 0.86, h - 0.36])
        for (const x of [0.2, 1.28]) {
          plate(g, x, y - (y < h - 0.5 ? 0 : 0.02), 0.92, 0.42, 0x262c30);
          const q = g.createRadialGradient(x + 0.46, y + 0.2, 0, x + 0.46, y + 0.2, 0.5);
          q.addColorStop(0, '#fffdf2');
          q.addColorStop(0.5, '#ffe9b8');
          q.addColorStop(1, '#d9a860');
          g.fillStyle = q;
          g.fillRect(x + 0.06, y + 0.04, 0.8, 0.31);
          g.strokeStyle = 'rgba(80,60,30,.5)';
          g.lineWidth = 0.02;
          for (let k = 1; k < 4; k++) {
            g.beginPath();
            g.moveTo(x + 0.06 + k * 0.2, y + 0.04);
            g.lineTo(x + 0.06 + k * 0.2, y + 0.35);
            g.stroke();
          }
        }
    },
  },
  lamp: {
    w: 1.9, h: 6.4, ppm: 80, dirt: 0.4,
    draw(g, _w, h) {
      plate(g, 0.16, 0, 0.36, 0.42, 0x343c40);
      drumV(g, 0.27, 0.3, 0.14, h - 0.62, 0x4b565b);
      g.strokeStyle = '#1b2124';
      g.lineWidth = 0.15;
      g.beginPath();
      g.moveTo(0.34, h - 0.55);
      g.quadraticCurveTo(0.4, h - 0.08, 1.05, h - 0.1);
      g.stroke();
      g.strokeStyle = '#59666c';
      g.lineWidth = 0.08;
      g.stroke();
      poly(g, [0.95, h - 0.02, 1.75, h - 0.1, 1.82, h - 0.27, 0.92, h - 0.27], css(0x2f373b), 'rgba(0,0,0,.7)', 0.03);
      const q = g.createLinearGradient(0, h - 0.27, 0, h - 0.42);
      q.addColorStop(0, '#fff3cf');
      q.addColorStop(1, '#ffb45a');
      g.fillStyle = q;
      g.beginPath();
      g.ellipse(1.38, h - 0.27, 0.36, 0.13, 0, Math.PI, Math.PI * 2);
      g.fill();
    },
  },
  ladle: {
    w: 3.6, h: 4.2, ppm: 80, dirt: 0.9,
    draw(g) {
      for (const x of [0.45, 3.15]) {
        bar(g, x, 1.7, x, 4.2, 0.17, 0x5b656b);
        circle(g, x, 1.72, 0.3, css(0x3d4448), 'rgba(0,0,0,.8)', 0.05);
      }
      plate(g, 0.2, 3.62, 3.2, 0.3, 0x57483a);
      const q = g.createLinearGradient(0.5, 0, 3.1, 0);
      q.addColorStop(0, css(0x2b2522));
      q.addColorStop(0.3, css(0x6a5a50));
      q.addColorStop(0.55, css(0x4a3e38));
      q.addColorStop(1, css(0x1c1715));
      poly(g, [0.55, 2.55, 3.05, 2.55, 2.75, 0.2, 2.5, 0.05, 1.1, 0.05, 0.85, 0.2], q, 'rgba(0,0,0,.8)', 0.05);
      for (const y of [0.75, 1.62]) plate(g, 0.62 + (2.55 - y) * 0.03, y, 2.36 - (2.55 - y) * 0.06, 0.18, 0x53483f);
      for (let k = 0; k < 9; k++) for (const y of [0.84, 1.71]) bolt(g, 0.82 + k * 0.245, y, 0.035);
      const e = g.createLinearGradient(0, 2.78, 0, 2.4);
      e.addColorStop(0, '#fff2b8');
      e.addColorStop(0.5, '#ffb03a');
      e.addColorStop(1, '#d8480c');
      g.fillStyle = e;
      g.beginPath();
      g.ellipse(1.8, 2.55, 1.27, 0.17, 0, 0, 7);
      g.fill();
      g.strokeStyle = '#3a2c25';
      g.lineWidth = 0.09;
      g.beginPath();
      g.ellipse(1.8, 2.52, 1.29, 0.19, 0, Math.PI, Math.PI * 2);
      g.stroke();
      halo(g, 1.8, 2.8, 1.7, 0xff8a2a, 0.35);
    },
  },
  furnace: {
    w: 5.4, h: 5.4, ppm: 72, dirt: 0.9,
    draw(g, w, h) {
      poly(g, [0, 0, w, 0, w, 3.8, w - 1, h, 1, h, 0, 3.8], css(0x3a322e), 'rgba(0,0,0,.8)', 0.06);
      for (const y of [0.5, 1.9, 3.3]) plate(g, 0.05, y, w - 0.1, 0.32, 0x4b423c);
      for (let k = 0; k < 13; k++) for (const y of [0.66, 2.06, 3.46]) bolt(g, 0.3 + k * 0.4, y, 0.05);
      const door = () => {
        g.beginPath();
        g.moveTo(1.25, 0.55);
        g.lineTo(1.25, 2.4);
        g.arc(w / 2, 2.4, 1.45, Math.PI, 0, true);
        g.lineTo(4.15, 0.55);
        g.closePath();
      };
      door();
      g.strokeStyle = '#17110e';
      g.lineWidth = 0.55;
      g.stroke();
      g.strokeStyle = '#6a5c52';
      g.lineWidth = 0.34;
      g.stroke();
      const q = g.createRadialGradient(w / 2, 1.5, 0.1, w / 2, 1.8, 2.2);
      q.addColorStop(0, '#fff6cf');
      q.addColorStop(0.3, '#ffc14d');
      q.addColorStop(0.65, '#f2701a');
      q.addColorStop(1, '#7a1f06');
      door();
      g.fillStyle = q;
      g.fill();
      for (let k = 0; k < 4; k++) bar(g, 1.75 + k * 0.63, 0.55, 1.75 + k * 0.63, 3.5, 0.1, 0x1e1512);
      halo(g, w / 2, 1.8, 2.6, 0xff7a20, 0.3);
    },
  },
  scaffolding: {
    w: 4.2, h: 7.4, ppm: 72, dirt: 0.5,
    draw(g, w, h) {
      const c = 0x7b868b;
      const xs = [0.12, w / 2, w - 0.12];
      for (let k = 0; k < 3; k++) {
        const y = 0.15 + k * 2.35;
        for (const i of [0, 1]) {
          bar(g, xs[i], y, xs[i + 1], y + 2.2, 0.06, darker(c, 0.35));
          bar(g, xs[i + 1], y, xs[i], y + 2.2, 0.06, darker(c, 0.4));
        }
        bar(g, 0.05, y + 2.25, w - 0.05, y + 2.25, 0.09, c);
        plate(g, 0, y + 2.28, w, 0.12, 0x8a6b45);
        if (k < 2) bar(g, 0.05, y + 3.2, w - 0.05, y + 3.2, 0.055, c);
      }
      for (const x of xs) bar(g, x, 0, x, h - 0.15, 0.1, c);
      for (const x of xs) plate(g, x - 0.14, 0, 0.28, 0.07, 0x3c4347);
    },
  },
  girders: {
    w: 4.2, h: 1.2, ppm: 96, dirt: 0.8,
    draw(g, w) {
      const r = rng(2);
      for (let k = 0; k < 3; k++) {
        const y = 0.12 + k * 0.35;
        const o = r() * 0.3;
        plate(g, 0.05 + o, y, w - 0.5, 0.34, 0x5f3426, { bevel: 0.01 });
        plate(g, 0.05 + o, y + 0.27, w - 0.5, 0.075, 0x8f4b35);
        plate(g, 0.05 + o, y, w - 0.5, 0.075, 0x8f4b35);
      }
      for (const x of [0.75, 3]) {
        plate(g, x, 0, 0.18, 0.14, 0x7a5c3b);
        g.fillStyle = 'rgba(20,24,26,.9)';
        g.fillRect(x + 0.06, 0.1, 0.05, 1.08);
      }
    },
  },
  tyres: {
    w: 2.1, h: 1.25, ppm: 112, dirt: 0.5,
    draw(g) {
      const t = (x: number, y: number, r: number) => {
        circle(g, x, y, r, '#08090a');
        ball(g, x, y, r * 0.95, 0x2a2e32, 0.22);
        circle(g, x, y, r * 0.5, '#08090a', 'rgba(130,140,145,.25)', 0.02);
      };
      t(0.4, 0.38, 0.38);
      t(1.12, 0.38, 0.38);
      t(1.75, 0.34, 0.34);
      t(0.77, 0.9, 0.35);
      t(1.42, 0.86, 0.33);
    },
  },
  crane: {
    w: 40, h: 27, ppm: 32, dirt: 0.2,
    draw(g, w) {
      const c = 0x7d6a45;
      const x = 12;
      truss(g, x, 0, x, 21, 1.5, 15, c, 0.24);
      plate(g, x - 1.7, 0, 3.4, 0.9, 0x4b5053);
      truss(g, x, 21.6, w - 0.6, 21.6, 1.1, 26, c, 0.19);
      truss(g, x, 21.6, 1, 21.6, 1.1, 10, c, 0.19);
      poly(g, [x - 0.9, 21, x + 0.9, 21, x + 0.25, 26.6, x - 0.25, 26.6], css(darker(c, 0.2)), '#0a0c0d', 0.12);
      for (const [a, b] of [[x + 24, 22.2], [x + 12, 22.2], [1.6, 22.2]]) bar(g, x, 26.4, a, b, 0.07, 0x59646a);
      plate(g, x - 1.8, 19.6, 1.3, 1.7, 0x47525a);
      g.fillStyle = 'rgba(255,214,140,.9)';
      g.fillRect(x - 1.65, 20.3, 0.9, 0.75);
      for (let k = 0; k < 4; k++) plate(g, 1.1 + k * 0.95, 19, 0.85, 2.1, 0x5b5f60);
      bar(g, x + 17, 21, x + 17, 11.5, 0.06, 0x9aa4a8);
      plate(g, x + 16.6, 10.6, 0.8, 0.9, 0x8a6a30);
      circle(g, x, 26.75, 0.22, '#ff5238');
      circle(g, w - 0.6, 22.4, 0.2, '#ff5238');
    },
  },
  gantry: {
    w: 42, h: 27, ppm: 32, dirt: 0.25,
    draw(g) {
      const c = 0x355064;
      for (const [a, b] of [[14, 14.8], [26, 25.2]]) {
        bar(g, a, 0.4, b, 19, 0.95, c);
      }
      bar(g, 14.2, 6.5, 25.8, 6.5, 0.8, c);
      bar(g, 14.4, 6.8, 25.4, 18.6, 0.42, darker(c, 0.2));
      truss(g, 0.5, 19.6, 41.5, 19.6, 1.6, 30, c, 0.32);
      bar(g, 20, 19.5, 20, 26.3, 0.7, c);
      bar(g, 20, 26.2, 40.5, 20.6, 0.16, 0x7c8b92);
      bar(g, 20, 26.2, 30, 20.6, 0.16, 0x7c8b92);
      bar(g, 20, 26.2, 2, 20.6, 0.16, 0x7c8b92);
      plate(g, 15.2, 20.3, 5.4, 2.7, 0x46606f);
      g.fillStyle = 'rgba(255,205,130,.95)';
      for (let k = 0; k < 4; k++) g.fillRect(15.7 + k * 1.2, 21.3, 0.7, 0.8);
      plate(g, 32, 17.2, 2.2, 1.6, 0x4b6373);
      for (const x of [32.4, 33.7]) bar(g, x, 17.2, x, 11.8, 0.07, 0x9aa8ae);
      plate(g, 30.2, 9.2, 6, 2.6, 0x7a3627);
      for (const x of [12.8, 24.4]) {
        plate(g, x, 0.2, 2.8, 0.7, 0x2b3a44);
        for (const q of [0.5, 1.2, 1.9, 2.5]) circle(g, x + q, 0.24, 0.24, '#14191c');
      }
      circle(g, 20, 26.6, 0.25, '#ff5238');
      circle(g, 41.4, 20.6, 0.22, '#ff5238');
    },
  },
  signboard: {
    w: 2.6, h: 2.3, ppm: 112, dirt: 0.8,
    draw(g, w, h) {
      for (const x of [0.4, w - 0.4]) bar(g, x, 0, x, h - 0.2, 0.09, 0x4d565a);
      plate(g, 0, 0.95, w, h - 0.95, 0x7b4632, { bevel: 0.03 });
      g.strokeStyle = 'rgba(225,218,200,.5)';
      g.lineWidth = 0.035;
      g.strokeRect(0.1, 1.05, w - 0.2, h - 1.15);
      for (const x of [0.06, w - 0.06]) for (const y of [1.01, h - 0.06]) bolt(g, x, y, 0.03);
    },
  },
  arrow: {
    w: 2.5, h: 2.5, ppm: 112, dirt: 0.3,
    draw(g, w, h) {
      for (const x of [0.5, w - 0.5]) bar(g, x, 0, x, 1.15, 0.09, 0x4d565a);
      bar(g, 0.15, 0.06, w - 0.15, 0.06, 0.1, 0x3d4549);
      plate(g, 0, 1.05, w, h - 1.05, 0x181d20, { bevel: 0.035 });
      const cy = 1.05 + (h - 1.05) / 2;
      const p: [number, number][] = [];
      for (let k = 0; k < 7; k++) p.push([0.38 + k * 0.24, cy]);
      for (let k = 1; k < 4; k++) p.push([2.06 - k * 0.2, cy + k * 0.17], [2.06 - k * 0.2, cy - k * 0.17]);
      p.push([2.06, cy]);
      for (const [x, y] of p) {
        halo(g, x, y, 0.17, 0xffa63a, 0.7);
        circle(g, x, y, 0.07, '#ffe2a0');
      }
    },
  },
  generator: {
    w: 1.7, h: 1.35, ppm: 128, dirt: 0.7,
    draw(g, w) {
      plate(g, 0.05, 0, w - 0.1, 0.14, 0x2b3236);
      plate(g, 0.12, 0.14, 0.62, 1.05, 0x40525a);
      drumV(g, 0.74, 0.2, 0.7, 0.86, 0x8a5a34);
      g.fillStyle = 'rgba(40,18,6,.6)';
      for (let k = 0; k < 8; k++) g.fillRect(0.77 + k * 0.083, 0.22, 0.03, 0.82);
      plate(g, 1.44, 0.3, 0.16, 0.66, 0x4c5a60);
      circle(g, 0.43, 0.84, 0.22, '#e4e2d6', '#14181a', 0.04);
      for (let k = 0; k < 7; k++) {
        const a = Math.PI * (1.1 - k * 0.2);
        bar(g, 0.43 + 0.15 * Math.cos(a), 0.84 + 0.15 * Math.sin(a), 0.43 + 0.19 * Math.cos(a), 0.84 + 0.19 * Math.sin(a), 0.014, 0x222222);
      }
      for (const x of [0.25, 0.43, 0.61]) circle(g, x, 0.42, 0.045, '#1a1f22', 'rgba(255,255,255,.15)', 0.01);
      plate(g, 0.16, 1.19, 1.2, 0.07, 0x334046);
    },
  },
  tarp: {
    w: 3, h: 1.7, ppm: 104, dirt: 0.5,
    draw(g, w) {
      const q = g.createLinearGradient(0, 1.7, 0.6, 0);
      q.addColorStop(0, css(0x52768a));
      q.addColorStop(0.5, css(0x35556a));
      q.addColorStop(1, css(0x182a36));
      g.beginPath();
      g.moveTo(0, 0);
      g.bezierCurveTo(0.12, 0.7, 0.2, 1.2, 0.5, 1.38);
      g.quadraticCurveTo(0.9, 1.72, 1.3, 1.5);
      g.quadraticCurveTo(1.8, 1.32, 2.1, 1.46);
      g.quadraticCurveTo(2.72, 1.38, 2.8, 0.7);
      g.lineTo(w, 0);
      for (let k = 1; k < 10; k++) g.lineTo(w - k * 0.3, k % 2 ? 0.07 : 0);
      g.closePath();
      g.fillStyle = q;
      g.fill();
      g.save();
      g.clip();
      g.lineWidth = 0.05;
      for (const [x, d, a] of [[0.5, -0.3, 0.3], [0.95, 0.1, 0.22], [1.5, -0.2, 0.3], [2.05, 0.2, 0.25], [2.5, 0.25, 0.3]]) {
        g.strokeStyle = `rgba(8,18,26,${a})`;
        g.beginPath();
        g.moveTo(x, 1.6);
        g.quadraticCurveTo(x + d * 0.3, 0.8, x + d, 0);
        g.stroke();
        g.strokeStyle = `rgba(200,225,235,${a * 0.5})`;
        g.beginPath();
        g.moveTo(x + 0.06, 1.6);
        g.quadraticCurveTo(x + 0.06 + d * 0.3, 0.8, x + 0.06 + d, 0);
        g.stroke();
      }
      g.restore();
      for (const x of [0.8, 2.1]) {
        g.strokeStyle = '#b9ab8c';
        g.lineWidth = 0.035;
        g.beginPath();
        g.moveTo(x - 0.25, 0);
        g.quadraticCurveTo(x, 1, x + 0.05, 1.5);
        g.quadraticCurveTo(x + 0.2, 1, x + 0.35, 0);
        g.stroke();
      }
    },
  },
  fence: {
    w: 4, h: 2, ppm: 72, dirt: 0.2,
    draw(g, w, h) {
      g.save();
      g.beginPath();
      g.rect(0, 0.1, w, h - 0.18);
      g.clip();
      g.strokeStyle = 'rgba(150,164,168,.55)';
      g.lineWidth = 0.014;
      for (let k = -14; k < 32; k++) {
        g.beginPath();
        g.moveTo(k * 0.14, 0);
        g.lineTo(k * 0.14 + 2, 2);
        g.moveTo(k * 0.14, 2);
        g.lineTo(k * 0.14 + 2, 0);
        g.stroke();
      }
      g.restore();
      bar(g, 0, h - 0.06, w, h - 0.06, 0.05, 0x7d888c);
      bar(g, 0, 0.12, w, 0.12, 0.04, 0x7d888c);
      for (const x of [0.04, w / 2, w - 0.04]) bar(g, x, 0, x, h, 0.07, 0x7d888c);
    },
  },
  stack: {
    w: 4.4, h: 22, ppm: 40, dirt: 0.8,
    draw(g, w, h) {
      const q = g.createLinearGradient(0, 0, w, 0);
      q.addColorStop(0, css(0x2a1a15));
      q.addColorStop(0.3, css(0x7a4c3c));
      q.addColorStop(0.55, css(0x5a362b));
      q.addColorStop(1, css(0x1b110e));
      poly(g, [0.1, 0, w - 0.1, 0, w - 0.9, h, 0.9, h], q);
      g.fillStyle = 'rgba(12,8,6,.35)';
      for (let y = 0.6; y < h; y += 0.62) g.fillRect(0, y, w, 0.06);
      for (const y of [5, 11, 17, h - 0.6]) {
        const i = (y / h) * 0.8 + 0.05;
        plate(g, i, y, w - i * 2, 0.4, 0x4c4643);
      }
      g.fillStyle = 'rgba(200,190,180,.55)';
      for (const y of [18, 19.6]) g.fillRect(0.85, y, w - 1.7, 0.7);
      circle(g, w / 2, h - 0.2, 0.16, '#ff5a3c');
    },
  },
  ship: {
    w: 66, h: 21, ppm: 24, dirt: 0.5,
    draw(g, w) {
      const q = g.createLinearGradient(0, 7.6, 0, 0);
      q.addColorStop(0, css(0x46525a));
      q.addColorStop(0.62, css(0x232d34));
      q.addColorStop(0.63, css(0x5a2a22));
      q.addColorStop(1, css(0x2c1411));
      poly(g, [1.5, 0, w - 5, 0, w, 8.4, w - 9, 7.4, 1, 7.4, 0, 5.4], q);
      g.fillStyle = 'rgba(210,216,212,.45)';
      g.fillRect(1, 6.9, w - 9, 0.18);
      const r = rng(14);
      const P = [0x7a3a2c, 0x35565a, 0x8c8a7e, 0x7c4a28, 0x3d4b53, 0x55282f, 0x4e503a, 0x2c394c];
      for (let i = 0; i < 7; i++) {
        const n = 2 + Math.floor(r() * 3);
        for (let k = 0; k < n; k++) for (let j = 0; j < 1; j++) plate(g, 15 + i * 6.3, 7.4 + k * 2.6, 6.1, 2.55, P[Math.floor(r() * 8)], { bevel: 0.08 });
      }
      plate(g, 3, 7.4, 9.5, 9.6, 0x9a9b93);
      plate(g, 2.2, 14.2, 11, 2.2, 0xaaaaa0);
      g.fillStyle = 'rgba(255,210,140,.95)';
      for (let k = 0; k < 11; k++) g.fillRect(2.8 + k * 0.92, 15, 0.6, 0.75);
      for (let y = 8.6; y < 13.4; y += 1.6) for (let k = 0; k < 7; k++) if (r() > 0.35) g.fillRect(3.9 + k * 1.2, y, 0.5, 0.5);
      plate(g, 5.2, 17, 3.4, 3.2, 0x7a3a2c);
      bar(g, 10.8, 17, 10.8, 20.6, 0.16, 0x6b767b);
      circle(g, 10.8, 20.7, 0.2, '#ff6a48');
    },
  },
  // six alvéoles de la tour en chantier (3 × 2, 3,4 × 2,3 m chacune) : c'est la façade du monde 3
  bays: {
    w: 10.2, h: 4.6, ppm: 96, dirt: 0,
    draw(g) {
      for (let i = 0; i < 6; i++) {
        g.save();
        g.translate((i % 3) * 3.4, Math.floor(i / 3) * 2.3);
        g.beginPath();
        g.rect(0, 0, 3.4, 2.3);
        g.clip();
        bay(g, i);
        g.restore();
      }
    },
  },
  cables: {
    w: 5, h: 1.8, ppm: 72, dirt: 0,
    draw(g, w, h) {
      const r = rng(6);
      for (let k = 0; k < 6; k++) {
        const s = 0.5 + r() * 1.1;
        g.strokeStyle = k % 3 === 1 ? '#3b2620' : '#15191c';
        g.lineWidth = 0.05 + r() * 0.05;
        g.beginPath();
        g.moveTo(0, h - 0.05 - r() * 0.15);
        g.bezierCurveTo(w * 0.3, h - s * 1.3, w * 0.7, h - s * 1.3, w, h - 0.05 - r() * 0.15);
        g.stroke();
        g.strokeStyle = 'rgba(190,205,210,.25)';
        g.lineWidth = 0.014;
        g.stroke();
      }
    },
  },
  chain: {
    w: 0.24, h: 4, ppm: 72, dirt: 0.3,
    draw(g, w, h) {
      for (let k = 0; k < h / 0.25; k++) {
        const y = h - 0.14 - k * 0.25;
        g.lineWidth = 0.055;
        for (const c of ['#0b0d0f', '#7f8a8f']) {
          g.strokeStyle = c;
          g.beginPath();
          if (k % 2) {
            g.moveTo(w / 2, y + 0.12);
            g.lineTo(w / 2, y - 0.12);
          } else g.ellipse(w / 2, y, 0.07, 0.14, 0, 0, 7);
          g.stroke();
          g.lineWidth = 0.036;
        }
      }
    },
  },
};

/** Salissure générale : coulures sombres et rouille posées uniquement sur la matière déjà dessinée. */
let grime: HTMLCanvasElement | null = null;
function grimeOf(n: Fields): HTMLCanvasElement {
  if (grime) return grime;
  const [c, g] = canvas(256, 256);
  const im = g.createImageData(256, 256);
  for (let y = 0, i = 0; y < 256; y++)
    for (let x = 0; x < 256; x++, i += 4) {
      const a = n.at(n.mid, x * 2, y * 2);
      const s = n.stretch(n.mid, x * 2, y * 2, 1, 0.15, 60, 0);
      const f = n.at(n.fine, x * 2, y * 2);
      const rust = Math.max(0, a - 0.6) * 2.4;
      const dark = Math.max(0, s - 0.45) * 0.9 + (f - 0.5) * 0.35;
      im.data[i] = 70 * rust;
      im.data[i + 1] = 34 * rust;
      im.data[i + 2] = 18 * rust;
      im.data[i + 3] = 255 * Math.min(0.75, Math.max(0, rust * 0.6 + dark * 0.7));
    }
  g.putImageData(im, 0, 0);
  grime = c;
  return c;
}

export function renderArt(a: Art, n: Fields): HTMLCanvasElement {
  // marge d'un pixel : évite les franges au bord quand la texture est réduite
  const pad = 2;
  const [c, g] = canvas(a.w * a.ppm + pad * 2, a.h * a.ppm + pad * 2);
  g.setTransform(a.ppm, 0, 0, -a.ppm, pad, c.height - pad);
  a.draw(g, a.w, a.h);
  if (a.dirt) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.globalAlpha = a.dirt * 0.8;
    const p = g.createPattern(grimeOf(n), 'repeat')!;
    g.fillStyle = p;
    g.fillRect(0, 0, c.width, c.height);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }
  return c;
}
