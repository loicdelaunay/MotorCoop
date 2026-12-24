import type { BikeView, LevelDef, Vec } from '../../../shared/types';

type Rider = Pick<BikeView, 'chassis' | 'checkpoint' | 'status'>;

/**
 * Le parcours vu comme une ligne : départ → checkpoints → arrivée. Mesurer l'avancement le long de
 * cette ligne plutôt que sur x seul garde la barre juste dans les niveaux qui montent ou reviennent
 * sur leurs pas.
 */
export class Course {
  /** longueur totale en mètres */
  readonly length: number;
  /** position 0..1 de chaque checkpoint */
  readonly marks: number[];
  private readonly pts: Vec[];
  private readonly cum: number[] = [0];

  constructor(level: Pick<LevelDef, 'spawn' | 'checkpoints' | 'finish'>) {
    const f = level.finish;
    const stops: Vec[] = [level.spawn, ...level.checkpoints.map((c): Vec => [c.x, c.y])];
    const last = stops[stops.length - 1];
    // la zone d'arrivée est un grand rectangle : on vise son bord, à la hauteur où l'on arrive
    const fx = last[0] <= f.x + f.w ? f.x : f.x + f.w;
    this.pts = [...stops, [fx, Math.min(f.y + f.h, Math.max(f.y, last[1]))]];
    for (let k = 1; k < this.pts.length; k++) {
      const dx = this.pts[k][0] - this.pts[k - 1][0];
      const dy = this.pts[k][1] - this.pts[k - 1][1];
      this.cum.push(this.cum[k - 1] + Math.hypot(dx, dy));
    }
    this.length = this.cum[this.cum.length - 1] || 1;
    this.marks = level.checkpoints.map((_, k) => this.cum[k + 1] / this.length);
  }

  /** Avancement 0..1 d'un pilote. */
  at(r: Rider): number {
    if (r.status === 'finished') return 1;
    const k = Math.min(this.pts.length - 2, r.checkpoint + 1);
    const a = this.pts[k];
    const b = this.pts[k + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? ((r.chassis.x - a[0]) * dx + (r.chassis.y - a[1]) * dy) / l2 : 1;
    return (this.cum[k] + Math.max(0, Math.min(1, t)) * (this.cum[k + 1] - this.cum[k])) / this.length;
  }
}
