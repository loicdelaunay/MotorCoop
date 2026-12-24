import type { Progress } from '../../../shared/progress';
import type { LevelDef } from '../../../shared/types';

/** Les commandes sont rappelées dans les premiers niveaux des docks… */
const TEACH_UNTIL = 3;
/** … et partout ailleurs tant que cet appareil n'a pas terminé autant de niveaux : un invité peut débuter à la fonderie. */
export const teaches = (level: Pick<LevelDef, 'world' | 'index'>, done: Progress): boolean =>
  (level.world === 'docks' && level.index <= TEACH_UNTIL) || Object.values(done).filter((p) => p.done).length < TEACH_UNTIL;

/**
 * Ce qui peut débloquer une équipe dans la section qui suit le checkpoint `from` (-1 = départ), dans l'ordre où le
 * dire : la machine la moins évidente, la remise en place (elle sort de toutes les impasses), puis les autres machines.
 */
export function sectionTips(level: Pick<LevelDef, 'checkpoints' | 'mechs' | 'spawn' | 'finish'>, from: number): string[] {
  const x0 = level.checkpoints[from]?.x ?? level.spawn[0];
  const x1 = (level.checkpoints[from + 1] ?? level.finish).x;
  const [lo, hi] = x0 < x1 ? [x0, x1] : [x1, x0];
  const here = new Set<string>();
  // une bascule se repère à son pivot, une balance à l'une ou l'autre de ses nacelles
  for (const m of level.mechs) if ((m.kind === 'balance' ? [m.a[0], m.b[0]] : 'x' in m ? [m.x] : []).some((x) => x > lo && x < hi)) here.add(m.kind);
  const tips: string[] = [];
  if (here.has('dyno')) tips.push('hud.tip.dyno');
  if (here.has('plate')) tips.push('hud.tip.plate');
  if (here.has('seesaw') || here.has('balance')) tips.push('hud.tip.weight');
  tips.splice(1, 0, 'hud.tip.reset');
  return tips;
}
