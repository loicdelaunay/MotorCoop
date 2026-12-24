import { Builder } from '@shared/levels/builder';
import type { DecorKind, LevelDef, LevelKind, PropDef, Skin, WorldId } from '@shared/types';

const BASE = -14;
const meta = (id: string, world: WorldId, kind: LevelKind, name: string) => ({
  id, world, kind, index: 1, name: { fr: name, en: name }, hint: { fr: '', en: '' }, killY: -9, medals: { gold: 1, silver: 2, bronze: 3 },
});

/** Copie figée du tout premier quai : la preuve de render-tracks.ts y reste valable même si la campagne change. */
export function quai(world: WorldId = 'docks'): LevelDef {
  const b = new Builder();
  b.pen(-14, 0, 'asphalt').flat(30).bumps(3, 3, 0.35).flat(8).kicker(5, 16).downTo(BASE);
  b.pen(43.5, 0.3, 'concrete').landing(5, 12).flat(12).ease(8, 1.6).flat(5).kicker(4, 20).downTo(BASE);
  b.container(82, -1.1, 2).container(88.2, -1.1, 4);
  b.pen(95, 0.6, 'asphalt').landing(5, 10).flat(10).stairs(3, 1.6, 0.25).flat(8).ease(9, -1.2).flat(14).downTo(BASE);
  b.pen(146.5, -0.2, 'asphalt').flat(4).downTo(BASE);
  b.checkpoint(56, -0.23).checkpoint(103, 0.16);
  b.deco('lamp', -6, 0).deco('containers', 4, 0, { paint: 1 }).deco('cone', 41, 0.7).deco('arrow', 36, 0).deco('gantry', 60, -6, { s: 1.4 });
  b.deco('floodlight', 70, 1.3).deco('forklift', 108, 0.1).deco('lamp', 126, 0.2);
  return b.build({ ...meta('quai', world, 'race', 'Premier quai'), spawn: [0, 0], finish: { x: 141, y: -3, w: 6, h: 12 } });
}

const SKINS: Skin[] = ['concrete', 'asphalt', 'brick', 'dirt', 'slag', 'wet', 'steel', 'grate', 'beam', 'container', 'scaffold', 'pipe', 'wood', 'pallet', 'hazard', 'spool', 'tire'];

/** 17 matières : une travée de 7 m chacune, puis des formes particulières. */
export function matieres(world: WorldId): LevelDef {
  const b = new Builder();
  SKINS.forEach((s, i) => {
    const x = i * 7;
    if (s === 'spool' || s === 'tire') {
      b.pen(x, -1.5, 'concrete').flat(7).downTo(BASE);
      b.disc(x + 1.8, -0.5, 1, s).disc(x + 4.2, -0.7, 0.8, s).disc(x + 6, -0.9, 0.6, s);
    } else if (i < 6) b.pen(x, 0, s).flat(3).ease(2, 0.5).ease(2, -0.5).downTo(BASE);
    else if (s === 'container') b.container(x + 0.4, -2.6, i);
    else if (s === 'pipe') b.box(x + 0.2, -0.9, 6.6, 0.9, s);
    else if (s === 'pallet') for (let k = 0; k < 5; k++) b.box(x + 0.3 + k * 1.3, -0.16 * ((k % 3) + 1), 1.25, 0.16 * ((k % 3) + 1), s);
    else b.box(x + 0.2, s === 'beam' ? -0.6 : -0.45, 6.6, s === 'beam' ? 0.6 : 0.45, s);
  });
  const X = SKINS.length * 7;
  // formes : conteneurs empilés, poutres inclinées, gros tuyaux, solides fantômes
  b.pen(X, 0, 'concrete').flat(46).downTo(BASE);
  b.container(X + 2, 0, 1).container(X + 8.2, 0, 3).container(X + 5, 2.6, 6);
  for (let k = 0; k < 8; k++) b.container(X + 16 + (k % 4) * 6.3, k < 4 ? 5.2 : 8, k);
  b.box(X + 17, 0.6, 7, 0.5, 'beam', undefined, 20).box(X + 25, 1.2, 0.5, 4, 'beam', 1).disc(X + 30, 1.1, 1.1, 'pipe').disc(X + 33, 0.7, 0.7, 'pipe', 0);
  b.box(X + 36, 0, 0.7, 4, 'pipe').box(X + 38, 2, 5, 0.5, 'pipe', 3, -15);
  b.pen(X + 40, 0, 'concrete', { ghost: true }).flat(4).slab(1.4);
  return b.build({ ...meta('matieres', world, 'race', 'Matières'), spawn: [2, 0.02], finish: { x: X + 60, y: -3, w: 6, h: 12 } });
}

/** Tous les mécanismes et tous les objets poussables. */
export function machines(world: WorldId): LevelDef {
  const b = new Builder();
  b.pen(-14, 0, 'concrete').flat(38).downTo(BASE);
  b.plate({ x: 4, y: 0, w: 1.6, signal: 'a', hold: 1 }).plate({ x: 9, y: 0, w: 2.4, weight: 2, signal: 'b' });
  b.dyno({ x: 15, y: 0.06, signal: 'd' });
  b.mover({ path: [[22, 0], [22, 5]], shape: [-1.6, -0.3, 1.6, -0.3, 1.6, 0, -1.6, 0], skin: 'grate', speed: 2, drive: { type: 'signal', signal: 'a' } });
  b.mover({ path: [[26, 0], [36, 0]], shape: [-1.8, -0.35, 1.8, -0.35, 1.8, 0, -1.8, 0], skin: 'steel', speed: 3, drive: { type: 'cycle', pause: 0.6 } });
  b.pen(39, 0, 'concrete').flat(6).downTo(BASE);
  b.rotor({ x: 45, y: -0.15, shape: [0, -0.15, 6, -0.15, 6, 0.15, 0, 0.15], skin: 'steel', from: 1.1, to: 0, speed: 0.7, drive: { type: 'signal', signal: { all: ['b'] } } });
  b.pen(51, 0, 'concrete').flat(5).downTo(BASE);
  b.seesaw({ x: 60, y: 0.4, len: 7, angle: 0.2 });
  b.pen(56, -1.2, 'concrete').flat(8).downTo(BASE);
  b.pen(64, 0, 'concrete').flat(4).downTo(BASE);
  b.balance({ a: [70.5, 1], b: [76.5, 1], w: 3.6, travel: 2, start: 0.4 });
  b.pen(79, 0, 'concrete').flat(4).downTo(BASE);
  b.bridge({ from: [83, 0], to: [95, 0], links: 12 });
  b.pen(95, 0, 'concrete').flat(60).downTo(BASE);
  b.pendulum({ x: 101, y: 9, len: 6.6, r: 1.1, amp: 0.7, period: 4, hazard: true }).pendulum({ x: 107, y: 8, len: 5.5, r: 0.6, amp: 0.4, period: 3, phase: 0.3 });
  b.hazard({ look: 'fire', x: 112, y: 0, w: 1.4, h: 4, dir: 'up' }).hazard({ look: 'steam', x: 116, y: 0, w: 1.3, h: 4, dir: 'up', phase: 0.75 });
  b.hazard({ look: 'metal', x: 120, y: 0, w: 1.4, h: 6, dir: 'down', phase: 0.6 }).hazard({ look: 'electric', x: 124, y: 0.6, w: 4, h: 0.8, dir: 'right', phase: 0.2, disable: 'd' });
  b.hazard({ look: 'fire', x: 130, y: 1.2, w: 3.5, h: 1.2, dir: 'left', on: 5, off: 0.1 });
  b.mover({ path: [[138, 5], [138, 1.4]], shape: [-1, -0.8, 1, -0.8, 1, 0.8, -1, 0.8], skin: 'steel', speed: 5, drive: { type: 'cycle', pause: 0.8 }, hazard: true });
  const props: Omit<PropDef, 'id'>[] = [
    { kind: 'crate', x: 142, y: 0.6, w: 1.2, mass: 30 },
    { kind: 'crate', x: 142.2, y: 1.6, w: 0.8, mass: 15 },
    { kind: 'block', x: 144.4, y: 0.7, w: 1.4, mass: 165, friction: 1 },
    { kind: 'barrel', x: 146.4, y: 0.45, w: 0.9, mass: 25, paint: 3 },
    { kind: 'cart', x: 148.6, y: 0.6, w: 2, h: 1.2, mass: 80 },
    { kind: 'ball', x: 151, y: 0.6, w: 1.2, mass: 120, skin: 'steel' },
    { kind: 'plank', x: 153.2, y: 0.15, w: 2.6, h: 0.16, mass: 12 },
  ];
  for (const p of props) b.prop(p);
  b.checkpoint(18, 0).checkpoint(41, 0).checkpoint(97, 0);
  return b.build({ ...meta('machines', world, 'coop', 'Machines'), spawn: [2.5, 0.02], spawnB: [-1, 0.02], finish: { x: 156, y: -1, w: 5, h: 9 }, weather: world === 'skyline' ? 'storm' : world === 'foundry' ? 'embers' : 'rain' });
}

const KINDS: [DecorKind, number, object?][] = [
  ['lamp', 6], ['floodlight', 6], ['cone', 2.5], ['barrier', 4], ['drum', 2.5], ['sign', 4, { text: 'QUAI 7' }], ['arrow', 4], ['fence', 5, { w: 8 }], ['forklift', 5], ['tires', 4], ['girders', 6], ['tarp', 5],
  ['chain', 3, { h: 4 }], ['cables', 6, { w: 6 }], ['pipes', 6, { w: 6 }], ['steam', 4], ['sparks', 4], ['smoke', 4], ['fireglow', 5], ['ladle', 6], ['furnace', 8], ['stack', 9], ['scaffolding', 6], ['containers', 16, { paint: 2 }],
  ['puddle', 5, { w: 4 }], ['text', 8, { text: 'DANGER' }], ['crane', 14], ['gantry', 26], ['ship', 20],
];
const HANG = new Set<DecorKind>(['chain', 'cables', 'ladle']);
/** Tous les décors, à la file. */
export function decors(world: WorldId): LevelDef {
  const b = new Builder();
  b.pen(-14, 0, world === 'foundry' ? 'steel' : 'concrete').flat(230).downTo(BASE);
  let x = 0;
  for (const [k, w, o] of KINDS) {
    b.deco(k, x + w / 2, HANG.has(k) ? 5 : 0, o);
    x += w;
  }
  b.deco('barrier', 14, 0, { layer: 1 }).deco('drum', 30, 0, { layer: 1 }).deco('chain', 50, 7, { layer: 1, h: 4 });
  return b.build({ ...meta('decors', world, 'race', 'Décors'), spawn: [0, 0], finish: { x: 210, y: -1, w: 5, h: 9 }, weather: world === 'docks' ? 'fog' : 'clear' });
}
export const decorAt = (): Record<string, number> => {
  let x = 0;
  const out: Record<string, number> = {};
  for (const [k, w] of KINDS) {
    out[k] = x + w / 2;
    x += w;
  }
  return out;
};
