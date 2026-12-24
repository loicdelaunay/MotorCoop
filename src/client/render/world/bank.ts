import { CanvasSource, ImageSource, Texture, type TextureSource } from 'pixi.js';
import type { WorldId } from '@shared/types';
import { imageUrl, manifest, type Manifest } from '../../assets';
import { ART, circle, renderArt } from './art';
import type { Cell } from './core';
import { canvas, Fields, rng } from './noise';
import { drawForeground, drawMist, drawRain, drawSky, drawStrip, type StripLayer } from './skies';
import { TILES } from './tiles';

/** Rangement de l'atlas d'effets : 4 × 4 cases de 128 px. */
const FX_NAMES = ['glow', 'puff', 'puff2', 'streak', 'shard', 'drop', 'nut', 'bolt', 'ring', 'white', 'rope', 'cable', 'cone', 'flame', 'chain', 'star'] as const;
export type FxName = (typeof FX_NAMES)[number];

export interface ArtTex {
  tex: Texture;
  /** taille en mètres */
  w: number;
  h: number;
  /** true : image générée ; false : dessin de secours */
  image: boolean;
}

/** les champs de bruit ne dépendent pas du niveau : calculés une seule fois */
let shared: Fields | null = null;

/**
 * Clarté moyenne visée par matière. Les images générées ont des valeurs très inégales : on les ramène ici,
 * pour que l'éclairage et la lisibilité du sol ne dépendent pas du tirage.
 */
const TARGET: Record<string, number> = {
  concrete: 0.37, asphalt: 0.2, brick: 0.27, dirt: 0.3, slag: 0.15, steel: 0.33, grate: 0.3, beam: 0.66, container: 0.64, wood: 0.38, scaffold: 0.4, wet: 0.2, tire: 0.14, hazard: 0.42,
};

/**
 * Bouts de décor que le détourage a tranchés à la règle (mur du fond, halo d'un lampadaire) : [gauche, droite, coupe,
 * bas du fondu], en pixels de l'image. On les efface en dégradé vers la coupe, pour qu'ils se perdent dans la pénombre
 * au lieu de finir net.
 */
const FRAYED: Record<string, { w: number; h: number; cuts: readonly (readonly [number, number, number, number])[] }> = {
  // le halo des lampadaires touche le bord haut de l'image
  'bg/docks-near': { w: 2048, h: 291, cuts: [[0, 2048, 0, 16]] },
  'bg/skyline-near': { w: 2048, h: 247, cuts: [[0, 2048, 0, 16]] },
  'bg/foundry-mid': {
    w: 2048,
    h: 512,
    cuts: [[0, 178, 108, 188], [178, 327, 154, 226], [343, 384, 150, 226], [1012, 1082, 154, 226], [1097, 1104, 150, 226], [1497, 1525, 154, 226], [1548, 1684, 154, 226], [1684, 1719, 120, 226], [1838, 2048, 120, 200]],
  },
};
function fray(im: HTMLImageElement, cuts: (typeof FRAYED)[string]['cuts']): HTMLCanvasElement {
  const [c, g] = canvas(im.naturalWidth, im.naturalHeight);
  g.drawImage(im, 0, 0);
  g.globalCompositeOperation = 'destination-out';
  for (const [x0, x1, top, low] of cuts) {
    const q = g.createLinearGradient(0, top, 0, low);
    for (const [t, a] of [[0, 1], [0.2, 0.92], [0.5, 0.5], [0.8, 0.1], [1, 0]]) q.addColorStop(t, `rgba(0,0,0,${a})`);
    g.fillStyle = q;
    g.fillRect(x0, 0, x1 - x0, low);
  }
  return c;
}

/** Toutes les textures du monde : images générées si le manifeste les annonce, dessins de secours sinon. */
export class Bank {
  readonly fields = (shared ??= new Fields());
  readonly noise: Texture;
  readonly fx: Texture;
  readonly cell: Record<FxName, Cell>;
  private readonly cache = new Map<string, Texture>();
  private readonly images = new Map<string, HTMLImageElement>();
  private readonly owned: Texture[] = [];
  private readonly gains = new Map<string, number>();

  private constructor(private readonly man: Manifest) {
    this.noise = this.keep(this.fromCanvas(this.drawNoise(), { repeat: true }));
    this.cell = {} as Record<FxName, Cell>;
    this.fx = this.keep(this.fromCanvas(this.drawFx(), {}));
  }
  static async create(): Promise<Bank> {
    return new Bank(await manifest());
  }

  private keep(t: Texture): Texture {
    this.owned.push(t);
    return t;
  }
  private fromCanvas(c: HTMLCanvasElement, o: { repeat?: boolean; mirror?: boolean; mip?: boolean }): Texture {
    const mode = o.repeat ? 'repeat' : 'clamp-to-edge';
    return new Texture({
      source: new CanvasSource({
        resource: c,
        autoGenerateMipmaps: o.mip ?? true,
        addressModeU: o.mirror ? 'mirror-repeat' : mode,
        addressModeV: mode,
        scaleMode: 'linear',
        maxAnisotropy: 4,
      }) as TextureSource,
    });
  }
  private fromImage(im: HTMLImageElement, o: { repeat?: boolean; mirror?: boolean }): Texture {
    const mode = o.repeat ? 'repeat' : 'clamp-to-edge';
    return new Texture({
      source: new ImageSource({
        resource: im,
        alphaMode: 'premultiply-alpha-on-upload',
        autoGenerateMipmaps: true,
        addressModeU: o.mirror ? 'mirror-repeat' : mode,
        addressModeV: mode,
        scaleMode: 'linear',
        maxAnisotropy: 4,
      }),
    });
  }

  /** Télécharge les images utiles. Une image absente ou illisible n'arrête rien : son dessin de secours sert. */
  async load(keys: Iterable<string>): Promise<void> {
    await Promise.all(
      [...new Set(keys)].map(async (k) => {
        if (!this.man.images[k] || this.images.has(k)) return;
        try {
          const im = new Image();
          im.src = imageUrl(k);
          await im.decode();
          this.images.set(k, im);
        } catch {
          /* fichier manquant ou abîmé */
        }
      }),
    );
  }
  private get(key: string, make: () => Texture): Texture {
    let t = this.cache.get(key);
    if (!t) {
      t = this.keep(make());
      this.cache.set(key, t);
    }
    return t;
  }

  /** multiplicateur qui ramène la matière à sa clarté visée ; 1 pour les dessins de secours, déjà réglés */
  gain(name: string): number {
    const im = this.images.get(`tex/${name}`);
    if (!im || !TARGET[name]) return 1;
    let g = this.gains.get(name);
    if (g === undefined) {
      const [, q] = canvas(16, 16);
      q.drawImage(im, 0, 0, 16, 16);
      const d = q.getImageData(0, 0, 16, 16).data;
      let l = 0;
      for (let i = 0; i < d.length; i += 4) l += (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 65280;
      g = Math.max(0.45, Math.min(1.9, TARGET[name] / Math.max(0.02, l)));
      this.gains.set(name, g);
    }
    return g;
  }
  tile(name: string): Texture {
    const im = this.images.get(`tex/${name}`);
    return this.get(`tex/${name}`, () => (im ? this.fromImage(im, { repeat: true }) : this.fromCanvas((TILES[name] ?? TILES.concrete)(this.fields), { repeat: true })));
  }
  art(name: string): ArtTex {
    const key = `obj/${name}`;
    const a = ART[name];
    const im = this.images.get(key);
    const tex = this.get(key, () => (im ? this.fromImage(im, {}) : this.fromCanvas(renderArt(a, this.fields), {})));
    const h = a?.h ?? 1;
    return { tex, h, w: im ? (h * im.naturalWidth) / im.naturalHeight : a.w, image: !!im };
  }
  hasImage(key: string): boolean {
    return this.images.has(key);
  }
  sky(w: WorldId): Texture {
    const im = this.images.get(`bg/${w}-sky`);
    return this.get(`bg/${w}-sky`, () => (im ? this.fromImage(im, {}) : this.fromCanvas(drawSky(w, this.fields), {})));
  }
  strip(w: WorldId, layer: StripLayer): Texture {
    const key = `bg/${w}-${layer}`;
    const im = this.images.get(key);
    const f = FRAYED[key];
    // les coupes sont mesurées sur l'image livrée : si on la refait à une autre taille, elles ne valent plus rien
    const worn = im && f && im.naturalWidth === f.w && im.naturalHeight === f.h;
    return this.get(key, () => (worn ? this.fromCanvas(fray(im, f.cuts), { mirror: true }) : im ? this.fromImage(im, { mirror: true }) : this.fromCanvas(drawStrip(w, layer, this.fields), { mirror: true })));
  }
  mist(): Texture {
    return this.get('mist', () => this.fromCanvas(drawMist(this.fields), { mirror: true }));
  }
  rain(): Texture {
    return this.get('rain', () => this.fromCanvas(drawRain(), { repeat: true, mip: false }));
  }
  foreground(w: WorldId): Texture {
    return this.get(`fg-${w}`, () => this.fromCanvas(drawForeground(w), {}));
  }
  /** texture dessinée à la demande, gardée sous sa clé */
  custom(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): Texture {
    return this.get(key, () => {
      const [c, g] = canvas(w, h);
      draw(g);
      return this.fromCanvas(c, {});
    });
  }

  private drawNoise(): HTMLCanvasElement {
    const n = this.fields;
    const [c, g] = canvas(256, 256);
    const im = g.createImageData(256, 256);
    for (let y = 0, i = 0; y < 256; y++)
      for (let x = 0; x < 256; x++, i += 4) {
        im.data[i] = n.at(n.soft, x * 2, y * 2) * 255;
        im.data[i + 1] = n.at(n.mid, x * 2, y * 2) * 255;
        im.data[i + 2] = n.at(n.fine, x * 2, y * 2) * 255;
        im.data[i + 3] = 255;
      }
    g.putImageData(im, 0, 0);
    return c;
  }

  private drawFx(): HTMLCanvasElement {
    const S = 128;
    const [c, g] = canvas(S * 4, S * 4);
    const n = this.fields;
    const r = rng(77);
    const radial = (q: [number, number][]) => {
      const d = g.createRadialGradient(64, 64, 0, 64, 64, 63);
      for (const [t, a] of q) d.addColorStop(t, `rgba(255,255,255,${a})`);
      g.fillStyle = d;
      g.fillRect(0, 0, S, S);
    };
    const puff = (ox: number) => {
      const im = g.createImageData(S, S);
      for (let y = 0, i = 0; y < S; y++)
        for (let x = 0; x < S; x++, i += 4) {
          const d = Math.hypot(x - 63.5, y - 63.5) / 62;
          const v = n.at(n.soft, x * 1.5 + ox, y * 1.5) * 0.6 + n.at(n.mid, x + ox, y) * 0.4;
          const a = Math.max(0, Math.min(1, (1 - d) * 1.7 + (v - 0.55) * 1.9)) * Math.max(0, Math.min(1, (1 - d) * 3));
          // le haut des volutes est plus clair : même une fumée plate paraît éclairée
          const l = 190 + 65 * Math.max(0, Math.min(1, 1.05 - y / S + (v - 0.5)));
          im.data[i] = im.data[i + 1] = im.data[i + 2] = l;
          im.data[i + 3] = a * 235;
        }
      return im;
    };
    const draw: Record<FxName, () => void> = {
      glow: () => radial([[0, 1], [0.12, 0.62], [0.3, 0.27], [0.6, 0.07], [1, 0]]),
      puff: () => undefined,
      puff2: () => undefined,
      streak: () => {
        const q = g.createLinearGradient(4, 0, 124, 0);
        q.addColorStop(0, 'rgba(255,255,255,0)');
        q.addColorStop(0.8, 'rgba(255,255,255,.9)');
        q.addColorStop(1, 'rgba(255,255,255,1)');
        g.fillStyle = q;
        g.beginPath();
        g.moveTo(4, 64);
        g.lineTo(112, 50);
        g.arc(112, 64, 14, -Math.PI / 2, Math.PI / 2);
        g.closePath();
        g.fill();
      },
      shard: () => {
        g.fillStyle = '#fff';
        g.beginPath();
        for (const [x, y] of [[18, 40], [66, 10], [116, 52], [92, 112], [36, 100]]) g.lineTo(x, y);
        g.fill();
        g.fillStyle = 'rgba(0,0,0,.45)';
        g.beginPath();
        for (const [x, y] of [[66, 62], [116, 52], [92, 112], [36, 100]]) g.lineTo(x, y);
        g.fill();
      },
      drop: () => {
        const q = g.createLinearGradient(4, 0, 124, 0);
        q.addColorStop(0, 'rgba(255,255,255,0)');
        q.addColorStop(1, 'rgba(255,255,255,.95)');
        g.fillStyle = q;
        g.beginPath();
        g.moveTo(6, 64);
        g.quadraticCurveTo(84, 40, 104, 44);
        g.arc(104, 64, 20, -Math.PI / 2, Math.PI / 2);
        g.quadraticCurveTo(84, 88, 6, 64);
        g.fill();
      },
      nut: () => {
        g.fillStyle = '#fff';
        g.beginPath();
        for (let k = 0; k < 6; k++) g.lineTo(64 + 56 * Math.cos((k * Math.PI) / 3), 64 + 56 * Math.sin((k * Math.PI) / 3));
        g.arc(64, 64, 26, 0, Math.PI * 2, true);
        g.fill('evenodd');
        g.fillStyle = 'rgba(0,0,0,.35)';
        g.beginPath();
        for (let k = 0; k <= 3; k++) g.lineTo(64 + 56 * Math.cos((k * Math.PI) / 3), 64 + 56 * Math.sin((k * Math.PI) / 3));
        g.arc(64, 64, 26, Math.PI, 0, true);
        g.fill();
      },
      bolt: () => {
        g.fillStyle = '#fff';
        g.fillRect(14, 34, 30, 60);
        g.fillStyle = '#d8d8d8';
        g.fillRect(44, 48, 70, 32);
        g.fillStyle = 'rgba(0,0,0,.4)';
        for (let k = 0; k < 7; k++) g.fillRect(54 + k * 9, 48, 4, 32);
        g.fillRect(14, 76, 30, 18);
      },
      ring: () => radial([[0, 0], [0.66, 0], [0.84, 0.95], [0.92, 0.6], [1, 0]]),
      white: () => {
        g.fillStyle = '#fff';
        g.fillRect(0, 0, S, S);
      },
      rope: () => {
        const q = g.createLinearGradient(0, 0, 0, S);
        for (const [t, l] of [[0, 60], [0.3, 255], [0.6, 170], [1, 40]]) q.addColorStop(t, `rgb(${l},${l},${l})`);
        g.fillStyle = q;
        g.fillRect(0, 0, S, S);
        g.strokeStyle = 'rgba(0,0,0,.35)';
        g.lineWidth = 7;
        for (let k = -2; k < 7; k++) {
          g.beginPath();
          g.moveTo(k * 26, S);
          g.lineTo(k * 26 + 44, 0);
          g.stroke();
        }
      },
      cable: () => {
        const q = g.createLinearGradient(0, 0, 0, S);
        for (const [t, l] of [[0, 40], [0.28, 255], [0.55, 140], [1, 30]]) q.addColorStop(t, `rgb(${l},${l},${l})`);
        g.fillStyle = q;
        g.fillRect(0, 0, S, S);
      },
      // cône de phare : étroit à gauche, il s'ouvre et s'éteint vers la droite
      cone: () => {
        const im = g.createImageData(S, S);
        for (let y = 0, i = 0; y < S; y++)
          for (let x = 0; x < S; x++, i += 4) {
            const t = x / (S - 1);
            const w = 0.06 + t * 0.9;
            const e = Math.abs(y - 63.5) / 63.5 / w;
            im.data[i] = im.data[i + 1] = im.data[i + 2] = 255;
            im.data[i + 3] = 255 * Math.max(0, 1 - e * e) ** 1.6 * (1 - t) ** 1.5 * Math.min(1, t * 9 + 0.25);
          }
        cellImage = im;
      },
      flame: () => {
        const q = g.createRadialGradient(64, 84, 0, 64, 76, 60);
        q.addColorStop(0, 'rgba(255,255,255,1)');
        q.addColorStop(0.45, 'rgba(255,255,255,.6)');
        q.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = q;
        g.beginPath();
        g.moveTo(64, 4);
        g.quadraticCurveTo(112, 66, 92, 104);
        g.quadraticCurveTo(64, 134, 36, 104);
        g.quadraticCurveTo(16, 66, 64, 4);
        g.fill();
      },
      chain: () => {
        g.strokeStyle = '#fff';
        g.lineWidth = 16;
        g.beginPath();
        g.ellipse(36, 64, 30, 34, 0, 0, 7);
        g.stroke();
        g.lineWidth = 22;
        g.strokeStyle = '#a8a8a8';
        g.beginPath();
        g.moveTo(62, 64);
        g.lineTo(120, 64);
        g.stroke();
      },
      star: () => {
        radial([[0, 1], [0.08, 0.6], [0.2, 0.12], [0.5, 0], [1, 0]]);
        for (const a of [0, Math.PI / 2]) {
          g.save();
          g.translate(64, 64);
          g.rotate(a);
          const q = g.createLinearGradient(-62, 0, 62, 0);
          q.addColorStop(0, 'rgba(255,255,255,0)');
          q.addColorStop(0.5, 'rgba(255,255,255,1)');
          q.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = q;
          g.beginPath();
          g.moveTo(-62, 0);
          g.lineTo(0, -4);
          g.lineTo(62, 0);
          g.lineTo(0, 4);
          g.fill();
          g.restore();
        }
      },
    };
    let cellImage: ImageData | null = null;
    FX_NAMES.forEach((k, i) => {
      const x = (i % 4) * S;
      const y = Math.floor(i / 4) * S;
      const e = k === 'white' || k === 'rope' || k === 'cable' ? 8 : 1;
      this.cell[k] = [(x + e) / (S * 4), (y + e) / (S * 4), (x + S - e) / (S * 4), (y + S - e) / (S * 4)];
      cellImage = k === 'puff' ? puff(0) : k === 'puff2' ? puff(190) : null;
      g.save();
      g.beginPath();
      g.rect(x, y, S, S);
      g.clip();
      g.translate(x, y);
      draw[k]();
      g.restore();
      if (cellImage) g.putImageData(cellImage, x, y);
    });
    // quelques poussières dans les volutes pour casser leur douceur
    for (let i = 0; i < 40; i++) circle(g, 150 + r() * 210, 20 + r() * 88, 0.8, 'rgba(255,255,255,.12)');
    return c;
  }

  destroy(): void {
    for (const t of this.owned) t.destroy(true);
    this.owned.length = 0;
    this.cache.clear();
    this.images.clear();
  }
}
