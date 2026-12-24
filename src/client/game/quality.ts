export type Quality = 'low' | 'medium' | 'high';
const LADDER: Quality[] = ['low', 'medium', 'high'];

/** images mesurées avant de décider : environ 1,5 s à 60 Hz */
const WINDOW = 90;
/** au-dessus, on ne tient plus ~50 images/s */
const SLOW_MS = 20.5;
/** en dessous, il reste sûrement de la marge (écran 60 Hz régulier ou plus rapide) */
const FAST_MS = 17.4;
/** fenêtres rapides consécutives exigées avant de remonter : ~20 s */
const PATIENCE = 14;

/**
 * Réglage automatique de la qualité d'après le temps d'image moyen. Descend vite, remonte lentement
 * et une seule fois par palier : un rendu qui oscille se remarque plus qu'un rendu un peu plus simple.
 */
export class QualityGovernor {
  level: Quality;
  private sum = 0;
  private n = 0;
  private calm = 0;
  private skip = 0;
  private readonly refused = new Set<Quality>();
  /** temps d'image moyen avant la première baisse */
  private before = 0;
  private locked = false;

  constructor(start: Quality) {
    this.level = start;
    this.settle();
  }
  /** Ignore les prochaines images : chargement, reprise, compilation des shaders. */
  settle(frames = 45): void {
    this.skip = frames;
    this.sum = this.n = 0;
  }
  /** Rend le nouveau palier quand il change, sinon null. */
  sample(dtMs: number): Quality | null {
    // un à-coup isolé (onglet, ramasse-miettes) n'est pas un manque de puissance
    if (dtMs > 200) this.settle(20);
    if (this.locked) return null;
    if (this.skip > 0) {
      this.skip--;
      return null;
    }
    this.sum += dtMs;
    if (++this.n < WINDOW) return null;
    const mean = this.sum / this.n;
    this.sum = this.n = 0;
    const k = LADDER.indexOf(this.level);
    if (mean > SLOW_MS) {
      this.calm = 0;
      if (k === 0) {
        // Rien gagné en simplifiant : la cadence est bridée ailleurs (économie d'énergie d'un téléphone
        // à 30 images/s, par exemple). Autant rendre au joueur une image correcte.
        this.locked = true;
        return this.before > 0 && mean > this.before * 0.93 ? this.change('medium') : null;
      }
      if (this.before === 0) this.before = mean;
      this.refused.add(this.level);
      return this.change(LADDER[k - 1]);
    }
    this.calm = mean < FAST_MS ? this.calm + 1 : 0;
    const up = LADDER[k + 1];
    if (this.calm < PATIENCE || !up || this.refused.has(up)) return null;
    return this.change(up);
  }
  private change(q: Quality): Quality {
    this.level = q;
    this.calm = 0;
    this.settle();
    return q;
  }
}
