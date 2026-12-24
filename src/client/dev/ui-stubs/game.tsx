/**
 * Remplaçant de l'écran de jeu : une page avec des boutons « arriver », pour parcourir les menus
 * sans physique ni rendu. Les temps viennent de l'URL (?t=1900,2015) ou d'une valeur par défaut.
 */
import type { GameScreenProps } from '../../game/GameView';
import type { GameSession, LocalSessionOptions } from '../../game/session';

export const liveInput = () => 0;
export function createLocalSession(o: LocalSessionOptions): GameSession {
  const over = false;
  return { ...o, local: o.looks.map((_, i) => i), over, alpha: 0, net: null, update() {}, drainEvents: () => [], tracks: () => o.looks.map(() => [0]), results: () => [], dispose() {} } as unknown as GameSession;
}
export function GameScreen(p: GameScreenProps) {
  const ticks = (new URLSearchParams(location.search).get('t') ?? '1900,2015').split(',').map(Number);
  const done = (list: number[]) => p.onDone({ results: p.session.looks.map((_, i) => ({ ticks: list[i], faults: i })), tracks: p.session.looks.map(() => [0]) });
  return (
    <main style={{ padding: '3rem', display: 'grid', gap: '1rem', justifyItems: 'start' }}>
      <h1>{p.session.level.id}</h1>
      <p id="ghost">{p.ghost ? `fantôme ${p.ghost.names[0]} ${p.ghost.ticks}` : 'sans fantôme'}</p>
      <button id="win" onClick={() => done(ticks)}>arriver</button>
      <button id="swap" onClick={() => done([...ticks].reverse())}>arriver, ordre inverse</button>
      <button id="fail" onClick={() => done([-1, -1])}>ne pas arriver</button>
      <button id="quit" onClick={p.onQuit}>quitter</button>
      {p.onRestart && <button id="again" onClick={p.onRestart}>recommencer</button>}
    </main>
  );
}
