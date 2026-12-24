import { expect, it } from 'vitest';
import { resolutionFor } from '../tiers';

// sur un écran de densité 1, les trois qualités calculaient autant de pixels : baisser d'un cran ne servait à rien
it.each([
  [1600, 900, 1],
  [2560, 1440, 1],
  [3840, 2160, 1],
  [1920, 1080, 1.25],
  [1512, 982, 2],
  [844, 390, 3],
])('%i × %i, densité %d : chaque cran de qualité soulage vraiment la carte graphique', (w, h, dpr) => {
  const pixels = (['low', 'medium', 'high'] as const).map((q) => w * h * resolutionFor(q, w, h, dpr) ** 2);
  expect(pixels[0]).toBeLessThan(pixels[1] * 0.8);
  expect(pixels[1]).toBeLessThan(pixels[2] * 0.8);
  expect(pixels[2]).toBeLessThanOrEqual(6.01e6);
});
