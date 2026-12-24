import { Builder } from '../../shared/levels/builder';
import type { LevelDef, LevelKind } from '../../shared/types';

/**
 * Niveaux figés de la démo et des tests de la boucle de jeu. Ils ne suivent pas la campagne : les
 * pistes d'entrées de game-tapes.json ont été enregistrées sur cette version exacte de la course.
 */
export function raceLevel(): LevelDef {
  const base = -14;
  const b = new Builder();
  b.pen(-14, 0, 'asphalt').flat(30).bumps(3, 3, 0.35).flat(8).kicker(5, 16).downTo(base);
  b.pen(43.5, 0.3, 'concrete').landing(5, 12).flat(12).ease(8, 1.6).flat(5).kicker(4, 20).downTo(base);
  b.container(82, -1.1, 2).container(88.2, -1.1, 4);
  b.pen(95, 0.6, 'asphalt').landing(5, 10).flat(10).stairs(3, 1.6, 0.25).flat(8).ease(9, -1.2).flat(14).downTo(base);
  b.pen(146.5, -0.2, 'asphalt').flat(4).downTo(base);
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

/** Entraide : une plaque, une passerelle, deux checkpoints. */
export function coopLevel(kind: LevelKind = 'coop'): LevelDef {
  const b = new Builder();
  b.pen(-14, 0, 'concrete').flat(34).bumps(2, 3, 0.3).flat(27.6).downTo(-14);
  b.pen(60, 0, 'concrete').flat(60).downTo(-14);
  b.plate({ x: 14, y: 0, w: 2, signal: 's' });
  b.mover({ path: [[56.8, -3], [56.8, 0]], shape: [-3.2, -0.3, 3.2, -0.3, 3.2, 0, -3.2, 0], skin: 'steel', speed: 2, drive: { type: 'signal', signal: 's', latch: true } });
  b.checkpoint(22, 0, { spawn: [22, 0], spawnB: [19, 0] }).checkpoint(70, 0, { spawn: [70, 0], spawnB: [67, 0] });
  return b.build({
    id: 'docks-3',
    world: 'docks',
    index: 3,
    kind,
    name: { fr: 'La passerelle', en: 'The gangway' },
    hint: { fr: 'L’un tient la plaque, l’autre passe. Personne n’avance seul.', en: 'One holds the plate, the other crosses. Nobody gets through alone.' },
    spawn: [0, 0],
    spawnB: [-3, 0],
    finish: { x: 108, y: -3, w: 6, h: 12 },
    killY: -9,
    medals: { gold: 40, silver: 60, bronze: 90 },
  });
}
