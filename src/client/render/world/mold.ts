import type { Container } from 'pixi.js';
import { SKINS, type Skin } from '@shared/types';
import type { Bank } from './bank';
import { Body, Geo, type MatOpts, type Scene } from './core';
import { SKIN_LOOK } from './theme';

/** Matières de construction : les 17 du jeu, plus celles des machines. « obj/x » et « tex/x » désignent une image. */
export type MatName = Skin | 'metal' | 'plain' | `obj/${string}`;

const matOf = (name: MatName): { tex: string; o: MatOpts } => {
  if (name === 'metal') return { tex: 'steel', o: { gloss: 0.34, relief: 0.8, tread: 1.15 } };
  if (name === 'plain') return { tex: 'beam', o: { gloss: 0.2, relief: 0.5, tread: 1.1 } };
  if (name in SKINS) {
    const l = SKIN_LOOK[name as Skin];
    return { tex: l.tex, o: { gloss: l.gloss, relief: l.relief, tread: l.tread, ember: l.ember ? 1 : 0, line: l.line ?? 0, z0: l.z0, tint: l.tint } };
  }
  return { tex: name, o: { gloss: 0.12, relief: 0.6 } };
};

/** Un moule range les sommets par matière ; il en sort un maillage par matière, déplacés ensemble. */
export class Mold {
  private readonly geos = new Map<MatName, Geo>();
  geo(name: MatName): Geo {
    let g = this.geos.get(name);
    if (!g) {
      g = new Geo();
      this.geos.set(name, g);
    }
    return g;
  }
  cast(scene: Scene, bank: Bank, extra: MatOpts = {}): Rig {
    const out: Body[] = [];
    for (const [name, geo] of this.geos) {
      if (geo.empty) continue;
      const m = matOf(name);
      const image = m.tex.startsWith('obj/');
      const tex = image ? bank.art(m.tex.slice(4)).tex : bank.tile(m.tex);
      out.push(new Body(scene, geo, tex, { gain: image ? 1 : bank.gain(m.tex), ...m.o, ...extra }));
    }
    return new Rig(out);
  }
}

/** Ensemble de maillages solidaires. */
export class Rig {
  constructor(readonly bodies: Body[]) {}
  addTo(c: Container): this {
    for (const b of this.bodies) c.addChild(b.mesh);
    return this;
  }
  set(x: number, y: number, a = 0): void {
    for (const b of this.bodies) b.set(x, y, a);
  }
  glow(hex: number, k: number): void {
    for (const b of this.bodies) b.setGlow(hex, k);
  }
  set alpha(a: number) {
    for (const b of this.bodies) b.alpha = a;
  }
  cull(x0: number, x1: number, y0: number, y1: number): void {
    for (const b of this.bodies) b.cull(x0, x1, y0, y1);
  }
  destroy(): void {
    for (const b of this.bodies) b.destroy();
  }
}
