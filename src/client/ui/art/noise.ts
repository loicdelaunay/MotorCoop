/** Hasard reproductible : la même peinture s'écaille toujours au même endroit d'un affichage à l'autre. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bruit de valeur lissé, périodique sur `n` cases : sert aux bords de peinture et à la rouille. */
export function valueNoise(seed: number, n: number): (x: number, y: number) => number {
  const r = rng(seed);
  const g = Float32Array.from({ length: n * n }, () => r());
  const s = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = s(x - xi);
    const fy = s(y - yi);
    const at = (i: number, j: number) => g[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
    const a = at(xi, yi) * (1 - fx) + at(xi + 1, yi) * fx;
    const b = at(xi, yi + 1) * (1 - fx) + at(xi + 1, yi + 1) * fx;
    return a * (1 - fy) + b * fy;
  };
}

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return [c, c.getContext('2d')!];
}

/**
 * Masque d'écaillement : opaque là où la peinture tient, transparent là où elle a sauté.
 * `wear` = part de surface partie (0..1). Calculé en basse définition puis agrandi : les éclats restent doux.
 */
export function chipMask(w: number, h: number, seed: number, wear: number, scale = 0.09): HTMLCanvasElement {
  const [c, g] = canvas(w, h);
  const img = g.createImageData(c.width, c.height);
  const a = valueNoise(seed, 64);
  const b = valueNoise(seed + 7, 64);
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const v = a(x * scale, y * scale) * 0.55 + b(x * scale * 3.1, y * scale * 3.1) * 0.45;
      // seuil raide mais pas binaire : un pixel de transition évite l'escalier
      const k = (v - (0.16 + wear * 0.42)) * 14;
      img.data[(y * c.width + x) * 4 + 3] = Math.max(0, Math.min(1, k)) * 255;
    }
  g.putImageData(img, 0, 0);
  return c;
}
