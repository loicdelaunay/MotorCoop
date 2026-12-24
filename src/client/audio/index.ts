import type { PlayerLook } from '@shared/cosmetics';
import type { LevelDef, SimEvent, WorldId, WorldView } from '@shared/types';
import { AudioCore, type UiSound } from './core';
import type { JingleId } from './music';

export interface AudioApi {
  /** à appeler au premier geste de l'utilisateur ; sans danger si on l'appelle plusieurs fois */
  unlock(): Promise<void>;
  /** 0..1 */
  setVolumes(v: { master: number; music: number; sfx: number }): void;
  /** fondu enchaîné ; null = silence */
  music(track: 'menu' | 'garage' | WorldId | 'coop' | null): void;
  startLevel(level: LevelDef, looks: PlayerLook[], local: number[]): void;
  frame(cur: WorldView, dt: number): void;
  onEvents(events: SimEvent[], cur: WorldView): void;
  stopLevel(): void;
  ui(name: UiSound): void;
  /** pause : moteurs et bruitages se taisent, la musique baisse, l'interface reste audible */
  suspend(): void;
  resume(): void;
  /** fin de partie : la musique s'efface, le jingle joue, la musique revient */
  jingle(name: JingleId): void;
  /** deux coups de gaz pour essayer une moto au garage */
  rev(look: PlayerLook): void;
  /** à appeler quand le rendu dessine un éclair : le tonnerre suit */
  thunder(): void;
}

/** Au-delà, on considère que le jeu n'avance plus (menu, écran figé) et on coupe les sons du monde. */
const STALL_MS = 350;

class LiveAudio implements AudioApi {
  private core: AudioCore | null = null;
  private ctx: AudioContext | null = null;
  private opening: Promise<void> | null = null;
  // demandes reçues avant le premier geste : on les rejoue à l'ouverture
  private volumes = { master: 0.8, music: 0.6, sfx: 0.9 };
  private track: Parameters<AudioApi['music']>[0] = null;
  private level: { level: LevelDef; looks: PlayerLook[]; local: number[] } | null = null;
  private paused = false;
  private quiet = false;
  private lastFrame = 0;
  private watchdog = 0;

  unlock(): Promise<void> {
    if (this.ctx) {
      // iOS interrompt le contexte (appel, casque débranché) : chaque geste est l'occasion de le relancer
      if (this.ctx.state !== 'running' && !document.hidden) return this.ctx.resume().catch(() => {});
      return this.opening ?? Promise.resolve();
    }
    if (typeof AudioContext === 'undefined') return Promise.resolve();
    this.opening = this.open();
    return this.opening;
  }

  private async open(): Promise<void> {
    try {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.core = new AudioCore(this.ctx);
    } catch (e) {
      // aucune sortie son, ou navigateur sans Web Audio complet : le jeu continue en silence
      console.info('[audio] indisponible', e);
      this.core?.dispose();
      this.core = this.ctx = null;
      return;
    }
    const { core, ctx } = this;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void ctx.suspend().catch(() => {});
      else void ctx.resume().catch(() => {});
    });
    // un contexte ouvert hors d'un geste reste muet : le prochain clic ou la prochaine touche le réveille
    const wake = () => void this.unlock();
    for (const type of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(type, wake, { passive: true, capture: true });
    core.mix.setVolumes(this.volumes);
    if (this.track) core.play(this.track);
    if (this.level) this.startLevel(this.level.level, this.level.looks, this.level.local);
    if (this.paused) core.setPaused(true);
    if (!document.hidden) {
      // la promesse de resume() peut rester en attente tant qu'il n'y a pas eu de geste : on ne l'attend pas
      void ctx.resume().catch(() => {});
    }
    await core.ready;
  }

  setVolumes(v: { master: number; music: number; sfx: number }): void {
    this.volumes = { ...v };
    this.core?.mix.setVolumes(v);
  }

  music(track: Parameters<AudioApi['music']>[0]): void {
    this.track = track;
    this.core?.play(track);
  }

  startLevel(level: LevelDef, looks: PlayerLook[], local: number[]): void {
    this.level = { level, looks, local };
    if (!this.core) return;
    this.quiet = false;
    this.core.startLevel(level, looks, local);
    // un niveau peut finir de charger alors que le joueur a déjà ouvert le menu
    if (this.paused) this.apply();
    this.lastFrame = performance.now();
    clearInterval(this.watchdog);
    this.watchdog = window.setInterval(() => this.checkStall(), 120);
  }

  /** Si plus personne n'appelle frame(), les moteurs resteraient bloqués sur leur dernière note. */
  private checkStall(): void {
    const stalled = performance.now() - this.lastFrame > STALL_MS;
    if (stalled === this.quiet) return;
    this.quiet = stalled;
    this.apply();
  }
  private apply(): void {
    this.core?.setPaused(this.paused || this.quiet);
  }

  frame(cur: WorldView, dt: number): void {
    if (!this.core) return;
    this.lastFrame = performance.now();
    if (this.quiet) {
      this.quiet = false;
      this.apply();
    }
    this.core.frame(cur, dt);
  }

  onEvents(events: SimEvent[], cur: WorldView): void {
    this.core?.onEvents(events, cur);
  }

  stopLevel(): void {
    this.level = null;
    clearInterval(this.watchdog);
    if (!this.core) return;
    this.core.stopLevel();
    this.paused = this.quiet = false;
    // les bruitages en cours finissent de sonner, la musique revient à son niveau
    this.core.setPaused(false);
  }

  ui(name: UiSound): void {
    this.core?.ui(name);
  }

  suspend(): void {
    if (this.paused) return;
    this.paused = true;
    this.apply();
  }
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.lastFrame = performance.now();
    this.quiet = false;
    this.apply();
  }

  jingle(name: JingleId): void {
    this.core?.jingle(name);
  }
  rev(look: PlayerLook): void {
    void this.core?.rev(look);
  }
  thunder(): void {
    this.core?.thunder();
  }
}

/** Son du jeu. Tout est sans effet, et sans erreur, tant que unlock() n'a pas été appelé dans un geste. */
export const audio: AudioApi = new LiveAudio();
export type { UiSound, JingleId };
