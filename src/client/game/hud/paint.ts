/** Petits outils de peinture : bords de pinceau et usure du pochoir, calculés une seule fois. */

/** Générateur à graine : les bords sont les mêmes à chaque affichage, rien ne « grouille ». */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9;
    s ^= s >>> 13;
    return (s >>> 0) / 4294967296;
  };
}

/**
 * Contour d'une touche de peinture en clip-path : longs bords presque droits, bouts effilochés par les
 * poils du pinceau. `rough` = irrégularité des bords longs en %.
 */
export function brush(seed: number, rough = 5): string {
  const r = rng(seed);
  const pt = (x: number, y: number) => `${x.toFixed(1)}% ${y.toFixed(1)}%`;
  const out: string[] = [];
  const n = 9;
  for (let k = 0; k <= n; k++) out.push(pt(1.2 + (k / n) * 97.6, r() * rough));
  const bristles = 7;
  for (let k = 1; k < bristles; k++) out.push(pt(100 - r() * (k % 2 ? 3.2 : 0.6), rough + (k / bristles) * (100 - 2 * rough)));
  for (let k = n; k >= 0; k--) out.push(pt(1.2 + (k / n) * 97.6, 100 - r() * rough));
  for (let k = bristles - 1; k > 0; k--) out.push(pt(r() * (k % 2 ? 2.6 : 0.5), rough + (k / bristles) * (100 - 2 * rough)));
  return `polygon(${out.join(',')})`;
}

let worn: string | null = null;
/**
 * Masque de peinture écaillée (valeur CSS prête pour mask-image) : opaque presque partout, piqué
 * d'éclats et de rayures. Vide si le canvas est indisponible : la peinture reste simplement neuve.
 */
export function wornMask(): string {
  if (worn !== null) return worn;
  worn = 'none';
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  if (!g) return worn;
  const r = rng(77);
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 190; k++) {
    // éclats : nombreux et minuscules, rares et larges
    const size = 0.5 + 5.5 * r() ** 5;
    const x = r() * S;
    const y = r() * S;
    g.globalAlpha = 0.55 + 0.45 * r();
    g.beginPath();
    for (let a = 0; a < 6; a++) {
      const t = (a / 6) * Math.PI * 2;
      const d = size * (0.55 + 0.9 * r());
      g.lineTo(x + Math.cos(t) * d, y + Math.sin(t) * d);
    }
    g.fill();
  }
  g.globalAlpha = 0.35;
  for (let k = 0; k < 7; k++) g.fillRect(r() * S, r() * S, 30 + r() * 90, 0.7);
  worn = `url(${c.toDataURL('image/png')})`;
  return worn;
}
