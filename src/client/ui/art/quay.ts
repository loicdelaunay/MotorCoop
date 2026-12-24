import type { WorldId } from '@shared/types';
import { rng, valueNoise } from './noise';

export interface SceneImages {
  sky: HTMLImageElement;
  far: HTMLImageElement;
}
export interface SceneOptions {
  world: WorldId;
  /** hauteur de la ligne d'horizon, 0 = haut */
  horizon: number;
  /** calques livrés ; null = ciel et port peints par le code */
  layers: SceneImages | null;
}

/** Sol et reflets de chaque monde ; `line` = où tombe l'horizon dans le ciel livré (0 haut, 1 bas). */
const GROUND: Record<WorldId, { top: string; mid: string; low: string; warm: string; cool: string; line: number }> = {
  docks: { top: '#2b3a40', mid: '#1d2b32', low: '#0d161b', warm: '214,150,84', cool: '120,160,168', line: 0.876 },
  foundry: { top: '#33241d', mid: '#211814', low: '#0f0c0c', warm: '232,120,48', cool: '110,140,140', line: 1 },
  skyline: { top: '#2f3444', mid: '#202432', low: '#0f121b', warm: '220,120,110', cool: '140,156,200', line: 1 },
};

/**
 * Peint la scène d'un monde au canvas : ciel, lointain, sol mouillé. Calculée une seule fois par taille,
 * l'image reste ensuite fixe (aucun coût par image affichée).
 */
export function paintScene(c: HTMLCanvasElement, w: number, h: number, o: SceneOptions): void {
  c.width = Math.round(w);
  c.height = Math.round(h);
  const g = c.getContext('2d')!;
  const hz = h * o.horizon;
  const u = Math.min(w / 16, h / 9);
  const quay = hz + u * 0.62;
  g.imageSmoothingQuality = 'high';
  if (o.layers) paintLayers(g, w, hz, quay, u, o.layers, GROUND[o.world].line);
  else paintPort(g, w, hz, quay, u);
  paintGround(g, w, h, quay, u, GROUND[o.world]);
}

function paintLayers(g: CanvasRenderingContext2D, w: number, hz: number, quay: number, u: number, l: SceneImages, line: number): void {
  const { sky, far } = l;
  const goal = line < 1 ? hz : quay;
  const k = Math.max(w / sky.width, goal / (sky.height * line));
  g.drawImage(sky, (w - sky.width * k) / 2, goal - sky.height * line * k, sky.width * k, sky.height * k);
  // le lointain se raccorde en miroir
  const fh = u * 2.3;
  const fw = (far.width / far.height) * fh;
  for (let i = 0; i * fw < w; i++) {
    g.save();
    g.translate(i % 2 ? (i + 1) * fw : i * fw, quay - fh);
    if (i % 2) g.scale(-1, 1);
    g.drawImage(far, 0, 0, fw + 1, fh);
    g.restore();
  }
}

/** Le port au crépuscule sans aucune image : repli complet, aussi utilisé hors ligne. */
function paintPort(g: CanvasRenderingContext2D, w: number, hz: number, quay: number, u: number): void {
  const r = rng(5);
  // ciel : bleu pétrole, puis une dernière bande d'ambre au ras de la mer
  const sky = g.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, '#0e1a22');
  sky.addColorStop(0.42, '#1b3340');
  sky.addColorStop(0.74, '#3b5559');
  sky.addColorStop(0.9, '#8d7a5c');
  sky.addColorStop(1, '#c98f4e');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, hz);

  // étoiles, seulement tout en haut
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(220,228,224,${0.15 + r() * 0.45})`;
    const s = u * (0.008 + r() * 0.012);
    g.fillRect(r() * w, Math.pow(r(), 1.8) * hz * 0.5, s, s);
  }
  // nuages en bancs, éclairés par-dessous
  const n = valueNoise(31, 64);
  for (let i = 0; i < 46; i++) {
    const y = hz * (0.34 + 0.6 * r());
    const len = u * (1.4 + r() * 5);
    const x = r() * w * 1.1 - len / 2;
    const warm = y / hz;
    g.fillStyle = warm > 0.78 ? 'rgba(232,160,88,.13)' : 'rgba(14,26,34,.2)';
    g.beginPath();
    for (let k = 0; k <= 24; k++) {
      const t = k / 24;
      g.lineTo(x + len * t, y - Math.sin(Math.PI * t) * u * 0.16 * (0.3 + n(i * 3 + t * 5, i)));
    }
    for (let k = 24; k >= 0; k--) {
      const t = k / 24;
      g.lineTo(x + len * t, y + Math.sin(Math.PI * t) * u * 0.05 * n(t * 7, i));
    }
    g.fill();
  }

  // mer : mince, avec le reflet de l'ambre
  const sea = g.createLinearGradient(0, hz, 0, quay);
  sea.addColorStop(0, '#a87c4a');
  sea.addColorStop(0.25, '#4d5a56');
  sea.addColorStop(1, '#1a2c34');
  g.fillStyle = sea;
  g.fillRect(0, hz, w, quay - hz);
  for (let i = 0; i < 90; i++) {
    const t = r();
    g.fillStyle = `rgba(240,180,110,${0.28 * (1 - t)})`;
    g.fillRect(r() * w, hz + t * (quay - hz), u * (0.1 + r() * 0.5), Math.max(1, u * 0.012));
  }

  const lights: [number, number, number][] = [];
  // porte-conteneurs à quai et portiques, deux plans de brume
  const ship = (x: number, len: number, color: string) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(x, hz - u * 0.42);
    g.lineTo(x + len, hz - u * 0.42);
    g.lineTo(x + len + u * 0.35, hz - u * 0.62);
    g.lineTo(x + len + u * 0.12, hz + u * 0.1);
    g.lineTo(x + u * 0.1, hz + u * 0.1);
    g.fill();
    for (let k = 0; k * u * 0.44 < len - u * 1.4; k++) {
      const stack = 1 + Math.floor(r() * 3.6);
      g.fillRect(x + u * 1.1 + k * u * 0.44, hz - u * (0.42 + stack * 0.17), u * 0.42, u * stack * 0.17);
    }
    g.fillRect(x + u * 0.25, hz - u * 1.45, u * 0.62, u * 1.05);
    for (let k = 0; k < 4; k++) lights.push([x + u * (0.34 + 0.14 * k), hz - u * 1.3, 0.35]);
  };
  const gantry = (x: number, s: number, color: string) => {
    const y = hz + u * 0.12;
    g.strokeStyle = color;
    g.lineCap = 'butt';
    const line = (lw: number, ...p: number[]) => {
      g.lineWidth = lw * s;
      g.beginPath();
      for (let i = 0; i < p.length; i += 2) g.lineTo(x + p[i] * s, y + p[i + 1] * s);
      g.stroke();
    };
    line(0.1, -0.7, 0, -0.55, -2.6);
    line(0.1, 0.7, 0, 0.55, -2.6);
    line(0.08, -0.66, -0.9, 0.66, -0.9);
    line(0.05, -0.66, -0.9, 0.58, -2.3);
    line(0.12, -1.7, -2.3, 3.1, -2.3);
    line(0.08, -0.2, -2.3, 0.1, -3.6, 0.55, -2.3);
    line(0.035, 0.1, -3.55, 2.9, -2.34);
    line(0.035, 0.1, -3.55, 1.7, -2.34);
    line(0.035, 0.1, -3.55, -1.6, -2.34);
    g.fillStyle = color;
    g.fillRect(x - 1.55 * s, y - 2.62 * s, 0.62 * s, 0.34 * s);
    g.fillRect(x + 1.5 * s, y - 2.3 * s, 0.28 * s, 0.3 * s);
    lights.push([x + 0.1 * s, y - 3.6 * s, 0.5], [x + 3.05 * s, y - 2.3 * s, 0.4]);
  };
  ship(w * 0.02, u * 4.6, '#49595a');
  for (let k = 0; k < Math.ceil(w / (u * 3.4)); k++) gantry(u * (1.6 + k * 3.4 + r() * 0.5), u * 0.62, '#4a5b5d');
  ship(w * 0.52, u * 6.2, '#2c4048');
  gantry(w * 0.34, u * 1.02, '#2a3e47');
  gantry(w * 0.9, u * 1.2, '#263a43');

  // balises et lampes au sodium
  for (const [x, y, k] of lights) glow(g, x, y, u * k);
}

/** Sol mouillé : bord du quai, bollards, puis des flaques qui renvoient le ciel. */
function paintGround(g: CanvasRenderingContext2D, w: number, h: number, quay: number, u: number, p: (typeof GROUND)[WorldId]): void {
  const r = rng(9);
  // quai mouillé
  const ground = g.createLinearGradient(0, quay, 0, h);
  ground.addColorStop(0, p.top);
  ground.addColorStop(0.18, p.mid);
  ground.addColorStop(1, p.low);
  g.fillStyle = ground;
  g.fillRect(0, quay, w, h - quay);
  g.fillStyle = '#0f1a20';
  g.fillRect(0, quay - u * 0.07, w, u * 0.11);
  // bollards le long du bord
  for (let x = u * 0.8; x < w; x += u * 2.7) {
    g.fillStyle = '#0f1a20';
    g.fillRect(x - u * 0.09, quay - u * 0.3, u * 0.18, u * 0.3);
    g.beginPath();
    g.ellipse(x, quay - u * 0.3, u * 0.17, u * 0.075, 0, 0, 7);
    g.fill();
  }
  // flaques : bandes horizontales qui renvoient le ciel
  const pd = valueNoise(77, 64);
  const depth = h - quay;
  for (let i = 0; i < 260; i++) {
    const t = Math.pow(r(), 1.5);
    const y = quay + depth * (0.06 + 0.94 * t);
    const len = u * (0.3 + 2.2 * t) * (0.5 + r());
    const x = r() * (w + len) - len;
    if (pd(x / u / 2.2, y / u / 0.7) < 0.5) continue;
    g.fillStyle = r() < 0.42 ? `rgba(${p.warm},${0.1 * (1 - t * 0.6)})` : `rgba(${p.cool},0.075)`;
    g.fillRect(x, y, len, Math.max(1, u * (0.01 + 0.035 * t)));
  }
}

/** Halo de lampe : un point clair et sa brume. */
function glow(g: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  g.save();
  g.globalCompositeOperation = 'screen';
  const gr = g.createRadialGradient(x, y, 0, x, y, radius);
  gr.addColorStop(0, 'rgba(255,190,110,.8)');
  gr.addColorStop(0.12, 'rgba(255,190,110,.32)');
  gr.addColorStop(1, 'rgba(255,190,110,0)');
  g.fillStyle = gr;
  g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  g.restore();
}
