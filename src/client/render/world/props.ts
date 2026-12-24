import type { Pose, PropDef } from '@shared/types';
import type { Actor, Stage } from './actors';
import { frame, type Geo } from './core';
import { Mold, type Rig } from './mold';
import { disc, extrude } from './shapes';
import { CONTAINER_PAINTS, mixHex } from './theme';

/** face carrée illustrée, posée sur l'avant d'une caisse */
const face = (g: Geo, w: number, h: number, z: number, color = 0xffffff): void => {
  const P = (x: number, y: number, u: number, v: number) => g.v(x, y, z, 0, 0, -1, u, v, color, 0, 1, 5);
  g.quad(P(-w / 2, h / 2, 0.008, 0.008), P(w / 2, h / 2, 0.992, 0.008), P(w / 2, -h / 2, 0.992, 0.992), P(-w / 2, -h / 2, 0.008, 0.992));
};

/** Objet poussable : un volume par genre, posé sur la pose interpolée de la simulation. */
class Prop implements Actor {
  private readonly rig: Rig;
  constructor(s: Stage, d: PropDef, private readonly pose: Pose) {
    const m = new Mold();
    const w = d.w;
    const h = d.h ?? d.w;
    const paint = d.paint === undefined ? null : CONTAINER_PAINTS[((d.paint % 8) + 8) % 8];
    if (d.kind === 'crate' || d.kind === 'block') {
      const crate = d.kind === 'crate';
      const z = Math.min(0.62, Math.max(0.36, w * 0.5));
      m.geo(crate ? 'wood' : 'metal').box(frame(), -w / 2, -h / 2, -z, w / 2, h / 2, z * 1.25, crate ? 0xe2c8a0 : 0x8f9ba1, crate ? 1.6 : 1.4, { noFront: true });
      face(m.geo(crate ? 'obj/crate' : 'obj/block'), w, h, -z);
      if (!crate) {
        // rebord vert : cette masse se pousse à deux
        const g = m.geo('plain');
        g.box(frame(), -w / 2 - 0.012, h / 2 - 0.1, -z - 0.012, w / 2 + 0.012, h / 2 - 0.04, z * 1.25, 0x5fae6b, 1);
        if (s.bank.art('block').image) for (const u of [-1, 1]) extrude(g, [u * w * 0.4, -h * 0.4, u * w * 0.24, -h * 0.32, u * w * 0.24, -h * 0.48], -z - 0.02, -z, 1, 0x6fc67c);
      }
    } else if (d.kind === 'barrel') {
      const c = paint ?? 0xa8503a;
      disc(m.geo('obj/barrel'), 0, 0, -0.52, w / 2, mixHex(c, 0xffffff, 0.12));
      const g = m.geo('plain');
      g.rim(0, 0, -0.52, 0.72, w / 2, c, 1.2, 28);
      for (const z of [-0.52, -0.12, 0.3, 0.68]) g.rim(0, 0, z, z + 0.045, w / 2 + 0.022, mixHex(c, 0xffffff, 0.15), 1.2, 28);
    } else if (d.kind === 'ball') m.geo('steel').sphere(0, 0, w / 2, 0x9aa4a9, 1.8, 32);
    else if (d.kind === 'cart') {
      // benne : la face illustrée porte aussi les roues, le volume derrière lui donne son épaisseur
      m.geo('metal').box(frame(), -w / 2 + 0.05, -h * 0.12, -0.46, w / 2 - 0.05, h / 2 - 0.03, 0.6, 0xa8745a, 1.5, { noFront: true });
      m.geo('plain').box(frame(), -w / 2 + 0.1, h / 2 - 0.06, -0.4, w / 2 - 0.1, h / 2 - 0.02, 0.54, 0x17110e, 1);
      m.geo('obj/cart').card(-w / 2, -h / 2, w, h, -0.5, [0.004, 0.004, 0.996, 0.996]);
    } else m.geo('wood').box(frame(), -w / 2, -h / 2, -0.52, w / 2, h / 2, 0.7, 0xf0d8b0, 1.6);
    this.rig = m.cast(s.scene, s.bank).addTo(s.solids);
  }
  update(s: Stage): void {
    const { x, y, a } = this.pose;
    this.rig.set(x, y, a);
    this.rig.cull(s.x0, s.x1, s.y0, s.y1);
  }
  destroy(): void {
    this.rig.destroy();
  }
}
export const buildProps = (props: readonly PropDef[], s: Stage, poses: Pose[]): Actor[] => props.map((p, i) => new Prop(s, p, poses[i]));
