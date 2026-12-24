import type { WorldId } from '@shared/types';
import { ART, bar, circle, halo, plate, poly, truss } from './art';
import { canvas, FIELD, rng, type Fields } from './noise';
import { css, mixHex } from './theme';

/**
 * Décors de fond de secours : un ciel opaque et trois bandes par monde, posées par leur bord bas et répétées en miroir.
 * Remplacés par bg/<monde>-sky|far|mid|near dès qu'ils existent, avec la même convention de cadrage :
 * l'horizon du ciel est au bas de son dernier cinquième.
 */
type G = CanvasRenderingContext2D;
export type StripLayer = 'far' | 'mid' | 'near';
export const SKY_W = 1280;
export const SKY_H = 720;
export const STRIP_W = 2048;
export const STRIP_H = 512;

const stops = (g: G, h: number, list: [number, string][]): CanvasGradient => {
  const q = g.createLinearGradient(0, 0, 0, h);
  for (const [t, c] of list) q.addColorStop(t, c);
  return q;
};

/** Nuages : bruit étiré, éclairé par-dessous selon l'altitude. shade(d, y) renvoie [r, g, b, alpha] 0..255. */
function clouds(g: G, n: Fields, kx: number, ky: number, seed: number, shade: (d: number, rel: number, y: number) => [number, number, number, number]): void {
  const w = SKY_W / 4;
  const h = SKY_H / 4;
  const [c, q] = canvas(w, h);
  const im = q.createImageData(w, h);
  const at = (x: number, y: number) => n.stretch(n.soft, x, y, kx, ky, seed, seed * 1.7) * 0.68 + n.stretch(n.mid, x, y, kx * 1.9, ky * 1.9, seed * 3, 0) * 0.32;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const d = at(x, y);
      // différence avec un point plus bas : positive sous le ventre du nuage, là où la lumière rasante accroche
      const rel = d - at(x, y + 5);
      const [r, gg, b, a] = shade(d, rel, y / h);
      im.data[i] = r;
      im.data[i + 1] = gg;
      im.data[i + 2] = b;
      im.data[i + 3] = a;
    }
  q.putImageData(im, 0, 0);
  g.imageSmoothingQuality = 'high';
  g.drawImage(c, 0, 0, SKY_W, SKY_H);
}
const cl = (v: number) => Math.max(0, Math.min(1, v));

const SKIES: Record<WorldId, (g: G, n: Fields) => void> = {
  docks(g, n) {
    g.fillStyle = stops(g, SKY_H, [
      [0, '#0b1f2a'], [0.28, '#163c49'], [0.5, '#356069'], [0.64, '#7d8a78'], [0.73, '#d29a5c'], [0.79, '#f3bd74'], [0.8, '#f0b068'],
      [0.8001, '#5b6a66'], [0.84, '#2c4a51'], [1, '#132a33'],
    ]);
    g.fillRect(0, 0, SKY_W, SKY_H);
    const r = rng(4);
    for (let i = 0; i < 90; i++) circle(g, r() * SKY_W, r() * r() * SKY_H * 0.42, 0.5 + r() * 0.8, `rgba(220,236,240,${0.15 + r() * 0.5})`);
    g.save();
    g.beginPath();
    g.rect(0, 0, SKY_W, SKY_H * 0.8);
    g.clip();
    clouds(g, n, 0.7, 3.4, 31, (d, rel, y) => {
      const k = cl((d - 0.47) * 4.4) * cl(y * 2.4) * cl((0.82 - y) * 14);
      const warm = cl(rel * 9 + 0.12) * cl((y - 0.3) * 2.6);
      return [22 + 222 * warm, 48 + 106 * warm, 60 + 26 * warm, 225 * k];
    });
    g.restore();
    halo(g, SKY_W * 0.62, SKY_H * 0.79, 420, 0xffc67a, 0.5);
    // traînées de lumière sur la mer
    for (let i = 0; i < 170; i++) {
      const y = SKY_H * (0.803 + r() * r() * 0.19);
      const w = 12 + r() * 90 * (y / SKY_H);
      const x = SKY_W * 0.62 + (r() - 0.5) * 860 * (0.25 + (y / SKY_H - 0.8) * 5);
      g.fillStyle = `rgba(255,196,124,${0.05 + r() * 0.18})`;
      g.fillRect(x - w / 2, y, w, 1.4);
    }
  },
  foundry(g, n) {
    g.fillStyle = stops(g, SKY_H, [[0, '#0b1212'], [0.35, '#1a1d1b'], [0.62, '#33231a'], [0.8, '#6b3414'], [0.92, '#b4561a'], [1, '#d9731f']]);
    g.fillRect(0, 0, SKY_W, SKY_H);
    // hautes verrières cintrées, lune sarcelle au travers
    for (let k = 0; k < 7; k++) {
      const x = 40 + k * 182;
      const lit = 0.55 + 0.45 * Math.sin(k * 2.1);
      const arch = () => {
        g.beginPath();
        g.moveTo(x, 470);
        g.lineTo(x, 170);
        g.arc(x + 54, 170, 54, Math.PI, 0);
        g.lineTo(x + 108, 470);
        g.closePath();
      };
      arch();
      const q = g.createLinearGradient(0, 110, 0, 470);
      q.addColorStop(0, css(0x5fa3a0, 0.62 * lit));
      q.addColorStop(0.6, css(0x3d6c69, 0.4 * lit));
      q.addColorStop(1, css(0x6b3a1c, 0.35));
      g.fillStyle = q;
      g.fill();
      g.strokeStyle = 'rgba(8,10,9,.85)';
      g.lineWidth = 5;
      g.stroke();
      g.lineWidth = 2.4;
      for (let j = 1; j < 4; j++) {
        g.beginPath();
        g.moveTo(x + j * 27, 118);
        g.lineTo(x + j * 27, 470);
        g.stroke();
      }
      for (let y = 170; y < 470; y += 42) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 108, y);
        g.stroke();
      }
      g.save();
      g.globalCompositeOperation = 'lighter';
      poly(g, [x + 10, 150, x + 98, 150, x + 330, 640, x + 130, 640], stops(g, SKY_H, [[0.2, css(0x4f9390, 0.12 * lit)], [0.9, css(0x4f9390, 0)]]));
      g.restore();
    }
    g.strokeStyle = 'rgba(9,10,9,.9)';
    for (let k = 0; k < 6; k++) {
      const x0 = -60 + k * 260;
      g.lineWidth = 9;
      g.beginPath();
      g.moveTo(x0, 96);
      g.lineTo(x0 + 130, 18);
      g.lineTo(x0 + 260, 96);
      g.closePath();
      g.stroke();
      g.lineWidth = 4;
      for (let j = 1; j < 6; j++) {
        g.beginPath();
        g.moveTo(x0 + j * 43, 96);
        g.lineTo(x0 + j * 43 + (j < 3 ? 22 : -22), 60 - (j === 3 ? 30 : 0));
        g.stroke();
      }
    }
    clouds(g, n, 0.9, 1.6, 12, (d, _r, y) => {
      const k = cl((d - 0.42) * 2.6);
      const hot = cl((y - 0.35) * 1.7);
      return [60 + 180 * hot, 58 + 60 * hot, 52 + 4 * hot, 130 * k * (0.5 + 0.5 * hot)];
    });
    halo(g, SKY_W * 0.3, SKY_H * 0.98, 460, 0xff9a3c, 0.55);
    halo(g, SKY_W * 0.8, SKY_H, 520, 0xff8a2a, 0.5);
  },
  skyline(g, n) {
    g.fillStyle = stops(g, SKY_H, [[0, '#12132a'], [0.4, '#2b2e4e'], [0.68, '#545a80'], [0.82, '#8c8fa8'], [0.9, '#6d6f8c'], [1, '#3a3c58']]);
    g.fillRect(0, 0, SKY_W, SKY_H);
    halo(g, SKY_W * 0.72, SKY_H * 0.36, 420, 0xcfdcff, 0.5);
    clouds(g, n, 1, 1.9, 77, (d, rel, y) => {
      const k = cl((d - 0.36) * 3.1);
      const lit = cl(rel * 8 + 0.24) * (0.4 + 0.6 * cl(1 - Math.abs(y - 0.45) * 1.8));
      return [28 + 128 * lit, 28 + 134 * lit, 52 + 148 * lit, 238 * k];
    });
    halo(g, SKY_W * 0.72, SKY_H * 0.36, 230, 0xe6eeff, 0.4);
    // voiles de pluie
    g.save();
    g.globalCompositeOperation = 'source-over';
    const r = rng(10);
    for (let i = 0; i < 7; i++) {
      const x = r() * SKY_W;
      const w = 80 + r() * 190;
      poly(g, [x, 260, x + w, 260, x + w - 130, SKY_H, x - 170, SKY_H], stops(g, SKY_H, [[0.36, 'rgba(120,128,170,0)'], [0.7, `rgba(120,128,170,${0.1 + r() * 0.12})`], [1, 'rgba(120,128,170,0)']]));
    }
    g.restore();
  },
};

/** passe en mètres-écran avec y vers le haut : les bandes se dessinent comme les objets */
const upright = (g: G, s: number) => g.setTransform(s, 0, 0, -s, 0, STRIP_H);
/** voile de brume limité à la silhouette, plus dense en bas */
function veil(g: G, top: string, bottom: string): void {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = stops(g, STRIP_H, [[0, top], [1, bottom]]);
  g.fillRect(0, 0, STRIP_W, STRIP_H);
  g.globalCompositeOperation = 'source-over';
}
const artAt = (g: G, key: string, x: number, y: number, k: number) => {
  const a = ART[key];
  g.save();
  g.translate(x, y);
  g.scale(k, k);
  a.draw(g, a.w, a.h);
  g.restore();
};

const FADED = [0x8c4030, 0x3b6266, 0x9d9a8c, 0x94572f, 0x4a5a63, 0x613039, 0x5d5f45, 0x33405a];

const STRIPS: Record<WorldId, Record<StripLayer, (g: G, n: Fields) => void>> = {
  docks: {
    far(g) {
      upright(g, 16);
      const r = rng(41);
      g.fillStyle = '#33525c';
      g.fillRect(0, 0, 128, 1.4);
      artAt(g, 'ship', 8, 0.4, 0.62);
      for (const [x, k] of [[2, 0.82], [36, 0.95], [66, 0.88], [97, 0.98]] as const) artAt(g, 'gantry', x, 0.8, k);
      for (let i = 0; i < 26; i++) plate(g, 52 + i * 3 + r(), 1.2, 2.9, 1 + Math.floor(r() * 4) * 1.15, FADED[Math.floor(r() * 8)]);
      veil(g, 'rgba(58,92,102,.72)', 'rgba(112,130,128,.86)');
      upright(g, 16);
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 46; i++) halo(g, r() * 128, 1 + r() * 9, 0.35 + r() * 0.5, r() > 0.25 ? 0xffb15c : 0xffe9c8, 0.75);
      for (const x of [18.4, 53, 82, 114]) halo(g, x, 25.5, 0.7, 0xff5238, 0.7);
      g.globalCompositeOperation = 'source-over';
    },
    mid(g) {
      upright(g, 32);
      const r = rng(17);
      g.fillStyle = '#1f3138';
      g.fillRect(0, 0, 64, 0.5);
      let x = 0;
      while (x < 24) {
        const n = 1 + Math.floor(r() * 3.6);
        for (let k = 0; k < n; k++) {
          const c = FADED[Math.floor(r() * 8)];
          plate(g, x, 0.3 + k * 2.55, 6.1, 2.5, c, { bevel: 0.09 });
          g.fillStyle = 'rgba(4,10,12,.24)';
          for (let j = 1; j < 21; j++) g.fillRect(x + j * 0.29, 0.45 + k * 2.55, 0.11, 2.2);
        }
        x += 6.2 + (r() > 0.6 ? 1.6 : 0);
      }
      // entrepôt de brique à toit en dents de scie
      const bx = 27;
      g.fillStyle = css(0x6b3c30);
      g.fillRect(bx, 0, 25, 6.2);
      g.fillStyle = 'rgba(10,8,8,.22)';
      for (let y = 0.4; y < 6; y += 0.34) g.fillRect(bx, y, 25, 0.06);
      for (let k = 0; k < 5; k++) {
        poly(g, [bx + k * 5, 6.2, bx + k * 5 + 5, 6.2, bx + k * 5, 8.8], css(0x2a3a40));
        poly(g, [bx + k * 5, 6.2, bx + k * 5 + 0.24, 6.2, bx + k * 5 + 0.24, 8.7, bx + k * 5, 8.8], css(0xd9a35a, 0.8));
      }
      for (let k = 0; k < 7; k++) {
        const wx = bx + 0.9 + k * 3.5;
        const on = r() > 0.35;
        plate(g, wx - 0.1, 1.5, 2.1, 3.2, 0x32241f);
        g.fillStyle = on ? css(0xffc06a, 0.95) : css(0x3a5560, 0.9);
        g.fillRect(wx, 1.62, 1.9, 2.95);
        g.fillStyle = '#241a17';
        for (let j = 1; j < 4; j++) g.fillRect(wx + j * 0.475 - 0.03, 1.62, 0.06, 2.95);
        for (let j = 1; j < 4; j++) g.fillRect(wx, 1.62 + j * 0.74, 1.9, 0.06);
      }
      x = 53.5;
      while (x < 64) {
        const n = 1 + Math.floor(r() * 3);
        for (let k = 0; k < n; k++) {
          plate(g, x, 0.3 + k * 2.55, 3.1, 2.5, FADED[Math.floor(r() * 8)], { bevel: 0.09 });
          bar(g, x + 1.55, 0.4 + k * 2.55, x + 1.55, 2.7 + k * 2.55, 0.05, 0x2a3337);
        }
        x += 3.2;
      }
      for (const q of [25.6, 52.6]) artAt(g, 'lamp', q, 0, 1.5);
      veil(g, 'rgba(26,52,62,.42)', 'rgba(58,84,90,.7)');
      upright(g, 32);
      g.globalCompositeOperation = 'lighter';
      for (const q of [27.6, 54.6]) halo(g, q, 9.2, 4.6, 0xffa24a, 0.75);
      for (let k = 0; k < 7; k++) halo(g, bx + 1.85 + k * 3.5, 3, 2.6, 0xff9a40, 0.13);
      g.globalCompositeOperation = 'source-over';
    },
    near(g) {
      upright(g, 64);
      for (let k = 0; k < 8; k++) if (k % 5 !== 3) artAt(g, 'fence', k * 4, 0.1, 1.15);
      artAt(g, 'forklift', 12.6, 0, 1.1);
      artAt(g, 'tyres', 5.4, 0, 0.9);
      artAt(g, 'tarp', 19, 0, 1.1);
      artAt(g, 'girders', 26.6, 0, 0.95);
      for (const x of [2.5, 10.2, 17.4, 24.8, 30.6]) {
        plate(g, x, 0, 0.42, 0.7, 0x2a3236);
        plate(g, x - 0.12, 0.6, 0.66, 0.2, 0x39444a);
      }
      g.fillStyle = '#131c20';
      g.fillRect(0, 0, 32, 0.22);
      veil(g, 'rgba(10,20,26,.66)', 'rgba(16,30,36,.84)');
    },
  },
  foundry: {
    far(g) {
      upright(g, 16);
      const r = rng(61);
      g.fillStyle = '#4a3226';
      g.fillRect(0, 0, 128, 1.6);
      for (const [x, k] of [[6, 0.8], [30, 1], [92, 0.9], [116, 0.75]] as const) artAt(g, 'stack', x, 0, k);
      for (const [x, s] of [[14, 1], [48, 1.25], [76, 1.05], [104, 1.15]] as const) {
        // haut fourneau : cuve, étalages, gueulard et conduite descendante
        const c = 0x4c372c;
        poly(g, [x - 4 * s, 0, x + 4 * s, 0, x + 3.2 * s, 6 * s, x + 4.4 * s, 9 * s, x + 2.6 * s, 17 * s, x - 2.6 * s, 17 * s, x - 4.4 * s, 9 * s, x - 3.2 * s, 6 * s], css(c), '#1b120d', 0.15);
        for (const y of [3, 6, 9, 13, 17]) plate(g, x - 5 * s, y * s, 10 * s, 0.35, mixHex(c, 0xffffff, 0.12));
        truss(g, x - 4.6 * s, 0, x - 4.6 * s, 19 * s, 1, 12, c, 0.2);
        bar(g, x, 17 * s, x, 22 * s, 1, c);
        bar(g, x, 21.6 * s, x + 9 * s, 11 * s, 1.1, c);
        bar(g, x + 9 * s, 11.4 * s, x + 9 * s, 0, 1.1, c);
        for (let k = 0; k < 5; k++) {
          g.fillStyle = r() > 0.3 ? css(0xffa03c, 0.95) : css(0x2b1b12);
          g.fillRect(x - 3 * s + k * 1.3 * s, 1.2 * s, 0.7 * s, 1.1 * s);
        }
      }
      truss(g, 58, 5, 74, 13, 1.4, 14, 0x4c372c, 0.22);
      truss(g, 84, 14, 100, 6, 1.4, 14, 0x4c372c, 0.22);
      veil(g, 'rgba(58,44,36,.66)', 'rgba(150,76,30,.72)');
      upright(g, 16);
      g.globalCompositeOperation = 'lighter';
      for (const x of [14, 48, 76, 104]) halo(g, x, 1.8, 5.5, 0xff8a2c, 0.75);
      for (let i = 0; i < 30; i++) halo(g, r() * 128, 2 + r() * 18, 0.4 + r() * 0.5, 0xffa850, 0.7);
      g.globalCompositeOperation = 'source-over';
    },
    mid(g) {
      upright(g, 32);
      const r = rng(23);
      const c = 0x3e2f28;
      g.fillStyle = '#231712';
      g.fillRect(0, 0, 64, 0.7);
      for (const x of [1, 17.5, 34, 50.5]) {
        truss(g, x, 0, x, 16, 0.9, 13, c, 0.17);
        bar(g, x, 11.6, x + 16.5, 11.6, 0.6, c);
      }
      truss(g, 0, 13.6, 64, 13.6, 1.1, 34, c, 0.16);
      for (const [x, k] of [[21, 1.15], [55, 1]] as const) artAt(g, 'ladle', x, 5.2, k);
      artAt(g, 'furnace', 3.5, 0.4, 1.15);
      artAt(g, 'furnace', 39.5, 0.4, 1.3);
      for (const [x, w, h] of [[11, 4.4, 6.6], [28, 5.2, 5], [47.6, 3.2, 8], [59, 4, 5.6]] as const) {
        const q = g.createLinearGradient(x, 0, x + w, 0);
        q.addColorStop(0, '#1a110d');
        q.addColorStop(0.3, '#6a5143');
        q.addColorStop(0.55, '#41312a');
        q.addColorStop(1, '#150e0b');
        g.fillStyle = q;
        g.beginPath();
        g.roundRect(x, 0.4, w, h, w * 0.24);
        g.fill();
        for (let y = 1.6; y < h; y += 1.5) for (let k = 0; k < 7; k++) circle(g, x + 0.35 + (k * (w - 0.7)) / 6, y, 0.05, 'rgba(255,190,130,.35)');
      }
      for (let k = 0; k < 5; k++) bar(g, 0, 8.4 + k * 0.42, 64, 8.4 + k * 0.42, 0.28 - k * 0.02, mixHex(0x4a382f, 0x5e4a3c, r()));
      for (const x of [9.4, 26.6, 45.4, 57.6]) bar(g, x, 0, x, 9.8, 0.4, 0x4a382f);
      plate(g, 0, 4.7, 64, 0.14, 0x4f4037);
      for (let x = 0.5; x < 64; x += 1.6) bar(g, x, 4.8, x, 5.9, 0.05, 0x5a4a40);
      bar(g, 0, 5.9, 64, 5.9, 0.07, 0x5a4a40);
      veil(g, 'rgba(26,20,17,.44)', 'rgba(116,52,16,.5)');
      upright(g, 32);
      g.globalCompositeOperation = 'lighter';
      for (const [x, y, s] of [[23, 8.2, 4.5], [56.8, 7.8, 4], [6.6, 2.4, 6], [43, 2.6, 6.4]] as const) halo(g, x, y, s, 0xff8426, 0.72);
      g.globalCompositeOperation = 'source-over';
    },
    near(g) {
      upright(g, 64);
      const c = 0x2f2622;
      g.fillStyle = '#120c09';
      g.fillRect(0, 0, 32, 0.25);
      for (let k = 0; k < 9; k++) {
        const x = 1 + k * 3.6;
        if (k % 3 !== 1) {
          for (const y of [0.55, 1.1]) bar(g, x - 1.8, y, x + 1.8, y, 0.06, c);
          for (let j = 0; j < 4; j++) bar(g, x - 1.8 + j * 1.2, 0, x - 1.8 + j * 1.2, 1.15, 0.07, c);
        } else {
          bar(g, x, 0, x, 1.5, 0.16, c);
          g.strokeStyle = css(0x4a3328);
          g.lineWidth = 0.11;
          g.beginPath();
          g.arc(x, 1.75, 0.5, 0, 7);
          g.stroke();
          for (let j = 0; j < 3; j++) bar(g, x + 0.5 * Math.cos(j * 1.047), 1.75 + 0.5 * Math.sin(j * 1.047), x - 0.5 * Math.cos(j * 1.047), 1.75 - 0.5 * Math.sin(j * 1.047), 0.06, 0x4a3328);
        }
      }
      for (const [x, s] of [[6.5, 1], [15.5, 1.3], [27, 1.1]] as const) {
        for (const q of [0, 1.35]) {
          circle(g, x + q * s, 0.7 * s, 0.7 * s, css(0x2a211d), '#0c0806', 0.05);
          g.strokeStyle = 'rgba(255,170,100,.22)';
          g.lineWidth = 0.03;
          for (const k of [0.6, 0.48, 0.36]) {
            g.beginPath();
            g.arc(x + q * s, 0.7 * s, k * s, 0.6, 3.4);
            g.stroke();
          }
          circle(g, x + q * s, 0.7 * s, 0.2 * s, '#0b0705');
        }
      }
      poly(g, [19, 0, 20.4, 0.9, 21.4, 1.05, 23, 0.6, 24.2, 0], '#17100d');
      for (const x of [4.2, 12.4, 18.2, 25.4, 30.4]) artAt(g, 'chain', x, 4.1, 0.98);
      veil(g, 'rgba(16,10,7,.62)', 'rgba(44,18,6,.7)');
    },
  },
  skyline: {
    far(g) {
      upright(g, 16);
      const r = rng(88);
      let x = -2;
      const tops: [number, number][] = [];
      for (const pass of [0, 1]) {
        x = -2;
        while (x < 128) {
          const w = 3.4 + r() * 5;
          const h = (pass ? 5 : 11) + r() * r() * (pass ? 13 : 18);
          const c = pass ? 0x353a58 : 0x4a5072;
          g.fillStyle = css(mixHex(c, 0x1d2038, r() * 0.35));
          g.fillRect(x, 0, w, h);
          if (r() > 0.5) g.fillRect(x + w * 0.25, h, w * 0.5, 1 + r() * 2);
          if (r() > 0.55) {
            bar(g, x + w / 2, h, x + w / 2, h + 3.4, 0.14, 0x4a5072);
            tops.push([x + w / 2, h + 3.4]);
          }
          for (let y = 1; y < h - 0.7; y += 0.86) {
            const lit = r() > 0.62;
            for (let q = 0.45; q < w - 0.5; q += 0.62)
              if (r() > (lit ? 0.5 : 0.86)) {
                g.fillStyle = r() > 0.24 ? `rgba(255,${196 + r() * 40},130,${0.35 + r() * 0.55})` : 'rgba(170,200,255,.6)';
                g.fillRect(x + q, y, 0.32, 0.38);
              }
          }
          x += w + (pass ? r() * 2.4 : 0);
        }
      }
      veil(g, 'rgba(62,68,104,.46)', 'rgba(104,108,142,.86)');
      upright(g, 16);
      g.globalCompositeOperation = 'lighter';
      for (const [a, b] of tops) halo(g, a, b, 0.8, 0xff4630, 0.85);
      g.globalCompositeOperation = 'source-over';
    },
    mid(g) {
      upright(g, 32);
      const r = rng(52);
      const c = 0x3a4058;
      for (const [x, w, h] of [[1, 13, 11.5], [18, 9, 14.6], [33, 14, 9.6], [51, 11, 13.2]] as const) {
        const bays = Math.round(w / 3);
        for (let y = 0; y < h - 0.5; y += 2.3) {
          plate(g, x - 0.3, y + 2, w + 0.6, 0.32, mixHex(c, 0x8a90a8, 0.2));
          for (let k = 0; k <= bays; k++) plate(g, x + (k * w) / bays - 0.17, y, 0.34, 2.05, c);
          for (let k = 0; k < bays; k++) {
            if (r() > 0.72) {
              g.fillStyle = css(0xffca86, 0.42);
              g.fillRect(x + (k * w) / bays + 0.2, y, w / bays - 0.4, 2);
            } else if (r() > 0.6) {
              g.fillStyle = 'rgba(150,170,200,.2)';
              g.fillRect(x + (k * w) / bays + 0.2, y, w / bays - 0.4, 2);
            }
          }
        }
        for (let k = 0; k <= bays * 3; k++) bar(g, x + (k * w) / (bays * 3), h - 0.4, x + (k * w) / (bays * 3), h + 0.5 + r() * 0.5, 0.05, 0x6a5a58);
      }
      artAt(g, 'crane', 5, 0, 0.55);
      g.save();
      g.translate(64, 0);
      g.scale(-1, 1);
      artAt(g, 'crane', 8, 0, 0.5);
      g.restore();
      g.fillStyle = 'rgba(120,150,170,.16)';
      g.fillRect(32.6, 0, 7, 9);
      veil(g, 'rgba(34,38,64,.42)', 'rgba(72,76,108,.78)');
      upright(g, 32);
      g.globalCompositeOperation = 'lighter';
      for (const [x, y] of [[11.6, 14.7], [33.3, 12.2], [54, 13.4], [38.3, 11.1]]) halo(g, x, y, 1.3, 0xff4630, 0.9);
      for (const [x, y] of [[8, 5.5], [22, 10], [40, 5], [56, 8]]) halo(g, x, y, 3.2, 0xdfe8ff, 0.32);
      g.globalCompositeOperation = 'source-over';
    },
    near(g) {
      upright(g, 64);
      const r = rng(71);
      g.fillStyle = '#10121f';
      g.fillRect(0, 0, 32, 0.24);
      for (const [x, k] of [[0.4, 0.72], [17.6, 0.66]] as const) artAt(g, 'scaffolding', x, 0, k);
      artAt(g, 'tarp', 8, 0, 1.15);
      artAt(g, 'girders', 12.4, 0, 1);
      artAt(g, 'tarp', 27.6, 0, 1.2);
      for (const x of [5.4, 23.4]) for (let k = 0; k < 9; k++) bar(g, x + k * 0.2, 0, x + k * 0.2 + (r() - 0.5) * 0.3, 1.6 + r() * 0.9, 0.05, 0x5a4a4a);
      for (let x = 0.4; x < 32; x += 2) bar(g, x, 0, x, 1.15, 0.07, 0x3d4358);
      for (const y of [0.6, 1.12]) bar(g, 0, y, 32, y, 0.06, 0x3d4358);
      veil(g, 'rgba(12,14,28,.62)', 'rgba(22,24,42,.82)');
    },
  },
};

export function drawSky(w: WorldId, n: Fields): HTMLCanvasElement {
  const [c, g] = canvas(SKY_W, SKY_H);
  SKIES[w](g, n);
  return c;
}
export function drawStrip(w: WorldId, layer: StripLayer, n: Fields): HTMLCanvasElement {
  const [c, g] = canvas(STRIP_W, STRIP_H);
  STRIPS[w][layer](g, n);
  return c;
}

/** Nappe raccordable pour la brume basse et les nuages qui passent. */
export function drawMist(n: Fields): HTMLCanvasElement {
  const [c, g] = canvas(FIELD, FIELD / 2);
  const im = g.createImageData(FIELD, FIELD / 2);
  for (let y = 0, i = 0; y < FIELD / 2; y++) {
    const env = Math.sin((y / (FIELD / 2)) * Math.PI) ** 1.4;
    for (let x = 0; x < FIELD; x++, i += 4) {
      const d = n.at(n.soft, x, y) * 0.7 + n.at(n.mid, x, y) * 0.3;
      im.data[i] = im.data[i + 1] = im.data[i + 2] = 255;
      im.data[i + 3] = 255 * cl((d - 0.34) * 1.9) * env;
    }
  }
  g.putImageData(im, 0, 0);
  return c;
}
/** Rideau de pluie raccordable : traits inclinés de longueurs variées. */
export function drawRain(): HTMLCanvasElement {
  const [c, g] = canvas(512, 512);
  const r = rng(99);
  g.lineCap = 'round';
  for (let i = 0; i < 95; i++) {
    const x = r() * 512;
    const y = r() * 512;
    const l = 24 + r() * 58;
    g.lineWidth = 0.7 + r() * 0.9;
    for (const dx of [0, 512, -512])
      for (const dy of [0, 512, -512]) {
        const q = g.createLinearGradient(x + dx, y + dy, x + dx, y + dy + l);
        q.addColorStop(0, 'rgba(210,224,240,0)');
        q.addColorStop(1, `rgba(210,224,240,${0.25 + r() * 0.35})`);
        g.strokeStyle = q;
        g.beginPath();
        g.moveTo(x + dx, y + dy);
        g.lineTo(x + dx, y + dy + l);
        g.stroke();
      }
  }
  return c;
}
/** Silhouettes floues du tout premier plan ; dessinées petites puis agrandies, le flou est gratuit. */
export function drawForeground(w: WorldId): HTMLCanvasElement {
  const [s, q] = canvas(256, 128);
  q.setTransform(16, 0, 0, -16, 0, 128);
  const r = rng(w.length * 7);
  if (w === 'docks') {
    bar(q, 2, 0, 2, 8, 0.7, 0x0b1216);
    bar(q, 0, 5.4, 16, 6.8, 0.16, 0x0b1216);
    bar(q, 0, 4.8, 16, 6.2, 0.1, 0x0b1216);
    plate(q, 10.4, 0, 1.4, 1.8, 0x0b1216);
    plate(q, 10, 1.6, 2.2, 0.5, 0x0b1216);
  } else if (w === 'foundry') {
    bar(q, 3, 0, 3, 8, 1.1, 0x0d0705);
    bar(q, 0, 6.4, 16, 6.4, 0.8, 0x0d0705);
    for (let y = 0; y < 8; y += 0.5) circle(q, 11, y, 0.2, '#0d0705');
    circle(q, 7.2, 6.4, 0.75, '#0d0705');
  } else {
    for (const x of [1.4, 7.2]) bar(q, x, 0, x, 8, 0.32, 0x080a14);
    bar(q, 0, 4.6, 9, 4.6, 0.3, 0x080a14);
    bar(q, 1.4, 0, 7.2, 4.6, 0.2, 0x080a14);
    for (let k = 0; k < 6; k++) bar(q, 11 + k * 0.55, 0, 11 + k * 0.55 + (r() - 0.5) * 0.4, 2 + r() * 2, 0.12, 0x080a14);
  }
  // deux réductions lissées successives donnent un flou régulier
  const [t, h] = canvas(64, 32);
  h.imageSmoothingQuality = 'high';
  h.drawImage(s, 0, 0, 64, 32);
  const [o, k] = canvas(256, 128);
  k.imageSmoothingQuality = 'high';
  k.globalAlpha = 0.34;
  for (const [dx, dy] of [[-2, -1], [2, -1], [-1, 2], [1, 2], [0, 0]]) k.drawImage(t, dx, dy, 256, 128);
  return o;
}
