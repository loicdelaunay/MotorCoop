import { canvas, FIELD, rng, type Fields } from './noise';

/**
 * Matières de secours, dessinées au pixel et raccordables. Elles servent tant que les images générées
 * (tex/<nom>) ne sont pas là ; leur échelle en mètres est la même (SKIN_LOOK.m).
 */
type Px = (x: number, y: number, o: Float32Array) => void;
const S = FIELD;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const sm = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** 1 au centre d'un trait de demi-largeur w autour de 0, à période p */
const groove = (v: number, p: number, w: number) => {
  const m = ((v % p) + p) % p;
  const d = Math.min(m, p - m);
  return 1 - sm(w * 0.5, w * 1.5, d);
};
const hash = (x: number, y: number) => {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function paint(f: Px, after?: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const [c, g] = canvas(S, S);
  const im = g.createImageData(S, S);
  const o = new Float32Array(3);
  for (let y = 0, i = 0; y < S; y++)
    for (let x = 0; x < S; x++, i += 4) {
      f(x, y, o);
      im.data[i] = o[0] * 255;
      im.data[i + 1] = o[1] * 255;
      im.data[i + 2] = o[2] * 255;
      im.data[i + 3] = 255;
    }
  g.putImageData(im, 0, 0);
  after?.(g);
  return c;
}
const grey = (o: Float32Array, v: number, r = 1, g = 1, b = 1) => {
  o[0] = v * r;
  o[1] = v * g;
  o[2] = v * b;
};
const blend = (o: Float32Array, r: number, g: number, b: number, t: number) => {
  o[0] += (r - o[0]) * t;
  o[1] += (g - o[1]) * t;
  o[2] += (b - o[2]) * t;
};
/** tête de rivet ou de boulon : bille éclairée d'en haut à gauche */
function rivet(g: CanvasRenderingContext2D, x: number, y: number, r: number, light = 'rgba(255,255,255,.35)', dark = 'rgba(0,0,0,.55)'): void {
  g.fillStyle = dark;
  g.beginPath();
  g.arc(x + r * 0.25, y + r * 0.35, r * 1.15, 0, 7);
  g.fill();
  const q = g.createRadialGradient(x - r * 0.35, y - r * 0.4, 0, x, y, r);
  q.addColorStop(0, light);
  q.addColorStop(1, 'rgba(0,0,0,.2)');
  g.fillStyle = q;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
}

export const TILES: Record<string, (n: Fields) => HTMLCanvasElement> = {
  // béton banché : panneaux de 2 × 1 m, trous de serrage, coulures de rouille
  concrete: (n) =>
    paint(
      (x, y, o) => {
        const a = n.at(n.soft, x, y);
        const s = n.stretch(n.mid, x, y, 1, 0.09, 0, 40);
        const c = n.at(n.fine, x, y);
        const panel = hash(Math.floor(x / 256) + (Math.floor(y / 128) % 2) * 7, Math.floor(y / 128));
        let v = 0.5 + (a - 0.5) * 0.3 + (c - 0.5) * 0.12 + (panel - 0.5) * 0.06 - sm(0.52, 0.8, s) * 0.13;
        const seam = Math.max(groove(x, 256, 1.6), groove(y, 128, 1.6));
        v *= 1 - 0.5 * seam;
        v += 0.09 * Math.max(groove(x - 3, 256, 1), groove(y - 3, 128, 1));
        const pit = n.at(n.fine, x * 2 + 91, y * 2 + 17);
        if (pit > 0.8) v *= 0.8;
        const crack = Math.abs(n.at(n.mid, x + 200, y + 71) - 0.5);
        if (crack < 0.006 && a > 0.5) v *= 0.55;
        grey(o, v, 0.98, 1, 0.98);
        const rust = sm(0.66, 0.9, s) * sm(0.4, 0.8, n.at(n.soft, x + 140, y + 220));
        blend(o, 0.42, 0.27, 0.16, rust * 0.55);
      },
      (g) => {
        for (const px of [44, 212, 300, 468]) for (const py of [32, 96, 160, 224, 288, 352, 416, 480]) if (hash(px, py) > 0.3) rivet(g, px, py, 4.2, 'rgba(0,0,0,.35)', 'rgba(0,0,0,.35)');
      },
    ),
  asphalt: (n) =>
    paint((x, y, o) => {
      const a = n.at(n.soft, x + 60, y + 300);
      const c = n.at(n.fine, x * 2, y * 2);
      const d = hash(x >> 1, y >> 1);
      let v = 0.265 + (a - 0.5) * 0.14 + (c - 0.5) * 0.14 + (d > 0.93 ? 0.1 : 0) - (d < 0.05 ? 0.07 : 0);
      const patch = sm(0.58, 0.61, n.at(n.soft, x + 30, y + 90));
      v *= 1 - patch * 0.24;
      const crack = Math.abs(n.at(n.mid, x + 33, y + 120) - 0.52);
      if (crack < 0.008) v *= 0.5;
      grey(o, v, 0.98, 1.0, 1.05);
    }),
  brick: (n) =>
    paint((x, y, o) => {
      const rows = 32;
      const row = Math.floor((y / S) * rows);
      const off = row % 2 ? S / 20 : 0;
      const bx = (x + off) / (S / 10);
      const by = (y / S) * rows;
      const col = Math.floor(bx) % 10;
      const fx = bx - Math.floor(bx);
      const fy = by - Math.floor(by);
      const h = hash(col + 3, row);
      const a = n.at(n.soft, x, y);
      const c = n.at(n.fine, x, y);
      const m = Math.max(1 - sm(0.02, 0.05, Math.min(fx, 1 - fx)), 1 - sm(0.06, 0.15, Math.min(fy, 1 - fy)));
      const v = 0.72 + (h - 0.5) * 0.44 + (c - 0.5) * 0.34 + (a - 0.5) * 0.4;
      o[0] = 0.5 * v;
      o[1] = 0.245 * v * (0.9 + h * 0.2);
      o[2] = 0.19 * v;
      if (h > 0.86) blend(o, 0.16, 0.13, 0.12, 0.65);
      if (fy < 0.25 && m < 0.4) blend(o, 0.8, 0.5, 0.4, 0.12);
      blend(o, 0.25 + c * 0.08, 0.235 + c * 0.08, 0.215 + c * 0.07, m * 0.88);
      const soot = sm(0.55, 0.85, n.stretch(n.mid, x, y, 1, 0.2, 0, 60));
      blend(o, 0.09, 0.08, 0.08, soot * 0.5);
    }),
  dirt: (n) =>
    paint(
      (x, y, o) => {
        const a = n.at(n.soft, x, y);
        const c = n.at(n.fine, x, y);
        const st = 0.5 + 0.5 * Math.sin((y / S) * Math.PI * 2 * 5 + (n.at(n.soft, x, 90) - 0.5) * 6);
        const v = 0.72 + (a - 0.5) * 0.6 + (c - 0.5) * 0.4 + (st - 0.5) * 0.16;
        o[0] = 0.46 * v;
        o[1] = 0.335 * v;
        o[2] = 0.225 * v;
      },
      (g) => {
        const r = rng(5);
        for (let i = 0; i < 210; i++) {
          const x = r() * S;
          const y = r() * S;
          const w = 2 + r() * r() * 13;
          const t = 70 + r() * 80;
          for (const dx of [0, S, -S])
            for (const dy of [0, S, -S]) {
              if (x + dx < -20 || x + dx > S + 20 || y + dy < -20 || y + dy > S + 20) continue;
              g.save();
              g.translate(x + dx, y + dy);
              g.rotate(i);
              g.fillStyle = 'rgba(20,12,6,.5)';
              g.beginPath();
              g.ellipse(1.5, 2, w, w * 0.7, 0, 0, 7);
              g.fill();
              g.fillStyle = `rgb(${t + 14},${t + 4},${t - 10})`;
              g.beginPath();
              g.ellipse(0, 0, w, w * 0.66, 0, 0, 7);
              g.fill();
              g.fillStyle = 'rgba(255,240,215,.2)';
              g.beginPath();
              g.ellipse(-w * 0.2, -w * 0.2, w * 0.55, w * 0.3, 0, 0, 7);
              g.fill();
              g.restore();
            }
        }
      },
    ),
  // laitier refroidi : croûte noire, veines encore rouges (lues comme braises par le nuanceur)
  slag: (n) =>
    paint((x, y, o) => {
      const a = n.at(n.mid, x, y);
      const b = n.at(n.soft, x + 77, y + 31);
      const c = n.at(n.fine, x, y);
      const v = 0.185 + (a - 0.5) * 0.24 + (c - 0.5) * 0.12;
      grey(o, Math.max(0.05, v), 1.08, 1, 0.98);
      const vein = 1 - sm(0.0, 0.034, Math.abs(b - 0.5) + (a - 0.5) * 0.03);
      const hot = vein * sm(0.42, 0.7, n.at(n.soft, x + 260, y + 170));
      blend(o, 0.95, 0.33, 0.06, hot * 0.92);
    }),
  steel: (n) =>
    paint(
      (x, y, o) => {
        const p = hash(Math.floor(x / 256), Math.floor(y / 256) + 4);
        const br = n.stretch(n.fine, x, y, 0.15, 2, 0, 0);
        const a = n.at(n.soft, x + 9, y + 50);
        let v = 0.41 + (p - 0.5) * 0.07 + (br - 0.5) * 0.09 + (a - 0.5) * 0.14;
        const seam = Math.max(groove(x, 256, 1.8), groove(y, 256, 1.8));
        v *= 1 - 0.62 * seam;
        v += 0.12 * Math.max(groove(x - 4, 256, 1), groove(y - 4, 256, 1));
        grey(o, v, 0.93, 1, 1.05);
        const rust = sm(0.6, 0.86, n.stretch(n.mid, x, y, 1, 0.45, 80, 0)) * 0.7 + seam * 0.25;
        blend(o, 0.36, 0.19, 0.1, rust * 0.75);
      },
      (g) => {
        for (let q = 0; q < 2; q++)
          for (let p = 0; p < 2; p++)
            for (let k = 0; k < 6; k++) {
              const t = 21 + k * 42.6;
              rivet(g, p * 256 + t, q * 256 + 13, 4);
              rivet(g, p * 256 + t, q * 256 + 243, 4);
            }
        const r = rng(9);
        g.lineWidth = 1;
        for (let i = 0; i < 34; i++) {
          const x = r() * S;
          const y = r() * S;
          g.strokeStyle = `rgba(230,240,245,${0.06 + r() * 0.14})`;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + (r() - 0.3) * 70, y + (r() - 0.5) * 22);
          g.stroke();
        }
      },
    ),
  grate: (n) =>
    paint((x, y, o) => {
      const bar = groove(x, 21.333, 3.4);
      const flat = groove(y, 85.333, 6);
      const a = n.at(n.soft, x, y);
      const hx = (((x % 21.333) + 21.333) % 21.333) / 21.333;
      const v = Math.max(bar * (hx < 0.5 ? 0.42 : 0.6), flat * 0.56) * (0.8 + a * 0.4);
      grey(o, 0.045 + v, 0.95, 1.02, 1.04);
      if (v > 0.2) blend(o, 0.36, 0.2, 0.11, sm(0.62, 0.85, n.at(n.mid, x, y)) * 0.5);
    }),
  container: (n) =>
    paint((x, y, o) => {
      const a = n.at(n.soft, x, y);
      const s = n.stretch(n.mid, x, y, 1, 0.12, 0, 0);
      const c = n.at(n.fine, x, y);
      grey(o, 0.72 + (a - 0.5) * 0.18 + (c - 0.5) * 0.06 - sm(0.55, 0.85, s) * 0.13, 1, 0.995, 0.98);
      const chip = sm(0.72, 0.8, n.at(n.mid, x + 44, y + 10)) * sm(0.4, 0.6, c);
      blend(o, 0.42, 0.25, 0.16, chip * 0.6);
      const run = sm(0.66, 0.9, n.stretch(n.mid, x, y, 1, 0.08, 99, 200));
      blend(o, 0.42, 0.25, 0.16, run * 0.45);
    }),
  wood: (n) =>
    paint(
      (x, y, o) => {
        const ph = 64;
        const k = Math.floor(y / ph);
        const fy = (y % ph) / ph;
        const cut = (k * 197 + 60) % S;
        const h = hash(k, 3 + (x > cut ? 1 : 0));
        const g = n.stretch(n.fine, x, y, 0.12, 1.3, k * 91, 0);
        const g2 = n.stretch(n.mid, x, y, 0.2, 1.1, k * 57, 0);
        let v = 0.7 + (h - 0.5) * 0.3 + (g - 0.5) * 0.36 + (g2 - 0.5) * 0.36;
        const gap = Math.max(1 - sm(0.02, 0.07, Math.min(fy, 1 - fy)), groove(x - cut, S, 1.6));
        v *= 1 - gap * 0.78;
        if (fy > 0.06 && fy < 0.13) v *= 1.16;
        o[0] = 0.56 * v;
        o[1] = 0.41 * v;
        o[2] = 0.27 * v;
        blend(o, 0.36, 0.35, 0.33, sm(0.45, 0.8, n.at(n.soft, x, y)) * 0.42 * (1 - gap));
      },
      (g) => {
        for (let k = 0; k < 8; k++) {
          const cut = (k * 197 + 60) % S;
          for (const x of [cut - 9, cut + 9, (cut + 250) % S]) for (const y of [16, 48]) rivet(g, x, k * 64 + y, 2.4, 'rgba(210,215,220,.35)', 'rgba(0,0,0,.6)');
        }
      },
    ),
  scaffold: (n) =>
    paint(
      (x, y, o) => {
        const k = Math.floor(y / 128);
        const px = (x + (k % 2) * 128) % S;
        const h = hash(Math.floor(px / 256), k + 20);
        const g = n.stretch(n.fine, x, y, 0.1, 0.9, 0, k * 60);
        const a = n.at(n.soft, x + 20, y + 44);
        let v = 0.74 + (h - 0.5) * 0.24 + (g - 0.5) * 0.22 + (a - 0.5) * 0.3;
        const seam = Math.max(groove(px, 256, 1.8), groove(y, 128, 1.8));
        v *= 1 - seam * 0.7;
        o[0] = 0.55 * v;
        o[1] = 0.43 * v;
        o[2] = 0.29 * v;
        const splash = sm(0.66, 0.72, n.at(n.mid, x + 130, y + 210));
        blend(o, 0.6, 0.6, 0.58, splash * 0.66);
      },
      (g) => {
        for (let q = 0; q < 4; q++) for (let p = 0; p < 2; p++) for (const [dx, dy] of [[14, 14], [242, 14], [14, 114], [242, 114]]) rivet(g, (p * 256 + dx + (q % 2) * 128) % S, q * 128 + dy, 2.6, 'rgba(210,215,220,.4)', 'rgba(0,0,0,.6)');
      },
    ),
  wet: (n) =>
    paint((x, y, o) => {
      const a = n.at(n.soft, x + 5, y + 5);
      const c = n.at(n.fine, x, y);
      const drip = sm(0.6, 0.8, n.stretch(n.mid, x, y, 1, 0.05, 0, 12));
      const v = 0.25 + (a - 0.5) * 0.16 + (c - 0.5) * 0.04 + drip * 0.1;
      grey(o, v, 0.86, 1.0, 1.1);
      const seam = Math.max(groove(x, 256, 1.6), groove(y, 256, 1.6));
      blend(o, 0.07, 0.09, 0.1, seam * 0.7);
    }),
  tire: (n) =>
    paint((x, y, o) => {
      const row = Math.floor(y / 64);
      const sh = row % 2 ? 32 : 0;
      const bx = (x + sh + (y % 64) * 0.35) % 64;
      const by = y % 64;
      const e = Math.min(bx, 64 - bx, by, 64 - by);
      const lug = sm(4, 9, e);
      const c = n.at(n.fine, x, y);
      const a = n.at(n.soft, x, y);
      let v = 0.055 + lug * (0.115 + (c - 0.5) * 0.05 + (a - 0.5) * 0.06);
      if (lug > 0.2 && by < 16) v += 0.05;
      grey(o, v, 1, 1, 1.03);
      blend(o, 0.3, 0.25, 0.19, sm(0.6, 0.85, a) * 0.28);
    }),
  hazard: (n) =>
    paint((x, y, o) => {
      const d = (((x + y) % 128) + 128) % 128;
      const c = n.at(n.fine, x, y);
      const a = n.at(n.soft, x, y);
      const y1 = sm(0, 2, d) * (1 - sm(64, 66, d));
      const v = 0.84 + (a - 0.5) * 0.34 + (c - 0.5) * 0.12;
      o[0] = 0.1 * v;
      o[1] = 0.1 * v;
      o[2] = 0.1 * v;
      blend(o, 0.8 * v, 0.55 * v, 0.12 * v, y1);
      const chip = sm(0.62, 0.68, n.at(n.mid, x + 77, y + 200));
      blend(o, 0.31, 0.27, 0.24, chip * 0.85);
    }),
  beam: (n) =>
    paint((x, y, o) => {
      const a = n.at(n.soft, x + 111, y + 9);
      const c = n.at(n.fine, x, y);
      const s = n.stretch(n.mid, x, y, 1, 0.1, 0, 44);
      grey(o, 0.7 + (a - 0.5) * 0.2 + (c - 0.5) * 0.08 - sm(0.6, 0.9, s) * 0.16, 1, 0.99, 0.97);
      const chip = sm(0.68, 0.73, n.at(n.mid, x * 2 + 12, y * 2 + 99));
      blend(o, 0.3, 0.17, 0.11, chip * 0.85);
    }),
};
