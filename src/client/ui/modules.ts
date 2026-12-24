import { effect, type Signal } from '@preact/signals';
import { BUILTIN_FACES, type FaceSet, type PlayerLook } from '@shared/cosmetics';
import type { audio as Audio } from '../audio/index';
import { settings } from '../store';
import type { Route } from './nav';

/**
 * Chargement à la demande des gros modules. Le titre s'affiche avec Preact seul ; PixiJS, Rapier, MediaPipe
 * et le réseau arrivent ensuite, en tâche de fond ou quand on en a besoin.
 * Un échec n'est pas mémorisé : après une coupure, réessayer suffit.
 */
function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => {
    p ??= load().catch((e: unknown) => {
      p = null;
      throw e;
    });
    return p;
  };
}

export const loadGame = lazy(async () => {
  const [game, sim] = await Promise.all([import('../game/index'), import('@shared/sim/sim')]);
  await sim.initPhysics();
  return game;
});
export const loadNet = lazy(() => import('../net/index'));
export const loadFace = lazy(() => import('../face/index'));
export const loadShowroom = lazy(() => import('../render/showroom'));
export const loadPortraits = lazy(() => import('./portraits'));
/** Les visages dessinés du jeu, pour leurs vignettes au garage. */
export const loadDrawnFaces = lazy(async () => {
  const { builtinFace } = await import('../render/faces');
  return Promise.all(Array.from({ length: BUILTIN_FACES }, (_, i) => builtinFace(i)));
});
const loadAudio = lazy(() => import('../audio/index'));

/** Visages webcam des pilotes qui en ont choisi un ; null = visage dessiné. */
export async function loadFaces(looks: PlayerLook[]): Promise<(FaceSet | null)[]> {
  if (!looks.some((l) => l.face < 0)) return looks.map(() => null);
  const face = await loadFace().catch(() => null);
  return looks.map((l, i) => (l.face < 0 && face ? face.loadFace(i as 0 | 1) : null));
}

type Track = Parameters<typeof Audio.music>[0];
type UiSound = Parameters<typeof Audio.ui>[0];

let ready: typeof Audio | null = null;
/** Façade du son : muette tant que le module n'est pas là, elle ne fait jamais attendre un écran. */
export const audio = {
  ui: (name: UiSound): void => ready?.ui(name),
  jingle: (name: 'victory' | 'defeat'): void => ready?.jingle(name),
  /** coup de gaz au garage, avec le timbre de la moto affichée */
  rev: (look: PlayerLook): void => ready?.rev(look),

  start(): void {
    void loadAudio().then(
      (m) => {
        ready = m.audio;
        effect(() => {
          const { master, music, sfx } = settings.value;
          m.audio.setVolumes({ master, music, sfx });
        });
      },
      () => undefined,
    );
    // Les navigateurs n'autorisent le son que dans la foulée d'un geste : on insiste jusqu'au premier qui passe.
    const events = ['pointerup', 'keydown', 'touchend'] as const;
    const wake = () => {
      if (!ready) return;
      void ready.unlock().then(
        () => events.forEach((e) => window.removeEventListener(e, wake, true)),
        () => undefined,
      );
    };
    events.forEach((e) => window.addEventListener(e, wake, { capture: true, passive: true }));
  },

  /** La musique suit l'écran affiché. En partie, c'est l'écran de jeu qui choisit la sienne. */
  follow(route: Signal<Route>): void {
    effect(() => {
      if (route.value === 'play') return;
      const track: Track = route.value === 'garage' ? 'garage' : 'menu';
      void loadAudio().then(
        (m) => m.audio.music(track),
        () => undefined,
      );
    });
  },
};
