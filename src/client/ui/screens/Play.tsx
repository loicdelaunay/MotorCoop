import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { GameScreenProps } from '../../game/index';
import { t } from '../../i18n';
import { finishMatch, match, quitMatch, restart } from '../flow';
import { toast } from '../kit';
import { loadGame } from '../modules';
import { roomGuest } from '../roomflow';

/** Cadre de l'écran de jeu : tout le reste (rendu, HUD, pause, tactile) appartient au module game. */
export function Play() {
  const m = match.value;
  const [Game, setGame] = useState<ComponentType<GameScreenProps> | null>(null);
  useEffect(() => {
    let alive = true;
    loadGame().then(
      (g) => alive && setGame(() => g.GameScreen),
      () => {
        if (!alive) return;
        toast(t('play.fail'), true);
        quitMatch();
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  if (!m || !Game)
    return (
      <main class="screen s-play" aria-busy="true">
        <p class="stencil">{t('play.preparing')}</p>
      </main>
    );
  return <Game session={m.session} mode={m.mode} ghost={m.ghost} onQuit={quitMatch} onRestart={m.mode === 'net' && roomGuest.value ? undefined : restart} onDone={finishMatch} />;
}
