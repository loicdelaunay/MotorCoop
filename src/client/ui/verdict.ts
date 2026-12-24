import type { LevelKind, PlayerResult } from '../../shared/types';

/** Ce qu'une liste d'arrivées vaut, finie ou interrompue. Sans état ni signal : les tests le lisent directement. */

/**
 * Temps qui compte, -1 sinon : en course, le mien (`mine` : joueurs de cet appareil, le meilleur des deux sur le même
 * écran) ; ailleurs celui du dernier arrivé, et il faut que les deux arrivent.
 */
export function keptTicks(kind: LevelKind, mine: readonly number[], r: readonly PlayerResult[]): number {
  if (kind !== 'race') return r.some((x) => x.ticks < 0) ? -1 : Math.max(...r.map((x) => x.ticks));
  const done = mine.map((i) => r[i].ticks).filter((x) => x >= 0);
  return done.length ? Math.min(...done) : -1;
}

/** null : seul, épreuve d'équipe pure, ou personne à l'arrivée */
export function winnerOf(kind: LevelKind, r: readonly PlayerResult[]): 0 | 1 | 'tie' | null {
  if (r.length < 2 || kind === 'coop') return null;
  const [a, b] = r.map((x) => (x.ticks < 0 ? Infinity : x.ticks));
  return a === b ? (a === Infinity ? null : 'tie') : a < b ? 0 : 1;
}
