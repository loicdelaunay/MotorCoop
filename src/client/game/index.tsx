import { GameRenderer } from '../render/index';
import { audio } from '../audio/index';
import type { Engine } from './engine';
import { GameView, type GameScreenProps } from './GameView';

/** Objet stable : GameView recrée son rendu si le moteur change. */
const engine: Engine = { createRenderer: (host, opts) => GameRenderer.create(host, opts), audio };

/** Écran de jeu complet : rendu, son, HUD, pause et tactile autour d'une session. */
export function GameScreen(props: GameScreenProps) {
  return <GameView {...props} engine={engine} />;
}

export type { GameScreenProps } from './GameView';
export type { GameSession, InputSource, LocalSessionOptions } from './session';
export { createLocalSession } from './session';
export type { DeviceKind, GameInput, InputDevices, PlayerDevice } from './input';
export { createInput, liveInput } from './input';
export { keyLabel, loadKeyLayout } from './input/keyboard';
export { initPhysics } from '@shared/sim/sim';
