import { canvas, chipMask } from './noise';

/**
 * L'illustration du titre est une seule image. Pour que son conteneur se balance vraiment et porte le titre,
 * on la sépare en deux à l'exécution : un fond où le ciel est rebouché, et un calque découpé (élingues et
 * conteneur) sur lequel MOTO-COOP est peint en suivant la perspective et les ondulations de la tôle.
 * Toutes les coordonnées sont mesurées sur un cadrage de 1344 × 756 ; l'image livrée peut être plus grande, à la même forme.
 */
export const ART = {
  w: 1344,
  h: 756,
  /** l'essentiel, à garder à l'écran : conteneur et motos */
  focus: { x: 636, y: 66, w: 482, h: 622 },
  /** axe du balancement : l'anneau du crochet */
  pivot: { x: 855, y: 108 },
  /** calque mobile */
  layer: { x: 624, y: 100, w: 500, h: 304 },
} as const;

/** Contour des élingues et du conteneur, un peu large : la marge emporte le ciel avec elle, sans liseré. */
const CUT = [855, 101, 1100, 212, 1113, 226, 1114, 366, 742, 402, 642, 394, 637, 250, 648, 240, 846, 112];
/** Flanc à peindre : x gauche/droite, puis y haut et bas à chaque bout (les montants sont verticaux). */
const SIDE = { x0: 652, x1: 1026, top0: 268, top1: 220, bot0: 380, bot1: 343 };

const inside = (p: readonly number[], x: number, y: number): boolean => {
  let c = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [p[i], p[i + 1], p[j], p[j + 1]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

/** pixels de l'image livrée par unité de mesure */
const density = (img: HTMLImageElement): number => (img.naturalWidth || ART.w) / ART.w;

/** Fond : sous le calque mobile, chaque colonne est refaite d'un fondu entre le ciel du dessus et la brume du dessous. */
export function paintBack(img: HTMLImageElement): HTMLCanvasElement {
  const z = density(img);
  const px = (v: number) => Math.round(v * z);
  const [c, g] = canvas(px(ART.w), px(ART.h));
  g.drawImage(img, 0, 0, c.width, c.height);
  const { x, y, w, h } = ART.layer;
  const X = px(x - 4);
  const Y = px(y - 30);
  const W = px(w + 8);
  const d = g.getImageData(X, Y, W, px(h + 60));
  const at = (i: number, j: number) => (j * W + i) * 4;
  for (let i = 0; i < W; i++) {
    let a = -1;
    let b = -1;
    for (let j = 0; j < d.height; j++)
      if (inside(CUT, (X + i + 0.5) / z, (Y + j + 0.5) / z)) {
        if (a < 0) a = j;
        b = j;
      }
    if (a < 0) continue;
    // moyenne de quelques pixels voisins : un grain isolé ferait une traînée verticale
    const mean = (j0: number, k: number) => {
      let s = 0;
      let n = 0;
      for (let q = -3; q <= 3; q++)
        for (let p = 0; p < 5; p++) {
          const ii = Math.min(W - 1, Math.max(0, i + q));
          const jj = Math.min(d.height - 1, Math.max(0, j0 + p));
          s += d.data[at(ii, jj) + k];
          n++;
        }
      return s / n;
    };
    const up = [0, 1, 2].map((k) => mean(a - px(7), k));
    const down = [0, 1, 2].map((k) => mean(b + px(3), k));
    for (let j = a - 1; j <= b + 1; j++) {
      const t = (j - a) / Math.max(1, b - a);
      const s = t * t * (3 - 2 * t);
      for (let k = 0; k < 3; k++) d.data[at(i, j) + k] = up[k] + (down[k] - up[k]) * s;
    }
  }
  g.putImageData(d, X, Y);
  return c;
}

/** Calque mobile, à l'échelle k : le titre y est peint net même si l'illustration est agrandie. */
export function paintSwing(img: HTMLImageElement, text: string, k: number): HTMLCanvasElement {
  const L = ART.layer;
  const [c, g] = canvas(L.w * k, L.h * k);
  g.imageSmoothingQuality = 'high';
  g.save();
  g.beginPath();
  for (let i = 0; i < CUT.length; i += 2) g.lineTo((CUT[i] - L.x) * k, (CUT[i + 1] - L.y) * k);
  g.clip();
  const z = density(img);
  g.drawImage(img, L.x * z, L.y * z, L.w * z, L.h * z, 0, 0, c.width, c.height);
  g.restore();

  // pochoir à plat, puis déformé colonne par colonne : les montants étant verticaux, c'est exact
  const fw = (SIDE.x1 - SIDE.x0) * k;
  const fh = (SIDE.bot0 - SIDE.top0) * k;
  const [flat, f] = canvas(fw, fh);
  let px = fh * 0.8;
  const font = () => (f.font = `900 ${px}px 'Big Shoulders Stencil'`);
  font();
  const room = fw * 0.94;
  const m0 = f.measureText(text).width;
  if (m0 > room) {
    px *= room / m0;
    font();
  }
  const m = f.measureText(text);
  f.textAlign = 'center';
  f.fillStyle = '#eceee6';
  f.fillText(text, fw / 2, fh / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  f.globalCompositeOperation = 'destination-in';
  const mw = 700;
  f.drawImage(chipMask(mw, (mw * fh) / fw, 44, 0.14, 0.13), 0, 0, fw, fh);

  const [, w] = canvas(c.width, c.height);
  for (let x = 0; x < fw; x++) {
    const t = x / fw;
    const top = SIDE.top0 + (SIDE.top1 - SIDE.top0) * t;
    const bot = SIDE.bot0 + (SIDE.bot1 - SIDE.bot0) * t;
    w.drawImage(flat, x, 0, 1, fh, (SIDE.x0 - L.x) * k + x, (top - L.y) * k, 1.4, (bot - top) * k);
  }

  // la peinture garde l'ombre des ondulations : luminance de la tôle, recentrée, multipliée par l'encre
  const under = g.getImageData(0, 0, c.width, c.height);
  const ink = w.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < ink.data.length; i += 4) {
    const a = (ink.data[i + 3] / 255) * 0.93;
    if (a === 0) continue;
    const lum = (under.data[i] * 0.5 + under.data[i + 1] * 0.35 + under.data[i + 2] * 0.15) / 88;
    const lit = Math.min(1.12, 0.34 + 0.62 * lum);
    for (let q = 0; q < 3; q++) under.data[i + q] = under.data[i + q] * (1 - a) + Math.min(255, ink.data[i + q] * lit * [1, 0.95, 0.88][q]) * a;
  }
  g.putImageData(under, 0, 0);
  return c;
}

/** Cadrage : échelle et décalage pour couvrir l'écran en gardant l'essentiel dans la zone libre. */
export function frame(W: number, H: number): { k: number; x: number; y: number } {
  const F = ART.focus;
  const upright = H > W;
  // paysage : le menu occupe le tiers gauche ; portrait : il occupe la moitié basse
  // (sur un petit téléphone, le menu garde sa largeur : le conteneur se pousse)
  const left = Math.max(W * 0.37, Math.min(345, W * 0.52));
  const zone = upright ? { x: W * 0.03, y: 0, w: W * 0.94, h: H * 0.5 } : { x: left, y: H * 0.015, w: W * 0.97 - left, h: H * 0.97 };
  const fit = Math.min(zone.w / F.w, zone.h / F.h);
  const k = Math.max(fit, W / ART.w, upright ? 0 : H / ART.h);
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const x = clamp(zone.x + zone.w / 2 - (F.x + F.w / 2) * k, W - ART.w * k, 0);
  const y = clamp(zone.y + zone.h / 2 - (F.y + F.h / 2) * k, upright ? -1e9 : H - ART.h * k, 0);
  return { k, x, y };
}
