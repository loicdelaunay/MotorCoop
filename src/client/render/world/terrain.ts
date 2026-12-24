import type { Container } from 'pixi.js';
import type { LevelDef, Skin, SolidDef } from '@shared/types';
import type { Bank } from './bank';
import { frame, LIT, SCREEN, type Scene } from './core';
import type { Ground } from './ground';
import { Mold, type Rig } from './mold';
import { hashText, rng } from './noise';
import { asRect, disc, slabs, solid, strut } from './shapes';
import { mixHex, SKIN_LOOK, THEMES } from './theme';

/** Tout ce qui ne bouge pas : solides, étais, habillage des façades. Construit une fois, élagué par tronçons. */
export interface Terrain {
  rigs: Rig[];
  /** solides fantômes du premier plan, avec leur emprise pour s'effacer devant une moto ; rest = opacité au repos */
  ghosts: { rig: Rig; x0: number; x1: number; y0: number; y1: number; alpha: number; rest: number }[];
}

const CHUNK = 26;
/** matières qui forment des massifs pleins : quais, dalles, terre-pleins */
const MASS = new Set<Skin>(['concrete', 'asphalt', 'brick', 'dirt', 'slag', 'wet']);
const LIGHT = new Set<Skin>(['scaffold', 'wood', 'steel', 'grate', 'beam', 'pipe', 'hazard', 'container', 'pallet']);

export function buildTerrain(level: LevelDef, ground: Ground, scene: Scene, bank: Bank, back: Container, front: Container): Terrain {
  const theme = THEMES[level.world];
  const molds = new Map<number, Mold>();
  const near = (x: number): Mold => {
    const k = Math.floor(x / CHUNK);
    let m = molds.get(k);
    if (!m) molds.set(k, (m = new Mold()));
    return m;
  };
  const rigs: Rig[] = [];
  const ghosts: Terrain['ghosts'] = [];
  const r = rng(hashText(level.id));

  level.solids.forEach((s) => {
    const b = bounds(s.pts);
    const ao = (x: number, y: number, nx: number, ny: number) => ground.occlusion(x, y, nx, ny);
    if (s.ghost) {
      // un simple poteau net devant la piste coupe l'image et semble s'arrêter dans le vide : les silhouettes
      // floues du premier plan (overlay.ts) donnent déjà cette profondeur, en mieux
      if (s.skin === 'beam' && b.x1 - b.x0 < 0.8) return;
      const m = new Mold();
      solid(m, s.pts, s.skin, { paint: s.paint, beamPaint: theme.beamPaint, z: [-1.75, -1.15] });
      // un danger ne doit jamais se cacher derrière un ornement
      const veiled = level.mechs.some((k) => (k.kind === 'hazard' && k.x < b.x1 + 1 && k.x + k.w > b.x0 - 1) || (k.kind === 'pendulum' && k.hazard === true && Math.abs(k.x - (b.x0 + b.x1) / 2) < k.len * Math.sin(k.amp) + k.r) || (k.kind === 'mover' && k.hazard === true && Math.abs(k.path[0][0] - (b.x0 + b.x1) / 2) < 3));
      const rest = veiled ? 0.3 : 1;
      ghosts.push({ rig: m.cast(scene, bank).addTo(front), ...b, alpha: rest, rest });
      return;
    }
    // les très longs solides ont leur propre moule : leur emprise ne doit pas empêcher d'élaguer les voisins
    const mold = b.x1 - b.x0 > CHUNK * 1.5 ? new Mold() : near((b.x0 + b.x1) / 2);
    solid(mold, s.pts, s.skin, { paint: s.paint, beamPaint: theme.beamPaint, ao, wall: level.world === 'foundry' ? 'brick' : 'concrete' });
    if (MASS.has(s.skin) && b.y1 - b.y0 > 3) facade(mold, s, level, r, bank);
    if (LIGHT.has(s.skin)) supports(mold, s, b, ground, level);
    if (b.x1 - b.x0 > CHUNK * 1.5) rigs.push(mold.cast(scene, bank).addTo(back));
  });
  for (const m of molds.values()) rigs.push(m.cast(scene, bank).addTo(back));
  return { rigs, ghosts };
}

const bounds = (p: number[]) => {
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (let i = 0; i < p.length; i += 2) {
    b.x0 = Math.min(b.x0, p[i]);
    b.x1 = Math.max(b.x1, p[i]);
    b.y0 = Math.min(b.y0, p[i + 1]);
    b.y1 = Math.max(b.y1, p[i + 1]);
  }
  return b;
};

/** Une plateforme en l'air a besoin de tenir debout : étais tubulaires contreventés jusqu'au sol, ou jusque dans la brume. */
function supports(mold: Mold, s: SolidDef, b: ReturnType<typeof bounds>, ground: Ground, level: LevelDef): void {
  const q = asRect(s.pts);
  if (b.x1 - b.x0 < 1.6 || (q && Math.abs(q.f.s) > 0.75)) return;
  const under = slabs(s.pts);
  const bottom = (x: number) => {
    let y = Infinity;
    for (const [a, c, ya, yb] of under) if (x >= a - 1e-3 && x <= c + 1e-3) y = Math.min(y, ya + ((yb - ya) * (x - a)) / (c - a));
    return y;
  };
  const w = b.x1 - b.x0;
  const n = Math.max(2, Math.round(w / 4.2) + 1);
  const g = mold.geo('metal');
  const deep = level.killY - 7;
  const c = mixHex(0xb9c3c6, THEMES[level.world].beamPaint, 0.35);
  const z = 0.42;
  let prev: { x: number; y0: number; y1: number } | null = null;
  for (let k = 0; k < n; k++) {
    const x = b.x0 + 0.45 + ((w - 0.9) * k) / (n - 1);
    const y1 = bottom(x);
    if (!Number.isFinite(y1)) continue;
    const at = ground.below(x, y1 - 0.02);
    const y0 = Number.isFinite(at) ? at : deep;
    const open = y1 - y0 > 0.7 && !ground.inside(x, y1 - 0.3, s.pts);
    if (open) {
      strut(g, x, y0, x, y1, z, 0.075, c, 0.95, y1 - y0, 0);
      strut(g, x, y0, x, y1, z + 0.5, 0.06, mixHex(c, 0x05080a, 0.35), 0.8, y1 - y0, 0);
      g.box(frame(x, y1 - 0.06), -0.17, -0.06, z - 0.15, 0.17, 0.05, z + 0.65, c, 1.5, { ao: 0.7 });
      if (Number.isFinite(at)) g.box(frame(x, y0), -0.17, 0, z - 0.15, 0.17, 0.07, z + 0.65, c, 1.5, { ao: 0.7 });
      if (prev) {
        const lo = Math.max(prev.y0, y0) + 0.3;
        for (let hi = Math.min(prev.y1, y1) - 0.25; hi - lo > 1.1; hi -= 3) {
          const low = Math.max(lo, hi - 2.7);
          const d = y1 - hi;
          strut(g, prev.x, hi, x, hi, z + 0.02, 0.045, c, 0.9, d, d);
          strut(g, prev.x, low, x, hi, z + 0.05, 0.036, mixHex(c, 0x05080a, 0.2), 0.85, d + 2.7, d);
          strut(g, prev.x, hi, x, low, z + 0.09, 0.036, mixHex(c, 0x05080a, 0.35), 0.8, d, d + 2.7);
        }
      }
    }
    prev = open ? { x, y0, y1 } : null;
  }
}

/** Habillage des massifs : ce sont les grandes surfaces de l'image, elles doivent raconter le lieu. */
function facade(mold: Mold, s: SolidDef, level: LevelDef, r: () => number, bank: Bank): void {
  const sl = slabs(s.pts);
  const L = SKIN_LOOK[s.skin];
  const z = L.z0;
  /** plus basse arête du dessus et plus haute arête du dessous entre a et b */
  const span = (a: number, b: number): [number, number] => {
    let top = Infinity;
    let bot = -Infinity;
    let cover = 0;
    for (const [x0, x1, ya, yb, ta, tb] of sl) {
      if (x1 <= a || x0 >= b) continue;
      top = Math.min(top, ta, tb);
      bot = Math.max(bot, ya, yb);
      cover += Math.min(b, x1) - Math.max(a, x0);
    }
    return cover > (b - a) * 0.98 ? [top, bot] : [0, 0];
  };
  const x0 = sl[0][0];
  const x1 = sl[sl.length - 1][1];
  const metal = mold.geo('metal');
  const plain = mold.geo('plain');
  const mass = mold.geo(s.skin);

  if (level.world === 'docks') {
    // quai : défenses en pneus sur chaînes, échelles, organeaux, tuyaux de vidange
    for (let x = x0 + 2.2; x < x1 - 1.6; x += 3.4 + r() * 3.6) {
      const [top, bot] = span(x - 0.7, x + 0.7);
      const kind = r();
      if (top - bot < 2.8) continue;
      if (kind < 0.46) {
        const y = top - 1.25 - r() * 0.3;
        const t = mold.geo('obj/tyre');
        disc(t, x, y, z - 0.24, 0.52);
        mold.geo('tire').rim(x, y, z - 0.24, z, 0.52, 0xffffff, 1.2);
        for (const d of [-0.3, 0.3]) strut(metal, x + d * 0.6, y + 0.4, x + d, top - 0.12, z - 0.05, 0.025, 0x8a8f90);
      } else if (kind < 0.62) {
        for (const d of [-0.24, 0.24]) strut(metal, x + d, top - 3.4, x + d, top + 0.05, z - 0.13, 0.028, 0xa58a6a);
        for (let y = top - 0.25; y > top - 3.3; y -= 0.34) strut(metal, x - 0.24, y, x + 0.24, y, z - 0.13, 0.02, 0xa58a6a);
      } else if (kind < 0.8) {
        const y = top - 1.6 - r();
        plain.rim(x, y, z - 0.22, z, 0.26, 0x6b5a4c, 1, 18);
        plain.disc(x, y, z - 0.22, 0.17, 0.26, 0x8c7763, 1, { seg: 18 });
        plain.disc(x, y, z - 0.02, 0, 0.17, 0x07090a, 1, { seg: 18, kind: LIT });
        mass.box(frame(x, y - 1.5), -0.16, -1.2, z - 0.003, 0.16, 1.2, z, 0x4c5a55, L.m, {});
      } else {
        metal.box(frame(x, top - 0.75), -0.2, -0.2, z - 0.05, 0.2, 0.2, z, 0x9a8f86, 1.4);
        metal.disc(x, top - 1.02, z - 0.09, 0.13, 0.19, 0x9a8f86, 1.4, { seg: 18, bevel: 0.5 });
      }
    }
    curb(mold, sl, L.z1, r);
  } else if (level.world === 'foundry') {
    // usine : conduites le long du mur, bouches incandescentes, plaques rivetées
    for (let x = x0 + 1.5; x < x1 - 3.2; ) {
      const w = 4 + r() * 6;
      const [top, bot] = span(x, Math.min(x + w, x1 - 0.4));
      const e = Math.min(x + w, x1 - 0.4);
      if (top - bot > 3 && e - x > 2.4) {
        const y = top - 1.15 - r() * 0.5;
        const k = r();
        if (k < 0.5) {
          strut(metal, x, y, e, y, z - 0.16, 0.13, 0x8c6a55);
          strut(metal, x, y - 0.36, e, y - 0.36, z - 0.12, 0.08, 0x74808a);
          for (let q = x + 0.4; q < e; q += 1.9) metal.box(frame(q, y - 0.16), -0.05, -0.36, z - 0.32, 0.05, 0.32, z, 0x4c4a48, 1.4);
          strut(metal, e - 0.13, y, e - 0.13, y - 4, z - 0.16, 0.13, 0x8c6a55);
        } else if (bank.hasImage('obj/furnace')) {
          // portes de four encastrées, éclairées de l'intérieur
          for (let q = x + 0.5; q + 1.6 < e; q += 3.1) {
            const o = mold.geo('obj/furnace');
            const h = 2.1;
            const w = h * 0.777;
            const P = (dx: number, dy: number, u: number, v: number) => o.v(q + dx, y + 0.2 - dy, z - 0.02, 0, 0, -1, u, v, 0xffffff, dy, 1, SCREEN);
            o.quad(P(0, 0, 0.004, 0.004), P(w, 0, 0.996, 0.004), P(w, h, 0.996, 0.996), P(0, h, 0.004, 0.996));
          }
        } else {
          for (let q = x + 0.6; q + 1.5 < e; q += 2.6) {
            metal.box(frame(q, y - 0.85), -0.1, -0.1, z - 0.06, 1.6, 1.0, z, 0x5c524c, 1.4);
            plain.box(frame(q, y - 0.85), 0, 0, z - 0.065, 1.5, 0.9, z - 0.061, mixHex(0xff7a20, 0x5a1602, r() * 0.7), 1, { kind: LIT, noFront: false });
            for (let j = 0; j < 6; j++) metal.box(frame(q + 0.1 + j * 0.25, y - 0.85), 0, 0, z - 0.1, 0.09, 0.9, z - 0.066, 0x2a2422, 1.4);
          }
        }
      }
      x = e + 1.2 + r() * 3;
    }
    rail(mold, sl, L.z1, 0x6e5a4c, r);
  } else {
    // tour en chantier : poteaux, planchers et alvéoles, étage par étage jusque dans la brume
    const bay = 3.4;
    for (let x = x0 + 0.5; x + bay < x1; x += bay + 0.45) {
      const [top, bot] = span(x, x + bay);
      if (top - bot < 3.4) continue;
      for (let f = 0; f < 4; f++) {
        const y = top - 0.95 - f * 3.1;
        if (y - 2.3 < bot) break;
        // alvéole peinte, choisie au hasard ; les étages du bas s'assombrissent
        const i = Math.floor(r() * 6);
        const [u, v] = [(i % 3) / 3, i < 3 ? 0.5 : 0];
        const c = mixHex(0xffffff, 0x0c0f18, 0.12 + f * 0.24);
        const q = mold.geo('obj/bays');
        const P = (dx: number, dy: number, du: number, dv: number) => q.v(x + dx, y + dy, z - 0.004, 0, 0, -1, u + du / 3, v + dv / 2, c, -dy + f * 3, 1, SCREEN);
        q.quad(P(0, 0, 0.01, 0.01), P(bay, 0, 0.99, 0.01), P(bay, -2.3, 0.99, 0.99), P(0, -2.3, 0.01, 0.99));
        mass.box(frame(x, y - 2.3), -0.1, -0.16, z - 0.16, bay + 0.1, 0.02, z, 0xc8ccd4, L.m, { down: f * 1.4 });
        if (i % 2) for (const h of [0.55, 1.05]) strut(metal, x, y - 2.3 + h, x + bay, y - 2.3 + h, z - 0.08, 0.028, 0xc06238);
      }
    }
    rail(mold, sl, L.z1, 0x8b93a6, r);
  }
}

/** bordure de quai et bittes d'amarrage, au fond de la bande de roulement */
function curb(mold: Mold, sl: number[][], z1: number, r: () => number): void {
  const g = mold.geo('concrete');
  const m = mold.geo('metal');
  for (const [a, b, , , ta, tb] of sl) {
    if (b - a < 0.3 || Math.abs(tb - ta) > (b - a) * 0.7) continue;
    const l = Math.hypot(b - a, tb - ta);
    g.box(frame(a, ta, Math.atan2(tb - ta, b - a)), 0, -0.02, z1 - 0.22, l, 0.17, z1, 0xcfd2cc, 4, { ao: 0.9 });
  }
  const x0 = sl[0][0];
  const x1 = sl[sl.length - 1][1];
  for (let x = x0 + 4 + r() * 4; x < x1 - 2; x += 8 + r() * 6) {
    const s = sl.find((q) => q[0] <= x && q[1] >= x);
    if (!s || Math.abs(s[5] - s[4]) > 0.05 * (s[1] - s[0])) continue;
    const y = s[4] + 0.12;
    m.tube({ x, y, c: 0, s: 1 }, 0, 0.42, 0, z1 - 0.12, 0.15, 0x59636a, 1, 12);
    m.tube({ x, y, c: 0, s: 1 }, 0.38, 0.52, 0, z1 - 0.12, 0.23, 0x6a757c, 1, 12);
  }
}

/** garde-corps au fond de la piste, par travées, avec des trous */
function rail(mold: Mold, sl: number[][], z1: number, color: number, r: () => number): void {
  const g = mold.geo('metal');
  const z = z1 - 0.08;
  let run = 0;
  let gap = 2 + r() * 4;
  for (const [a, b, , , ta, tb] of sl) {
    const slope = (tb - ta) / (b - a);
    for (let x = a; x < b; ) {
      const e = Math.min(b, x + 1.5);
      if (gap > 0) gap -= e - x;
      else if (Math.abs(slope) < 0.8) {
        const ya = ta + slope * (x - a);
        const yb = ta + slope * (e - a);
        for (const h of [0.5, 0.95]) strut(g, x, ya + h, e, yb + h, z, 0.026, color);
        if (e - x > 0.4) strut(g, x, ya, x, ya + 0.97, z, 0.032, color);
        run += e - x;
        if (run > 14 + r() * 18) {
          run = 0;
          gap = 3 + r() * 6;
        }
      }
      x = e;
    }
  }
}
