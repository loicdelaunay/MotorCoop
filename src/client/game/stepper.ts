import { TICK_RATE } from '../../shared/types';

export const STEP_MS = 1000 / TICK_RATE;
/** Au-delà, l'appareil ne suit plus : on ralentit le jeu au lieu d'empiler du retard. */
export const MAX_CATCH_UP = 6;

/**
 * Accumulateur à pas fixe. Le temps réel entre, un nombre entier de ticks sort, et `alpha` dit où
 * l'image se situe entre les deux derniers ticks.
 */
export class FixedStepper {
  private acc = 0;

  /** Nombre de ticks à simuler pour cette image, 0..MAX_CATCH_UP. */
  advance(dtMs: number): number {
    if (!(dtMs > 0)) return 0;
    // Sur un écran 60 Hz, les horodatages tremblent de quelques dixièmes de milliseconde : sans cet
    // aimant, on alternerait 0 et 2 ticks par image, ce qui se voit même avec l'interpolation.
    this.acc += Math.abs(dtMs - STEP_MS) < 0.9 ? STEP_MS : dtMs;
    const due = Math.floor(this.acc / STEP_MS + 1e-9);
    if (due > MAX_CATCH_UP) {
      // le retard est abandonné, jamais reporté : sinon chaque image coûterait plus cher que la précédente
      this.acc = 0;
      return MAX_CATCH_UP;
    }
    this.acc = Math.max(0, this.acc - due * STEP_MS);
    return due;
  }
  /** 0..1, position de l'image entre l'avant-dernier et le dernier tick */
  get alpha(): number {
    return Math.min(1, this.acc / STEP_MS);
  }
  reset(): void {
    this.acc = 0;
  }
}
