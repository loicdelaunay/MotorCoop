import { signal } from '@preact/signals';

export type Route = 'title' | 'lobby' | 'map' | 'board' | 'garage' | 'play' | 'results' | 'settings' | 'help' | 'credits';

/** Écran affiché. Ne pas l'écrire directement : passer par go / swap / back pour que l'historique suive. */
export const route = signal<Route>('title');

interface Entry {
  mc: Route;
  /** nombre d'écrans derrière nous : 0 = on est entré dans le jeu par ici */
  d: number;
}
const depth = (): number => {
  const s = history.state as Entry | null;
  return s && typeof s.d === 'number' ? s.d : 0;
};

/** Copie de la pile d'écrans : le navigateur ne laisse pas lire son historique. */
let trail: Route[] = ['title'];

/**
 * Appelé à CHAQUE changement d'écran, bouton Retour du navigateur compris. Peut rediriger :
 * on ne revient pas dans une partie ou des résultats qui n'existent plus.
 */
let guard: (from: Route, to: Route) => Route = (_from, to) => to;
export const setGuard = (g: typeof guard): void => void (guard = g);

function show(to: Route, d: number, how: 'push' | 'replace'): void {
  const mc = guard(route.value, to);
  trail = [...trail.slice(0, d), mc];
  const e: Entry = { mc, d };
  if (how === 'push') history.pushState(e, '');
  else history.replaceState(e, '');
  route.value = mc;
}

export function go(to: Route): void {
  if (to !== route.value) show(to, depth() + 1, 'push');
}
/** Remplace l'écran courant : Retour ramènera à l'écran d'avant. */
export const swap = (to: Route): void => show(to, depth(), 'replace');

export function back(): void {
  if (depth() > 0) history.back();
  else if (route.value !== 'title') swap('title');
}
/** Remonte jusqu'à l'écran voulu s'il est derrière nous, sinon y va directement. */
export function backTo(to: Route): void {
  const i = trail.lastIndexOf(to, trail.length - 2);
  if (i >= 0) history.go(i - (trail.length - 1));
  else swap(to);
}

export function startNav(): void {
  history.replaceState({ mc: 'title', d: 0 } satisfies Entry, '');
  window.addEventListener('popstate', (ev) => {
    const e = ev.state as Entry | null;
    show(e?.mc ?? 'title', e?.d ?? 0, 'replace');
  });
}
