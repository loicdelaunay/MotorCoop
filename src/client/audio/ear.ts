import type { WorldView } from '@shared/types';

export interface Place {
  gain: number;
  pan: number;
  cutoff: number;
}

/** L'oreille du joueur : au milieu des motos pilotées sur cet appareil. */
export class Ear {
  x = 0;
  y = 0;
  private spots: { x: number; y: number }[] = [];

  update(v: WorldView, local: readonly number[]): void {
    this.spots = local.filter((i) => i < v.bikes.length).map((i) => v.bikes[i].chassis);
    if (this.spots.length === 0) this.spots = v.bikes.slice(0, 1).map((b) => b.chassis);
    this.x = this.spots.reduce((s, p) => s + p.x, 0) / Math.max(1, this.spots.length);
    this.y = this.spots.reduce((s, p) => s + p.y, 0) / Math.max(1, this.spots.length);
  }

  /** Distance à la moto locale la plus proche : en écran partagé, chacun entend ce qui est près de lui. */
  distance(x: number, y: number): number {
    let d = Infinity;
    for (const p of this.spots) d = Math.min(d, Math.hypot(x - p.x, y - p.y));
    return d;
  }

  /** `reach` = distance (m) où le son a perdu la moitié de son niveau. */
  place(x: number, y: number, reach = 9): Place {
    const d = this.distance(x, y);
    const far = d / reach;
    // coupure franche au loin : rien ne sert de mixer ce que personne n'entend
    const edge = Math.max(0, Math.min(1, (reach * 5.5 - d) / reach));
    return {
      gain: (1 / (1 + far * far)) * edge,
      pan: Math.max(-0.8, Math.min(0.8, (x - this.x) / 15)),
      cutoff: Math.max(700, 18000 / (1 + far * far * 1.6)),
    };
  }
}
