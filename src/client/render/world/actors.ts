import type { Container } from 'pixi.js';
import type { LevelDef, SignalExpr, WorldView } from '@shared/types';
import type { Bank } from './bank';
import type { Quads, Scene } from './core';
import type { Ground } from './ground';
import type { Lights } from './lights';
import type { Particles } from './particles';
import type { Theme } from './theme';

/** Ce dont chaque élément animé a besoin ; un seul objet, réutilisé d'image en image. */
export interface Stage {
  readonly level: LevelDef;
  readonly theme: Theme;
  readonly scene: Scene;
  readonly bank: Bank;
  readonly ground: Ground;
  readonly lights: Lights;
  /** volumes (test de profondeur) */
  readonly solids: Container;
  /** panneaux découpés et jets */
  readonly cards: Container;
  readonly jets: Container;
  /** câbles et cordes, cachés par le relief */
  readonly lines: Quads;
  /** voyants et lueurs additives, derrière puis devant les motos */
  readonly glows: Quads;
  readonly over: Quads;
  readonly dust: Particles;
  readonly front: Particles;
  cur: WorldView;
  time: number;
  dt: number;
  /** tick interpolé : les machines restent calées sur la simulation */
  tick: number;
  /** réunion des vues, avec marge */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** flashs autorisés (réglage « secousses et flashs ») */
  flashes: boolean;
}
export interface Actor {
  update(s: Stage): void;
  destroy(): void;
}

export function evalSignal(e: SignalExpr, v: Record<string, number>): number {
  if (typeof e === 'string') return v[e] ?? 0;
  if ('not' in e) return 1 - evalSignal(e.not, v);
  if ('all' in e) {
    let r = 1;
    for (const k of e.all) r = Math.min(r, evalSignal(k, v));
    return r;
  }
  let r = 0;
  for (const k of e.any) r = Math.max(r, evalSignal(k, v));
  return r;
}
export function signalNames(e: SignalExpr, out = new Set<string>()): Set<string> {
  if (typeof e === 'string') out.add(e);
  else if ('not' in e) signalNames(e.not, out);
  else for (const k of 'all' in e ? e.all : e.any) signalNames(k, out);
  return out;
}
/** couleur 0xRRGGBB envoyée à un tampon d'effets */
export function spark(q: Quads, bank: Bank, x: number, y: number, z: number, r: number, hex: number, a: number, add = 1): void {
  q.sprite(x, y, z, r, 0, 0, r, bank.cell.glow, ((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, a, add);
}
export const smoothTo = (v: number, target: number, rate: number, dt: number): number => target + (v - target) * Math.exp(-rate * dt);
