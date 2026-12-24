import type { GhostData } from '../../shared/api';
import { decodeTrack, NEUTRAL } from '../../shared/input';
import { COUNTDOWN_TICKS, Sim } from '../../shared/sim/sim';
import { lerp, wrapAngle } from '../../shared/detmath';
import type { BikeView, LevelDef, Pose } from '../../shared/types';

/** Après son arrivée, le fantôme finit son freinage puis s'immobilise. */
const COAST_TICKS = 150;

/**
 * Fantôme : une seconde simulation solo rejoue la piste d'entrées. Elle prend de l'avance pendant le
 * chargement et le compte à rebours ; ses passages aux checkpoints sont donc connus même quand le
 * joueur est devant, et elle ne coûte plus rien une fois la course lancée.
 */
export class GhostRunner {
  /** ticks de course à chaque checkpoint (creux si le fantôme en a sauté un) */
  readonly splits: number[] = [];
  finish = -1;
  /** piste jouée jusqu'au bout : plus aucune simulation derrière, seulement des images */
  complete = false;
  private readonly frames: BikeView[] = [];
  private readonly track: Uint32Array;
  private sim: Sim | null;
  private end = Infinity;

  constructor(level: LevelDef, data: Pick<GhostData, 'bikes' | 'tracks'>) {
    this.track = decodeTrack(data.tracks[0]);
    this.sim = new Sim(level, [{ bike: data.bikes[0] }]);
    this.frames.push(this.sim.view().bikes[0]);
  }

  /** Simule jusqu'au tick demandé, puis prend de l'avance tant qu'il reste du temps. */
  run(tick: number, budgetMs: number): void {
    const until = performance.now() + budgetMs;
    while (this.sim && (this.frames.length <= tick || performance.now() < until)) this.step(this.sim);
  }
  private step(sim: Sim): void {
    const t = this.frames.length - 1;
    sim.step([this.track[t] ?? NEUTRAL]);
    for (const e of sim.events) {
      if (e.type === 'checkpoint') this.splits[e.value ?? 0] = e.tick - COUNTDOWN_TICKS;
      else if (e.type === 'finish') {
        this.finish = e.value ?? -1;
        this.end = sim.tick + COAST_TICKS;
      }
    }
    this.frames.push(sim.view().bikes[0]);
    // une piste qui n'arrive jamais au bout s'arrête avec ses entrées
    if (sim.tick >= Math.min(this.end, this.track.length + COAST_TICKS)) {
      this.complete = true;
      this.dispose();
    }
  }

  /** Vue au tick demandé ; reste sur la dernière image une fois la piste finie. */
  at(tick: number): BikeView {
    return this.frames[Math.max(0, Math.min(this.frames.length - 1, tick))];
  }
  /**
   * Vue entre deux ticks. Interpolée ici : le contrat du rendu ne lui donne pas `alpha` pour le fantôme,
   * qui saccaderait à côté d'une caméra fluide sur un écran rapide.
   */
  between(tick: number, alpha: number): BikeView {
    const a = this.at(tick - 1);
    const b = this.at(tick);
    // réapparition ou chute : on ne traverse pas le niveau, on ne mélange pas deux corps différents
    if (a === b || a.status !== b.status || Math.abs(a.chassis.x - b.chassis.x) > 2) return b;
    const mix = (p: Pose, q: Pose): Pose => ({ x: lerp(p.x, q.x, alpha), y: lerp(p.y, q.y, alpha), a: p.a + wrapAngle(q.a - p.a) * alpha });
    return {
      ...b,
      chassis: mix(a.chassis, b.chassis),
      rear: mix(a.rear, b.rear),
      front: mix(a.front, b.front),
      rider: mix(a.rider, b.rider),
      ragdoll: b.ragdoll.map((q, i) => mix(a.ragdoll[i] ?? q, q)),
    };
  }
  dispose(): void {
    this.sim?.free();
    this.sim = null;
  }
}

/** Recommencer un niveau ne doit pas resimuler le même fantôme : le dernier terminé est gardé. */
let last: { key: string; runner: GhostRunner } | null = null;

/** null si la piste est illisible : on joue simplement sans fantôme. */
export function openGhost(level: LevelDef, data: Pick<GhostData, 'bikes' | 'tracks'> | null | undefined): GhostRunner | null {
  if (!data?.tracks[0] || !data.bikes[0]) return null;
  const key = `${level.id} ${data.bikes[0]} ${data.tracks[0]}`;
  if (last?.key === key && last.runner.complete) return last.runner;
  try {
    last = { key, runner: new GhostRunner(level, data) };
    return last.runner;
  } catch {
    return null;
  }
}
