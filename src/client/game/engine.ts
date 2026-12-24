import type { FaceSet, PlayerLook } from '@shared/cosmetics';
import type { BikeView, LevelDef, SimEvent, WorldId, WorldView } from '@shared/types';
import type { Quality } from './quality';

/** Ce que l'écran de jeu demande au rendu (contrat GameRenderer de docs/DESIGN.md). */
export interface RendererLike {
  setLevel(level: LevelDef, looks: PlayerLook[], faces: (FaceSet | null)[]): Promise<void>;
  setFace(player: number, face: FaceSet | null): void;
  frame(prev: WorldView, cur: WorldView, alpha: number, dt: number): void;
  onEvents(events: SimEvent[], cur: WorldView): void;
  /** `local` (facultatif) : joueurs de cet appareil, dont le nom n'a pas à être affiché au-dessus de la moto */
  setView(v: { follow: number[]; split: 'auto' | 'never'; local?: number[] }): void;
  setGhost(look: PlayerLook | null): void;
  updateGhost(prev: BikeView | null, cur: BikeView | null): void;
  setQuality(q: Quality): void;
  project(x: number, y: number, player: number): { x: number; y: number; visible: boolean };
  resize(): void;
  /** vrai une seule fois après un éclair */
  takeThunder?(): boolean;
  destroy(): void;
}

/** Ce que l'écran de jeu demande au son (contrat audio de docs/DESIGN.md). */
export interface AudioLike {
  unlock(): Promise<void>;
  setVolumes(v: { master: number; music: number; sfx: number }): void;
  music(track: 'menu' | 'garage' | WorldId | 'coop' | null): void;
  startLevel(level: LevelDef, looks: PlayerLook[], local: number[]): void;
  frame(cur: WorldView, dt: number): void;
  onEvents(events: SimEvent[], cur: WorldView): void;
  stopLevel(): void;
  ui(name: 'move' | 'select' | 'back' | 'error' | 'unlock' | 'medal' | 'shutter'): void;
  suspend(): void;
  resume(): void;
  thunder?(): void;
}

/** Rendu et son injectés : l'écran de jeu se teste ainsi avec des remplaçants. */
export interface Engine {
  createRenderer(host: HTMLElement, opts: { quality: Quality }): Promise<RendererLike>;
  audio: AudioLike;
}

/** Une panne du son (pilote, onglet sans sortie audio) ne doit jamais arrêter la partie : elle est signalée une fois. */
export function guardAudio(audio: AudioLike): AudioLike {
  let warned = false;
  const failed = (e: unknown) => {
    if (!warned) console.warn('[jeu] son en panne, la partie continue', e);
    warned = true;
  };
  const guard =
    <A extends unknown[]>(f: (...a: A) => unknown) =>
    (...a: A): void => {
      try {
        f.apply(audio, a);
      } catch (e) {
        failed(e);
      }
    };
  return {
    unlock: () => audio.unlock().catch(failed),
    setVolumes: guard(audio.setVolumes),
    music: guard(audio.music),
    startLevel: guard(audio.startLevel),
    frame: guard(audio.frame),
    onEvents: guard(audio.onEvents),
    stopLevel: guard(audio.stopLevel),
    ui: guard(audio.ui),
    suspend: guard(audio.suspend),
    resume: guard(audio.resume),
    thunder: guard(audio.thunder ?? (() => undefined)),
  };
}
