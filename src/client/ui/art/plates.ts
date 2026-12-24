import { canvas, rng } from './noise';

/**
 * Les boutons et panneaux sont des aplats de peinture posés à la main : bords irréguliers, petits éclats.
 * Une image par couleur, découpée en neuf (border-image) : elle s'étire à toutes les tailles sans flou.
 */
const PLATES: Record<string, { color: string; wear: number }> = {
  mist: { color: '#DCE4E0', wear: 1 },
  steel: { color: '#2C3F48', wear: 0.55 },
  steel2: { color: '#3C525D', wear: 0.6 },
  night: { color: '#111C23', wear: 0.4 },
  p1: { color: '#F2B91D', wear: 1 },
  p2: { color: '#3FA7D6', wear: 1 },
  duo: { color: '#5FAE6B', wear: 1 },
  danger: { color: '#A63D2A', wear: 1 },
};

const S = 208;
const K = 2;

function plate(color: string, seed: number, wear: number): string {
  const [c, g] = canvas(S * K, S * K);
  const r = rng(seed);
  g.scale(K, K);
  g.fillStyle = color;
  // contour : quatre côtés à peine tremblés, coins un peu mangés
  const m = 2;
  const step = 5;
  const j = () => (r() - 0.5) * 1.5 * wear;
  g.beginPath();
  g.moveTo(m + 3, m + 1);
  for (let x = m + 8; x < S - m - 6; x += step) g.lineTo(x, m + j());
  g.lineTo(S - m - 2, m + 2);
  for (let y = m + 8; y < S - m - 6; y += step) g.lineTo(S - m + j(), y);
  g.lineTo(S - m - 3, S - m - 1);
  for (let x = S - m - 8; x > m + 6; x -= step) g.lineTo(x, S - m + j());
  g.lineTo(m + 1, S - m - 3);
  for (let y = S - m - 8; y > m + 6; y -= step) g.lineTo(m + j(), y);
  g.closePath();
  g.fill();
  // éclats : seulement sur le pourtour, jamais sous le texte
  g.globalCompositeOperation = 'destination-out';
  const chips = Math.round(14 * wear);
  for (let i = 0; i < chips; i++) {
    const along = 14 + r() * (S - 28);
    const deep = m + r() * 1.4;
    const [x, y] = [
      [along, deep],
      [S - deep, along],
      [along, S - deep],
      [deep, along],
    ][i % 4];
    g.beginPath();
    const a = r() * 6.28;
    const s = 0.5 + r() * 1.3;
    for (let k = 0; k < 6; k++) {
      const q = a + (k * 6.28) / 6;
      const d = s * (0.55 + r() * 0.8);
      g.lineTo(x + Math.cos(q) * d * 1.6, y + Math.sin(q) * d);
    }
    g.fill();
  }
  return c.toDataURL('image/png');
}

/** À appeler une fois avant le premier rendu : expose --plate-<nom> à toutes les feuilles de style. */
export function installPlates(root: HTMLElement = document.documentElement): void {
  let seed = 11;
  for (const [name, p] of Object.entries(PLATES)) root.style.setProperty(`--plate-${name}`, `url("${plate(p.color, (seed += 97), p.wear)}")`);
}
