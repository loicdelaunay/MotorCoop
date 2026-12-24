import { canvas, chipMask, rng, valueNoise } from './noise';

export interface ContainerPaint {
  /** peinture de la tôle */
  color: string;
  /** texte au pochoir ; une chaîne vide laisse la tôle nue */
  text: string;
  ink: string;
  seed: number;
  /** part de la hauteur occupée par le texte (0..1) */
  size?: number;
  /** écaillement du texte, 0 = peint d'hier */
  wear?: number;
  /** part de la largeur à laisser nue à droite du texte (0..1) */
  room?: number;
  /** marquages réglementaires, comme sur les vrais conteneurs */
  marks?: string[];
}

const FONT = "900 100px 'Big Shoulders Stencil'";

/** La police du pochoir doit être chargée avant de peindre, sinon le navigateur peint avec une police de secours. */
export const stencilReady = (): Promise<unknown> => document.fonts.load(FONT, 'MOTO-COOP').catch(() => null);

/**
 * Peint le flanc d'un conteneur : tôle ondulée, longerons, pièces de coin, coulures de rouille,
 * puis le texte au pochoir qui épouse les ondulations et s'écaille.
 */
export function paintContainer(c: HTMLCanvasElement, w: number, h: number, p: ContainerPaint): void {
  c.width = Math.round(w);
  c.height = Math.round(h);
  const g = c.getContext('2d')!;
  const rail = h * 0.055;
  const post = h * 0.085;
  const r = rng(p.seed);

  g.fillStyle = p.color;
  g.fillRect(0, 0, w, h);

  // ── texte, peint AVANT le relief pour que les ondulations l'ombrent aussi ──
  if (p.text) {
    const [layer, t] = canvas(w, h);
    const innerW = w * (1 - (p.room ?? 0)) - post * 2;
    const mid = post + innerW / 2;
    let px = h * (p.size ?? 0.66);
    const set = () => (t.font = FONT.replace('100px', `${px}px`));
    set();
    const measured = t.measureText(p.text).width;
    const max = innerW * 0.88;
    if (measured > max) {
      px *= max / measured;
      set();
    }
    t.textAlign = 'center';
    t.textBaseline = 'alphabetic';
    const m = t.measureText(p.text);
    // un peu sous le milieu quand les marquages occupent le haut
    const y = h * (p.marks?.length ? 0.53 : 0.5) + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    // léger brouillard de bombe autour du pochoir
    t.fillStyle = p.ink;
    t.shadowColor = p.ink;
    t.shadowBlur = px * 0.05;
    t.globalAlpha = 0.28;
    t.fillText(p.text, mid + px * 0.006, y + px * 0.008);
    t.shadowBlur = 0;
    t.globalAlpha = 0.96;
    t.fillText(p.text, mid, y);
    t.globalAlpha = 1;
    t.globalCompositeOperation = 'destination-in';
    const mw = Math.min(900, w);
    t.drawImage(chipMask(mw, (mw * h) / w, p.seed + 3, p.wear ?? 0.17, 0.12 * (900 / mw)), 0, 0, w, h);
    g.drawImage(layer, 0, 0);
  }

  // ── marquages : numéro et charge, en petit, comme sur un vrai flanc ──
  if (p.marks?.length) {
    const s = h * 0.052;
    g.font = `700 ${s}px 'Big Shoulders Stencil'`;
    g.fillStyle = p.ink;
    g.globalAlpha = 0.72;
    g.textAlign = 'right';
    p.marks.forEach((line, i) => g.fillText(line, w - post * 1.5, rail * 1.55 + s * (i + 0.62) * 1.12));
    g.globalAlpha = 1;
    g.textAlign = 'left';
  }

  // ── relief de la tôle ondulée ──
  const n = Math.max(12, Math.round((w - post * 2) / (h * 0.098)));
  const step = (w - post * 2) / n;
  const y0 = rail;
  const y1 = h - rail;
  for (let i = 0; i < n; i++) {
    const x = post + i * step;
    // creux, flanc sombre, face, flanc clair
    g.fillStyle = 'rgba(8,14,18,.27)';
    g.fillRect(x, y0, step * 0.36, y1 - y0);
    let gr = g.createLinearGradient(x + step * 0.36, 0, x + step * 0.5, 0);
    gr.addColorStop(0, 'rgba(255,240,215,.26)');
    gr.addColorStop(1, 'rgba(255,240,215,.1)');
    g.fillStyle = gr;
    g.fillRect(x + step * 0.36, y0, step * 0.14, y1 - y0);
    g.fillStyle = 'rgba(255,245,225,.05)';
    g.fillRect(x + step * 0.5, y0, step * 0.36, y1 - y0);
    gr = g.createLinearGradient(x + step * 0.86, 0, x + step, 0);
    gr.addColorStop(0, 'rgba(6,10,14,.2)');
    gr.addColorStop(1, 'rgba(6,10,14,.46)');
    g.fillStyle = gr;
    g.fillRect(x + step * 0.86, y0, step * 0.14, y1 - y0);
    // chaque onde s'arrête en biseau sous les longerons
    g.fillStyle = 'rgba(6,10,14,.35)';
    g.fillRect(x + step * 0.36, y0, step * 0.5, h * 0.012);
    g.fillStyle = 'rgba(255,240,215,.12)';
    g.fillRect(x + step * 0.36, y1 - h * 0.014, step * 0.5, h * 0.014);
  }

  // ── rouille : taches le long des longerons, coulures vers le bas ──
  const [rust, q] = canvas(Math.min(700, w), Math.min(700, w) * (h / w));
  const img = q.createImageData(rust.width, rust.height);
  const na = valueNoise(p.seed + 21, 64);
  const nb = valueNoise(p.seed + 22, 64);
  for (let y = 0; y < rust.height; y++)
    for (let x = 0; x < rust.width; x++) {
      const v = y / rust.height;
      const edge = Math.max(Math.pow(v, 5), Math.pow(1 - v, 9) * 0.7);
      const f = na(x * 0.03, y * 0.03) * 0.6 + nb(x * 0.16, y * 0.09) * 0.4;
      const drip = nb(x * 0.22, y * 0.012) * na(x * 0.05, 3);
      const a = Math.max(0, f + edge * 0.45 - 0.72) * 2.1 + Math.max(0, drip - 0.52) * (1 - v) * 0.8;
      const o = (y * rust.width + x) * 4;
      img.data[o] = 74;
      img.data[o + 1] = 36;
      img.data[o + 2] = 22;
      img.data[o + 3] = Math.min(0.72, a) * 255;
    }
  q.putImageData(img, 0, 0);
  g.drawImage(rust, 0, 0, w, h);

  // ── cadre : longerons, montants, pièces de coin ──
  const beam = (x: number, y: number, bw: number, bh: number) => {
    g.fillStyle = p.color;
    g.fillRect(x, y, bw, bh);
    g.fillStyle = 'rgba(6,10,14,.24)';
    g.fillRect(x, y, bw, bh);
    g.fillStyle = 'rgba(255,240,215,.22)';
    g.fillRect(x, y, bw, Math.max(1, h * 0.006));
    g.fillStyle = 'rgba(4,8,12,.5)';
    g.fillRect(x, y + bh - Math.max(1, h * 0.009), bw, Math.max(1, h * 0.009));
  };
  beam(0, 0, w, rail);
  beam(0, h - rail, w, rail);
  for (const x of [0, w - post]) {
    beam(x, 0, post, h);
    g.fillStyle = 'rgba(4,8,12,.42)';
    g.fillRect(x === 0 ? post - h * 0.008 : x, rail, h * 0.008, h - rail * 2);
  }
  for (const [x, y] of [
    [0, 0],
    [w - post * 1.25, 0],
    [0, h - post * 0.95],
    [w - post * 1.25, h - post * 0.95],
  ]) {
    g.fillStyle = '#3b444a';
    g.fillRect(x, y, post * 1.25, post * 0.95);
    g.fillStyle = 'rgba(255,240,215,.2)';
    g.fillRect(x, y, post * 1.25, h * 0.007);
    g.fillStyle = '#0c1318';
    g.beginPath();
    g.ellipse(x + post * 0.625, y + post * 0.475, post * 0.33, post * 0.2, 0, 0, 7);
    g.fill();
  }

  // ── rayures et chocs ──
  for (let i = 0; i < 26; i++) {
    const x = post + r() * (w - post * 2);
    const y = rail + r() * (h - rail * 2);
    const l = h * (0.02 + r() * 0.12);
    g.strokeStyle = r() < 0.5 ? 'rgba(20,14,12,.38)' : 'rgba(255,235,210,.16)';
    g.lineWidth = Math.max(0.6, h * 0.0025 * (0.5 + r()));
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + l * (r() - 0.3), y + l * (r() - 0.5) * 0.5);
    g.stroke();
  }

  // ── lumière : lampadaire au sodium en haut à droite, nuit en bas à gauche ──
  g.globalCompositeOperation = 'multiply';
  let gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#ffffff');
  gr.addColorStop(0.55, '#d8d3d2');
  gr.addColorStop(1, '#75808c');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'soft-light';
  gr = g.createRadialGradient(w * 0.82, -h * 0.25, 0, w * 0.82, -h * 0.25, w * 0.62);
  gr.addColorStop(0, 'rgba(255,196,120,.75)');
  gr.addColorStop(1, 'rgba(255,196,120,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'source-over';
}
