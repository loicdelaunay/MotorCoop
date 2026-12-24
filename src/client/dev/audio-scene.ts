import { mk, type InputBits } from '@shared/input';
import type { LevelDef, WorldId, WorldView } from '@shared/types';

/** Piste d'essai : toutes les matières et tous les mécanismes, dans l'ordre où on les entend en roulant. */
export function testLevel(world: WorldId, weather: LevelDef['weather']): LevelDef {
  const slab = (x0: number, x1: number, skin: LevelDef['solids'][number]['skin'], y = 0) => ({ pts: [x0, y - 3, x0, y, x1, y, x1, y - 3], skin });
  return {
    id: 'docks-1',
    world,
    index: 1,
    kind: 'mixed',
    name: { fr: 'Banc sonore', en: 'Sound bench' },
    hint: { fr: '', en: '' },
    spawn: [0, 0],
    solids: [
      slab(-12, 16, 'concrete'),
      slab(16, 34, 'container'),
      slab(34, 50, 'wood'),
      slab(50, 66, 'grate'),
      slab(66, 84, 'dirt'),
      { pts: [84, -3, 84, 0, 91, 0, 98, 3, 98, -3], skin: 'steel' },
      slab(110, 134, 'concrete', 0.6),
      slab(134, 175, 'wet', 0.6),
      slab(175, 330, 'concrete', 0.6),
      { pts: [330, -3, 330, 8, 332, 8, 332, -3], skin: 'brick' },
    ],
    mechs: [
      { kind: 'plate', id: 'p1', x: 12, y: 0, w: 2, signal: 'a' },
      { kind: 'mover', id: 'm1', path: [[26, 6], [26, 9]], shape: [-2, -0.2, 2, -0.2, 2, 0.2, -2, 0.2], skin: 'steel', speed: 1.2, drive: { type: 'signal', signal: 'a', latch: true } },
      { kind: 'hazard', id: 'h1', look: 'fire', x: 56, y: 5, w: 2, h: 3, on: 1, off: 1 },
      { kind: 'pendulum', id: 'w1', x: 76, y: 14, len: 8, r: 0.6, amp: 0.7, period: 3 },
      { kind: 'mover', id: 'm2', path: [[120, 6], [126, 6]], shape: [-1, -0.2, 1, -0.2, 1, 0.2, -1, 0.2], skin: 'steel', speed: 2, drive: { type: 'cycle', pause: 0.6 } },
    ],
    props: [
      { id: 'c1', kind: 'crate', x: 119, y: 1.4, w: 0.8, mass: 14 },
      { id: 'b1', kind: 'barrel', x: 128, y: 1.2, w: 0.7, mass: 20 },
    ],
    checkpoints: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 150, y: 0.6 }],
    finish: { x: 300, y: 0, w: 4, h: 6 },
    killY: -20,
    kills: [],
    decor: [],
    medals: { gold: 20, silver: 30, bronze: 40 },
    weather,
    bounds: { x0: -12, x1: 330, y0: -10, y1: 20 },
  };
}

/** Pilote automatique : gaz, assiette à plat en l'air, et quelques gestes placés pour l'écoute. */
export function autopilot(v: WorldView, player: number): InputBits {
  const b = v.bikes[player];
  if (!b) return mk(0);
  const t = v.tick / 60;
  if (v.countdown > 0) {
    const rev = player === 0 ? t % 1 < 0.35 : (t + 0.4) % 1.2 < 0.5;
    return mk(rev ? 1 : 0);
  }
  const lean = Math.max(-1, Math.min(1, b.airTicks > 4 ? b.chassis.a * 2.2 + 0.1 : 0.3));
  const cruise = player === 0 ? 1 : 0.82;
  const x = b.chassis.x;
  if (x > 238 && x < 262) return mk(0, 0, 1);
  if (x > 215 && x < 226) return mk(0, lean);
  const emote = player === 0 && x > 200 && x < 203 ? 1 : player === 1 && x > 190 && x < 193 ? 5 : 0;
  return mk(cruise, lean, 0, false, emote);
}
