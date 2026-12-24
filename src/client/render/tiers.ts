export type Quality = 'low' | 'medium' | 'high';

/** Ce que coûte une image, selon la qualité choisie par le joueur ou par le réglage automatique. */
export interface Tier {
  /** plafond de densité de pixels, et part de la densité de l'écran : sans elle, un écran de densité 1 ne gagnerait rien à baisser d'un cran */
  dpr: number;
  share: number;
  /** millions de pixels au plus : le coût d'une image suit sa surface (écrans 4K) */
  mpx: number;
  lights: number;
  dust: number;
  /** relief déduit des textures */
  detail: number;
}
export const TIERS: Record<Quality, Tier> = {
  low: { dpr: 1, share: 0.7, mpx: 1.5, lights: 3, dust: 0.35, detail: 0 },
  medium: { dpr: 1.5, share: 0.85, mpx: 3, lights: 5, dust: 0.7, detail: 1 },
  high: { dpr: 2, share: 1, mpx: 6, lights: 8, dust: 1, detail: 1 },
};
/** pixels réels par pixel CSS pour un canevas de w × h */
export function resolutionFor(q: Quality, w: number, h: number, dpr: number): number {
  const t = TIERS[q];
  return Math.max(0.5, Math.min(t.dpr, t.share * dpr, Math.sqrt((t.mpx * 1e6) / (w * h))));
}
