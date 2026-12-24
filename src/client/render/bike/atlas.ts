import { CanvasSource, Rectangle, Sprite, Texture } from 'pixi.js';
import type { Ctx } from './paint';

/** Une pièce dessinée : sa texture et la place de son origine, en mètres. */
export interface Part {
  texture: Texture;
  /** boîte de dessin en mètres, y vers le haut, origine = point d'attache */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  ppm: number;
}
interface Order {
  name: string;
  box: readonly [number, number, number, number];
  draw: (c: Ctx) => void;
  /** 0..1 : résolution relative (les flous n'ont pas besoin de détail) */
  res: number;
}
export type Parts = Record<string, Part>;

/** marge entre pièces : assez large pour que les mipmaps ne bavent pas d'une pièce à l'autre */
const GAP = 10;
const MAX = 4096;

/**
 * Range toutes les pièces d'une moto (ou d'un pilote) dans une seule texture :
 * une moto complète se dessine alors en deux ou trois appels au processeur graphique.
 */
export class Atlas {
  private readonly orders: Order[] = [];
  constructor(private readonly ppm: number) {}

  /** box = [x0, y0, x1, y1] en mètres autour de l'origine de la pièce */
  add(name: string, box: Order['box'], draw: (c: Ctx) => void, res = 1): void {
    this.orders.push({ name, box, draw, res });
  }

  build(): { parts: Parts; texture: Texture } {
    const items = this.orders.map((o) => {
      const k = this.ppm * o.res;
      return { o, k, w: Math.ceil((o.box[2] - o.box[0]) * k), h: Math.ceil((o.box[3] - o.box[1]) * k), x: 0, y: 0 };
    });
    items.sort((a, b) => b.h - a.h);
    const area = items.reduce((s, i) => s + (i.w + GAP) * (i.h + GAP), 0);
    const widest = Math.max(...items.map((i) => i.w)) + GAP * 2;
    const W = Math.min(MAX, Math.max(widest, Math.ceil(Math.sqrt(area) * 1.12)));
    let x = GAP, y = GAP, row = 0;
    for (const i of items) {
      if (x + i.w + GAP > W) {
        x = GAP;
        y += row + GAP;
        row = 0;
      }
      i.x = x;
      i.y = y;
      x += i.w + GAP;
      row = Math.max(row, i.h);
    }
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = y + row + GAP;
    const c = canvas.getContext('2d');
    if (!c) throw new Error('canvas 2D indisponible');
    for (const { o, k, w, h, x: px, y: py } of items) {
      c.save();
      c.beginPath();
      c.rect(px - 2, py - 2, w + 4, h + 4);
      c.clip();
      // mètres → pixels, y vers le haut, origine de la pièce au bon endroit
      c.setTransform(k, 0, 0, -k, px - o.box[0] * k, py + o.box[3] * k);
      c.lineJoin = 'round';
      o.draw(c);
      c.restore();
    }
    const source = new CanvasSource({ resource: canvas, autoGenerateMipmaps: true, scaleMode: 'linear', mipmapFilter: 'linear' });
    const parts: Parts = {};
    for (const { o, k, w, h, x: px, y: py } of items)
      parts[o.name] = {
        texture: new Texture({ source, frame: new Rectangle(px, py, w, h) }),
        x0: o.box[0],
        y0: o.box[3] - h / k,
        x1: o.box[0] + w / k,
        y1: o.box[3],
        ppm: k,
      };
    return { parts, texture: new Texture({ source }) };
  }
}

/** Sprite posé sur l'origine de sa pièce ; l'échelle verticale négative compense le repère y vers le haut. */
export function sprite(p: Part): Sprite {
  const s = new Sprite(p.texture);
  setPart(s, p);
  return s;
}
export function setPart(s: Sprite, p: Part): void {
  s.texture = p.texture;
  s.anchor.set(-p.x0 / (p.x1 - p.x0), p.y1 / (p.y1 - p.y0));
  stretch(s, p);
}
/** Étire une pièce autour de son origine (ressort, fourche, membre). */
export function stretch(s: Sprite, p: Part, sx = 1, sy = 1): void {
  s.scale.set(sx / p.ppm, -sy / p.ppm);
}

// ───────────────────────── partage entre motos identiques ─────────────────────────
interface Entry {
  refs: number;
  value: { parts: Parts; texture: Texture };
}
const cache = new Map<string, Entry>();
/** Deux motos au même look (pilote et fantôme) partagent leurs textures ; la dernière partie les libère. */
export function acquire(key: string, make: () => Entry['value']): Parts {
  let e = cache.get(key);
  if (!e) {
    e = { refs: 0, value: make() };
    cache.set(key, e);
  }
  e.refs++;
  return e.value.parts;
}
export function release(key: string): void {
  const e = cache.get(key);
  if (!e || --e.refs > 0) return;
  cache.delete(key);
  for (const p of Object.values(e.value.parts)) p.texture.destroy(false);
  e.value.texture.destroy(true);
}
