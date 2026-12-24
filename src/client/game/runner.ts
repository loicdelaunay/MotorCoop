import { signal } from '@preact/signals';
import type { FaceSet } from '@shared/cosmetics';
import type { InputBits } from '@shared/input';
import type { PlayerResult, SimEvent } from '@shared/types';
import type { AudioLike, RendererLike } from './engine';
import type { GhostRunner } from './ghost';
import type { HudModel } from './hud/model';
import type { GameInput } from './input';
import { QualityGovernor, type Quality } from './quality';
import type { GameSession } from './session';

/** Délai entre la fin du niveau et l'écran de résultats : le temps de savourer. */
const DONE_DELAY = 1500;
/** Une attente plus courte que ça ne vaut pas un message à l'écran. */
const STALL_SHOWN = 350;
const NET_EVERY = 400;
const SIDES_EVERY = 10;
/** Temps offert au fantôme pour prendre de l'avance : large au chargement, discret en course. */
const GHOST_BUDGET_LOAD = 13;
const GHOST_BUDGET_IDLE = 7;
const GHOST_BUDGET_RACE = 1.5;

const firstGuess = (): Quality => (matchMedia('(pointer: coarse)').matches ? 'medium' : 'high');
/**
 * Réglage automatique, commun à toutes les parties : il garde le palier trouvé, mais aussi les paliers refusés.
 * Refait à chaque « Recommencer », il redécouvrait la machine et l'image changeait de netteté en pleine course.
 */
let auto: QualityGovernor | null = null;
const governor = (): QualityGovernor => (auto ??= new QualityGovernor(firstGuess()));
export const startQuality = (q: Quality | 'auto'): Quality => (q === 'auto' ? governor().level : q);

/** État réseau montré par le HUD. */
export type NetHud = NonNullable<GameSession['net']> & { waiting: NonNullable<GameSession['waiting']> | null };

export interface RunnerParts {
  session: GameSession;
  input: GameInput;
  audio: AudioLike;
  model: HudModel;
  ghost: GhostRunner | null;
  onDone(r: { results: PlayerResult[]; tracks: InputBits[][] }): void;
}

/** Une image de jeu : simulation, rendu, son, HUD. Ne connaît ni Preact ni requestAnimationFrame. */
export class Runner {
  /** null tant que le niveau n'est pas chargé dans le rendu */
  renderer: RendererLike | null = null;
  /** menu ouvert, ou téléphone en portrait ; sans effet sur la simulation en réseau */
  paused = false;
  readonly net = signal<NetHud | null>(null);

  private readonly governor = governor();
  private quality: Quality | 'auto' = 'auto';
  private readonly faces: (FaceSet | null)[];
  private overFor = 0;
  private done = false;
  private stalledFor = 0;
  private netFor = NET_EVERY;
  private sidesIn = 0;

  constructor(private readonly p: RunnerParts) {
    this.faces = [...p.session.faces];
    this.net.value = p.session.net && { ...p.session.net, stalled: false, waiting: null };
    this.governor.settle();
  }

  setQuality(q: Quality | 'auto'): void {
    this.quality = q;
    this.governor.settle();
    this.renderer?.setQuality(q === 'auto' ? this.governor.level : q);
  }
  /** À appeler après un chargement, une reprise ou un redimensionnement. */
  settle(): void {
    this.governor.settle();
  }

  /** `draw` = false quand l'onglet est caché : la partie avance sans rien dessiner. */
  step(dtMs: number, draw: boolean): void {
    const { session, input, audio, model, ghost } = this.p;
    input.poll();
    const live = session.net !== null || (this.renderer !== null && !this.paused);
    if (live) session.update(dtMs);
    const events = session.drainEvents();
    const { prev, cur } = session;

    const r = this.renderer;
    if (ghost) ghost.run(cur.tick, !r ? GHOST_BUDGET_LOAD : cur.countdown > 0 || !live ? GHOST_BUDGET_IDLE : GHOST_BUDGET_RACE);
    if (r) {
      this.syncFaces(r);
      if (ghost) {
        const g = ghost.between(cur.tick, session.alpha);
        r.updateGhost(g, g);
      }
      const dt = live ? Math.min(dtMs, 100) / 1000 : 0;
      if (draw) r.frame(prev, cur, session.alpha, dt);
      if (events.length > 0) r.onEvents(events, cur);
      if (r.takeThunder?.()) audio.thunder?.();
      if (draw) this.watchSides(r);
      if (live) audio.frame(cur, dt);
      if (events.length > 0) audio.onEvents(events, cur);
      if (draw && live && this.quality === 'auto') {
        const q = this.governor.sample(dtMs);
        if (q) r.setQuality(q);
      }
    }
    this.feel(events);
    model.update(cur, events, live ? dtMs : 0);
    this.watchNet(dtMs);
    this.watchEnd(live ? dtMs : 0);
  }

  /** En réseau, le visage du coéquipier peut arriver après le départ. */
  private syncFaces(r: RendererLike): void {
    this.p.session.faces.forEach((f, i) => {
      if (f === this.faces[i]) return;
      this.faces[i] = f;
      r.setFace(i, f);
    });
  }
  private feel(events: SimEvent[]): void {
    for (const e of events) {
      if (e.player === undefined || !this.p.session.local.includes(e.player)) continue;
      if (e.type === 'crash') this.p.input.shake(e.player, 1);
      else if (e.type === 'land' && (e.value ?? 0) > 4) this.p.input.shake(e.player, Math.min(0.8, ((e.value ?? 0) - 2) / 12));
    }
  }
  /** Quelle moitié d'écran montre qui ? Un même point ne se projette différemment que si l'écran est coupé. */
  private watchSides(r: RendererLike): void {
    const { local, cur } = this.p.session;
    if (local.length < 2 || this.sidesIn-- > 0) return;
    this.sidesIn = SIDES_EVERY;
    const [a, b] = local.map((i) => cur.bikes[i].chassis);
    const at0 = r.project(a.x, a.y, local[0]);
    if (Math.abs(at0.x - r.project(a.x, a.y, local[1]).x) < 2) return;
    this.p.model.swapped.value = at0.x > r.project(b.x, b.y, local[1]).x;
  }
  private watchNet(dtMs: number): void {
    const n = this.p.session.net;
    if (!n) return;
    const waiting = this.p.session.waiting ?? null;
    this.stalledFor = n.stalled ? this.stalledFor + dtMs : 0;
    const stalled = this.stalledFor > STALL_SHOWN || waiting !== null;
    this.netFor += dtMs;
    const old = this.net.peek();
    // la latence bouge à chaque paquet : deux mises à jour par seconde suffisent à l'œil
    if (stalled === old?.stalled && waiting?.left === old.waiting?.left && this.netFor < NET_EVERY) return;
    this.netFor = 0;
    this.net.value = { ...n, stalled, waiting };
  }
  private watchEnd(dtMs: number): void {
    if (this.done || !this.p.session.over) return;
    this.overFor += dtMs;
    if (this.overFor < DONE_DELAY) return;
    this.done = true;
    this.p.onDone({ results: this.p.session.results(), tracks: this.p.session.tracks() });
  }
}
