import type { LevelDef } from '../types';
import { Builder } from './builder';

const BASE = -14;

/** Premier niveau : apprendre à accélérer, se pencher, sauter. */
function docks1(): LevelDef {
  const b = new Builder();
  b.pen(-14, 0, 'asphalt').flat(30).bumps(3, 3, 0.35).flat(8).kicker(5, 16).downTo(BASE);
  b.pen(43.5, 0.3, 'concrete').landing(5, 12).flat(12).ease(8, 1.6).flat(5).kicker(4, 20).downTo(BASE);
  b.container(82, -1.1, 2).container(88.2, -1.1, 4);
  b.pen(95, 0.6, 'asphalt').landing(5, 10).flat(10).stairs(3, 1.6, 0.25).flat(8).ease(9, -1.2).flat(14).downTo(BASE);
  b.pen(146.5, -0.2, 'asphalt').flat(4).downTo(BASE);
  b.checkpoint(56, -0.23).checkpoint(103, 0.16);
  b.deco('lamp', -6, 0).deco('containers', 4, 0, { paint: 1 }).deco('cone', 41, 0.7).deco('arrow', 36, 0).deco('gantry', 60, -6, { s: 1.4 });
  b.deco('floodlight', 70, 1.3).deco('forklift', 108, 0.1).deco('lamp', 126, 0.2);
  return b.build({
    id: 'docks-1',
    world: 'docks',
    index: 1,
    kind: 'race',
    name: { fr: 'Premier quai', en: 'First quay' },
    hint: { fr: 'Penche-toi en avant dans les montées, en arrière sur les tremplins.', en: 'Lean forward uphill, lean back on ramps.' },
    spawn: [0, 0],
    finish: { x: 141, y: -3, w: 6, h: 12 },
    killY: -9,
    medals: { gold: 16, silver: 20, bronze: 30 },
  });
}

export const docks = (): LevelDef[] => [docks1()];
