import type { BikeId } from '@shared/types';
import { GEO } from '@shared/bikes';
import type { HelmetId, WheelId } from '@shared/cosmetics';
import { imageUrl, manifest } from '../../assets';
import { css, type Ctx, type Pt } from './paint';

/**
 * Images peintes de la moto et du pilote : chargement partagé, teinture, et repérage des pièces.
 * Les rectangles et points d'articulation sont en pixels des planches composées par tools/assets/pieces.mjs.
 */
export interface Sheet {
  base: HTMLImageElement;
  /** panneaux à teinter, en niveaux de gris */
  paint: HTMLImageElement | null;
  w: number;
  h: number;
}
/** Images nécessaires à un look ; null = absente ou illisible, la pièce est alors dessinée par le code. */
export interface Art {
  body: Sheet | null;
  wheel: Sheet | null;
  pilot: Sheet | null;
  helmet: Sheet | null;
}

/** Taille des planches composées : si le fichier livré ne correspond pas, ses repères seraient faux. */
const SIZES: Record<string, readonly [number, number]> = {
  'bike/puce-body': [660, 636],
  'bike/mistral-body': [712, 636],
  'bike/mule-body': [740, 580],
  'pilot/parts': [640, 690],
};
const pool = new Map<string, Promise<Sheet | null>>();
async function image(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
/** Ne rejette jamais. Les images décodées restent en mémoire : le garage y revient sans cesse. */
function sheet(key: string): Promise<Sheet | null> {
  let p = pool.get(key);
  if (!p) {
    p = manifest()
      .then(async ({ images }) => {
        const meta = images[key];
        const size = SIZES[key];
        if (!meta || (size && (size[0] !== meta.w || size[1] !== meta.h))) return null;
        const [base, paint] = await Promise.all([image(imageUrl(key)), meta.paint ? image(imageUrl(key, true)) : null]);
        return { base, paint, w: base.naturalWidth, h: base.naturalHeight };
      })
      .catch(() => {
        // coupure passagère : on redemandera au prochain changement de tenue
        pool.delete(key);
        return null;
      });
    pool.set(key, p);
  }
  return p;
}
/** ?dessin dans l'adresse de l'atelier : force les dessins de secours, pour les vérifier */
const plain = typeof location !== 'undefined' && new URLSearchParams(location.search).has('dessin');
export async function loadArt(look: { bike: BikeId; wheels: WheelId; helmet: HelmetId }): Promise<Art> {
  if (plain) return { body: null, wheel: null, pilot: null, helmet: null };
  const [body, wheel, pilot, helmet] = await Promise.all([sheet(`bike/${look.bike}-body`), sheet(`bike/wheel-${look.wheels}`), sheet('pilot/parts'), sheet(`pilot/helmet-${look.helmet}`)]);
  return { body, wheel, pilot, helmet };
}
/** Présence de chaque image, à mettre dans la clé des textures partagées. */
export const artKey = (a: Art): string => [a.body, a.wheel, a.pilot, a.helmet].map((s) => (s ? 1 : 0)).join('');

// ───────────────────────── teinture ─────────────────────────
/** Gris moyen d'un panneau peint : à cette valeur, la couleur choisie sort exacte. */
const FLAT = 196;
const canvas = (w: number, h: number): Ctx => {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  const c = el.getContext('2d', { willReadFrequently: true });
  if (!c) throw new Error('canvas 2D indisponible');
  return c;
};
/** Couleur (r, g, b) éclairée par un gris v : ombres vers la nuit, reflets vers un blanc chaud. */
function tone(out: Uint8ClampedArray, i: number, r: number, g: number, b: number, v: number, k: number): void {
  const t = v / FLAT;
  let R: number, G: number, B: number;
  if (t <= 1) {
    const s = t ** 1.18;
    // les teintes très sombres gardent un peu de modelé
    const lift = (1 - s) * 5 * t;
    R = r * s + lift;
    G = g * s + lift * 1.1;
    B = b * s + lift * 1.5;
  } else {
    const h = Math.min(1, (t - 1) / (255 / FLAT - 1)) * 0.62;
    R = r + (255 - r) * h;
    G = g + (249 - g) * h;
    B = b + (236 - b) * h;
  }
  out[i] += (R - out[i]) * k;
  out[i + 1] += (G - out[i + 1]) * k;
  out[i + 2] += (B - out[i + 2]) * k;
}
export interface Dye {
  /** couleur des panneaux, puis décorations par-dessus : tout prend le modelé de l'image */
  paint: (c: Ctx) => void;
  /** pièces grises à recolorer : tracé en pixels, couleur, et gain qui ramène leur gris moyen à une pleine lumière */
  zones?: readonly { path: Path2D; color: number; gain: number }[];
  /** retouche du calque gris avant teinture (éclaircir un creux…) */
  relight?: { path: Path2D; gain: number };
}
/** Compose l'image teintée, à la taille de la planche. */
export function dye(s: Sheet, o: Dye): HTMLCanvasElement {
  const { w, h } = s;
  const read = (draw: (c: Ctx) => void): Uint8ClampedArray => {
    const c = canvas(w, h);
    draw(c);
    return c.getImageData(0, 0, w, h).data;
  };
  const main = canvas(w, h);
  main.drawImage(s.base, 0, 0);
  const img = main.getImageData(0, 0, w, h);
  const px = img.data;
  if (s.paint) {
    const grey = read((c) => {
      c.drawImage(s.paint!, 0, 0);
      if (o.relight) {
        // éclaircissement additif : le creux de l'emmanchure rejoint le ton du tissu
        c.globalCompositeOperation = 'lighter';
        c.save();
        c.clip(o.relight.path);
        c.globalAlpha = o.relight.gain;
        c.drawImage(s.paint!, 0, 0);
        c.restore();
      }
    });
    const color = read(o.paint);
    for (let i = 0; i < px.length; i += 4) {
      const a = grey[i + 3];
      if (a === 0) continue;
      tone(px, i, color[i], color[i + 1], color[i + 2], grey[i], Math.min(1, a / Math.max(1, px[i + 3])));
    }
  }
  if (o.zones?.length) {
    const z = read((c) => {
      // bords nets : ils tombent dans le trait sombre qui cerne chaque pièce
      o.zones!.forEach((q, k) => {
        // rouge = numéro de la zone, alpha = force
        c.fillStyle = `rgb(${(k + 1) * 20},0,0)`;
        c.fill(q.path);
      });
    });
    for (let i = 0; i < px.length; i += 4) {
      if (z[i + 3] < 8) continue;
      const q = o.zones[Math.round(z[i] / 20) - 1];
      if (!q) continue;
      const v = Math.min(255, ((px[i] + px[i + 1] + px[i + 2]) / 3) * q.gain);
      tone(px, i, q.color >> 16, (q.color >> 8) & 255, q.color & 255, v, z[i + 3] / 255);
    }
  }
  main.putImageData(img, 0, 0);
  return main.canvas as HTMLCanvasElement;
}
/** Remplissage uni, pour Dye.paint. */
export const flat = (color: number) => (c: Ctx): void => {
  c.fillStyle = css(color);
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
};
/** Polygone en pixels de planche. */
export function region(...polys: (readonly Pt[])[]): Path2D {
  const p = new Path2D();
  for (const pts of polys) {
    pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    p.closePath();
  }
  return p;
}

// ───────────────────────── repérage ─────────────────────────
/** Matrice pixels de planche → mètres (y vers le haut), au format de CanvasRenderingContext2D.transform. */
export type Map6 = readonly [number, number, number, number, number, number];
export const apply = (m: Map6, u: number, v: number): { x: number; y: number } => ({ x: m[0] * u + m[2] * v + m[4], y: m[1] * u + m[3] * v + m[5] });
export function invert([a, b, c, d, e, f]: Map6): Map6 {
  const k = 1 / (a * d - b * c);
  return [d * k, -b * k, -c * k, a * k, (c * f - d * e) * k, (b * e - a * f) * k];
}
/** Dessine un rectangle de planche dans un contexte en mètres ; clip = tracé en pixels de planche. */
export function blit(c: Ctx, src: CanvasImageSource, [x, y, w, h]: readonly [number, number, number, number], m: Map6, clip?: Path2D): void {
  c.save();
  c.transform(...m);
  if (clip) c.clip(clip);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(src, x, y, w, h, x, y, w, h);
  c.restore();
}
/**
 * Membre : l'articulation p0 arrive en (0, 0), p1 en (0, -len). across = pixels par mètre dans la largeur ;
 * la longueur, elle, est étirée pour tomber juste.
 */
export function bone(p0: readonly [number, number], p1: readonly [number, number], len: number, across: number): Map6 {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
  const D = Math.hypot(dx, dy);
  const ex = dx / D, ey = dy / D, k = len / D;
  const a = ey / across, c = -ex / across, b = -ex * k, d = -ey * k;
  return [a, b, c, d, -(a * p0[0] + c * p0[1]), -(b * p0[0] + d * p0[1])];
}

// ───────────────────────── calage des corps ─────────────────────────
/**
 * Réglage d'un corps sur le gabarit, trouvé sur captures. at = centre du té supérieur, sur l'axe de la fourche :
 * il est posé sur l'axe de débattement de GEO à la hauteur y. kx, ky = pixels par mètre.
 * shear couche les verticales vers l'avant : la chasse des images (24°) rejoint celle de la physique (19°)
 * sans incliner la moto.
 */
export interface Fit {
  at: readonly [number, number];
  y: number;
  kx: number;
  ky: number;
  shear: number;
  /** rectangle du corps sur la planche */
  rect: readonly [number, number, number, number];
  /** garde-boue avant : rectangle, centre et rayon intérieur de son arc, direction de la patte (radians à gauche de la verticale) */
  fender: { rect: readonly [number, number, number, number]; c: readonly [number, number]; r: number; a: number };
}
export const FITS: Record<BikeId, Fit> = {
  puce: { at: [592, 82], y: 0.445, kx: 465, ky: 480, shear: 0.06, rect: [0, 0, 660, 446], fender: { rect: [0, 460, 256, 176], c: [180, 644], r: 159, a: 0.515 } },
  mistral: { at: [619, 84], y: 0.435, kx: 485, ky: 512, shear: 0.12, rect: [0, 0, 712, 466], fender: { rect: [0, 472, 258, 164], c: [178, 652], r: 157, a: 0.5 } },
  mule: { at: [629, 78], y: 0.445, kx: 490, ky: 520, shear: 0.15, rect: [0, 0, 740, 468], fender: { rect: [0, 474, 214, 106], c: [146, 630], r: 134, a: 0.517 } },
};
const SLOPE = GEO.frontAxis.x / GEO.frontAxis.y;
/** Corps → repère châssis. */
export function fitMap(f: Fit): Map6 {
  const x = GEO.front.x + SLOPE * (f.y - GEO.front.y);
  // X = x + (u - u0)/kx + shear·(Y - y), Y = y - (v - v0)/ky
  const a = 1 / f.kx, d = -1 / f.ky, c = (-f.shear) / f.ky;
  return [a, 0, c, d, x - f.at[0] * a - f.at[1] * c, f.y - f.at[1] * d];
}
