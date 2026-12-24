import type { BikeId } from '@shared/types';
import { GEO } from '@shared/bikes';
import type { WheelId } from '@shared/cosmetics';
import type { Atlas } from './atlas';
import type { Sheet } from './sheets';
import { ALLOY, CHROME, DARK, at, bolt, css, disc, glow, grad, inner, label, line, lit, mix, rng, scaleOf, shape, tube, type Ctx } from './paint';

const TAU = Math.PI * 2;
/** Le rayon extérieur est celui de la physique ; seule l'épaisseur du pneu change d'une moto à l'autre. */
const R = GEO.rearR;
export const RIM: Record<BikeId, number> = { puce: 0.258, mistral: 0.246, mule: 0.222 };
const KNOBS: Record<BikeId, { n: number; h: number }> = { puce: { n: 38, h: 0.017 }, mistral: { n: 32, h: 0.022 }, mule: { n: 26, h: 0.028 } };
const RUST = 0x8a5230;

const ring = (c: Ctx, r0: number, r1: number, fill: string | CanvasGradient) => {
  c.fillStyle = fill;
  c.beginPath();
  c.arc(0, 0, r1, 0, TAU);
  c.arc(0, 0, r0, 0, TAU, true);
  c.fill();
};
const polar = (r: number, a: number): [number, number] => [Math.cos(a) * r, Math.sin(a) * r];

function tyre(c: Ctx, bike: BikeId, rear: boolean): void {
  const { n, h } = KNOBS[bike];
  const rim = RIM[bike];
  // crampons : rangée centrale, puis rangée d'épaule décalée d'un demi-pas
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const w = (TAU / n) * (rear ? 0.62 : 0.5);
    const s = shape([polar(R - h - 0.012, a - w * 0.62), polar(R, a - w * 0.42), polar(R, a + w * 0.42), polar(R - h - 0.012, a + w * 0.62)], 0.004);
    c.fillStyle = i % 2 ? '#26292d' : '#2e3236';
    c.fill(s.path);
    c.strokeStyle = 'rgba(200,215,230,0.22)';
    c.lineWidth = 0.003;
    c.beginPath();
    c.arc(0, 0, R - 0.0025, a - w * 0.36, a + w * 0.36);
    c.stroke();
  }
  const g = c.createRadialGradient(0, 0, rim - 0.004, 0, 0, R - h);
  g.addColorStop(0, '#0c0e10');
  g.addColorStop(0.16, '#2b2f33');
  g.addColorStop(0.42, '#3a3f44');
  g.addColorStop(0.7, '#23262a');
  g.addColorStop(1, '#131518');
  ring(c, rim - 0.006, R - h, g);
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * TAU;
    const w = (TAU / n) * 0.34;
    const s = shape([polar(R - h - 0.022, a - w), polar(R - h * 0.45, a - w * 0.9), polar(R - h * 0.45, a + w * 0.9), polar(R - h - 0.022, a + w)], 0.005);
    c.fillStyle = '#34383d';
    c.fill(s.path);
    inner(c, s, 'rgba(0,0,0,0.6)', 0, 0, 0.004);
  }
  // marquage du flanc
  c.strokeStyle = 'rgba(190,200,208,0.3)';
  c.lineWidth = 0.0022;
  for (const r of [rim + 0.008, R - h - 0.03]) {
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.stroke();
  }
  const word = 'MOTORCOOP';
  const rm = (rim + R - h) / 2 - 0.006;
  for (const start of [0.6, 0.6 + Math.PI])
    for (let i = 0; i < word.length; i++) {
      const a = start - i * 0.085;
      const [x, y] = polar(rm, a);
      label(c, word[i], x, y, 0.024, 'rgba(210,218,224,0.5)', { a: a - Math.PI / 2 });
    }
}

function rimRing(c: Ctx, r: number, w: number, base: number): void {
  // reflets tournants : un anneau de métal poli renvoie plusieurs éclats
  const g = c.createConicGradient(0.6, 0, 0);
  const stops = [0.3, -0.45, 0.75, -0.3, 0.15, -0.55, 0.6, -0.4, 0.3];
  stops.forEach((k, i) => g.addColorStop(i / (stops.length - 1), css(lit(base, k))));
  ring(c, r - w, r, g);
  c.lineWidth = 0.003;
  c.strokeStyle = 'rgba(4,7,12,0.8)';
  for (const q of [r - w, r]) {
    c.beginPath();
    c.arc(0, 0, q, 0, TAU);
    c.stroke();
  }
  c.strokeStyle = 'rgba(255,255,255,0.35)';
  c.lineWidth = 0.002;
  c.beginPath();
  c.arc(0, 0, r - w * 0.55, 0, TAU);
  c.stroke();
}
function hub(c: Ctx, r: number, base: number): void {
  const s = disc(0, 0, r);
  const g = c.createRadialGradient(-r * 0.3, r * 0.3, 0, 0, 0, r);
  g.addColorStop(0, css(lit(base, 0.7)));
  g.addColorStop(0.5, css(base));
  g.addColorStop(1, css(lit(base, -0.7)));
  c.fillStyle = g;
  c.fill(s.path);
  inner(c, s, 'rgba(0,0,0,0.6)', 0, 0.004, 0.006);
  bolt(c, 0, 0, r * 0.42, CHROME);
}
function brakeDisc(c: Ctx, r: number): void {
  const p = new Path2D();
  const n = 10;
  // disque « pétale » ajouré
  for (let i = 0; i <= 120; i++) {
    const a = (i / 120) * TAU;
    p.lineTo(...polar(r * (1 + 0.045 * Math.cos(a * n)), a));
  }
  p.closePath();
  p.arc(0, 0, r * 0.62, 0, TAU, true);
  const g = c.createConicGradient(1.1, 0, 0);
  for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, i % 2 ? '#6f777c' : '#c4cbce');
  c.fillStyle = 'rgba(0,0,0,0.45)';
  c.save();
  c.translate(0.002, -0.005);
  c.fill(p);
  c.restore();
  c.fillStyle = g;
  c.fill(p);
  c.fillStyle = 'rgba(12,16,20,0.85)';
  for (let i = 0; i < n; i++)
    for (const k of [0.72, 0.86]) {
      const [x, y] = polar(r * k, ((i + (k > 0.8 ? 0.5 : 0)) / n) * TAU);
      c.beginPath();
      c.arc(x, y, r * 0.055, 0, TAU);
      c.fill();
    }
  c.strokeStyle = '#8c9498';
  c.lineWidth = r * 0.09;
  for (let i = 0; i < 5; i++) {
    c.beginPath();
    c.moveTo(...polar(r * 0.3, (i / 5) * TAU));
    c.lineTo(...polar(r * 0.66, (i / 5) * TAU + 0.35));
    c.stroke();
  }
}

/** Rayons croisés : chaque nappe part tangente au moyeu. */
function spokes(c: Ctx, r: number, n: number, hubR: number, base: number, bend?: () => number): void {
  c.lineCap = 'round';
  for (let k = 0; k < 2; k++)
    for (let i = 0; i < n; i++) {
      const a = ((i + k * 0.5) / n) * TAU;
      const off = (i % 2 ? 1 : -1) * 0.62;
      const [x0, y0] = polar(hubR, a + off);
      const [x1, y1] = polar(r, a);
      const b = bend ? bend() : 0;
      const p = new Path2D();
      p.moveTo(x0, y0);
      p.quadraticCurveTo((x0 + x1) / 2 - y1 * b, (y0 + y1) / 2 + x1 * b, x1, y1);
      c.strokeStyle = 'rgba(5,8,12,0.75)';
      c.lineWidth = 0.0068;
      c.stroke(p);
      c.strokeStyle = css(lit(base, k ? 0.5 : 0.1));
      c.lineWidth = 0.004;
      c.stroke(p);
    }
  for (let i = 0; i < n * 2; i++) {
    const [x, y] = polar(r - 0.004, (i / (n * 2)) * TAU);
    c.fillStyle = css(lit(base, 0.55));
    c.beginPath();
    c.arc(x, y, 0.0042, 0, TAU);
    c.fill();
  }
}

/** Roue complète, à l'arrêt. accent colore les jantes coulées et le néon. */
export function drawWheel(c: Ctx, bike: BikeId, style: WheelId, accent: number, rear: boolean): void {
  tyre(c, bike, rear);
  const rim = RIM[bike];
  const inR = rim - 0.024;
  if (style === 'spokes') {
    rimRing(c, rim, 0.022, bike === 'mule' ? CHROME : ALLOY);
    brakeDisc(c, rear ? 0.095 : 0.115);
    spokes(c, inR + 0.004, 16, 0.034, CHROME);
    hub(c, 0.04, ALLOY);
  } else if (style === 'mags') {
    const dark = mix(DARK, accent, 0.12);
    brakeDisc(c, rear ? 0.1 : 0.12);
    for (let i = 0; i < 5; i++)
      at(c, 0, 0, (i / 5) * TAU + 0.3, () => {
        const s = shape([[-0.02, 0.03], [0.02, 0.03], [0.014, inR * 0.55], [0.034, inR + 0.006], [-0.034, inR + 0.006], [-0.014, inR * 0.55]], 0.03);
        c.fillStyle = 'rgba(2,5,10,0.55)';
        c.save();
        c.translate(0.004, -0.006);
        c.fill(s.path);
        c.restore();
        c.fillStyle = grad(c, -0.03, 0, 0.03, 0, [[0, css(lit(dark, 0.45))], [0.4, css(lit(dark, 0.12))], [1, css(lit(dark, -0.55))]]);
        c.fill(s.path);
        inner(c, s, 'rgba(255,255,255,0.4)', 0.003, -0.002, 0.004);
        c.strokeStyle = css(accent, 0.9);
        c.lineWidth = 0.004;
        c.beginPath();
        c.moveTo(0, 0.055);
        c.lineTo(0, inR - 0.03);
        c.stroke();
      });
    rimRing(c, rim, 0.026, dark);
    ring(c, rim - 0.006, rim - 0.001, css(accent, 0.95));
    hub(c, 0.046, dark);
  } else if (style === 'disc') {
    const g = c.createConicGradient(0.4, 0, 0);
    for (let i = 0; i <= 12; i++) g.addColorStop(i / 12, css(lit(0x8e979c, [0.65, -0.25, 0.2, -0.45][i % 4])));
    ring(c, 0, rim - 0.01, g);
    // brossage circulaire
    const r = rng(5);
    c.lineWidth = 0.0012;
    for (let i = 0; i < 60; i++) {
      c.strokeStyle = r() < 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.16)';
      const a = r() * TAU;
      c.beginPath();
      c.arc(0, 0, 0.05 + r() * (rim - 0.07), a, a + 1 + r() * 3);
      c.stroke();
    }
    c.save();
    c.beginPath();
    c.arc(0, 0, rim * 0.86, 0, TAU);
    c.clip();
    for (let i = 0; i < 3; i++)
      at(c, 0, 0, (i / 3) * TAU, () => {
        c.fillStyle = css(accent, 0.92);
        c.beginPath();
        c.moveTo(...polar(rim * 0.86, 0.1));
        c.arc(0, 0, rim * 0.86, 0.1, 0.62);
        c.lineTo(...polar(rim * 0.42, 0.62));
        c.arc(0, 0, rim * 0.42, 0.62, 0.1, true);
        c.fill();
      });
    c.restore();
    c.strokeStyle = 'rgba(5,8,12,0.5)';
    c.lineWidth = 0.003;
    c.beginPath();
    c.arc(0, 0, rim * 0.3, 0, TAU);
    c.stroke();
    for (let i = 0; i < 12; i++) bolt(c, ...polar(rim * 0.92, (i / 12) * TAU + 0.13), 0.0065, 0xc4cbce);
    rimRing(c, rim, 0.012, ALLOY);
    hub(c, 0.05, ALLOY);
  } else if (style === 'rusty') {
    const r = rng(77);
    rimRing(c, rim, 0.024, RUST);
    brakeDisc(c, 0.09);
    spokes(c, inR + 0.004, 13, 0.034, 0xa2714c, () => (r() - 0.5) * 0.34);
    // rustine soudée, fil de fer, taches
    at(c, 0, 0, 0.9, () => {
      const s = shape([[rim - 0.044, -0.045], [rim + 0.006, -0.05], [rim + 0.008, 0.05], [rim - 0.04, 0.04]], 0.008);
      c.fillStyle = '#7d868a';
      c.fill(s.path);
      inner(c, s, 'rgba(0,0,0,0.7)', 0, 0.004, 0.01);
      for (const [x, y] of [[rim - 0.032, -0.034], [rim - 0.004, -0.036], [rim - 0.03, 0.03], [rim - 0.003, 0.034]]) bolt(c, x, y, 0.0055, RUST);
    });
    c.strokeStyle = '#b9b2a4';
    c.lineWidth = 0.004;
    for (let i = 0; i < 4; i++) {
      c.beginPath();
      c.arc(...polar(rim * 0.62, 3.6), 0.012 + i * 0.002, i, i + 5);
      c.stroke();
    }
    for (let i = 0; i < 70; i++) {
      const [x, y] = polar(rim - r() * 0.03, r() * TAU);
      c.fillStyle = `rgba(${120 + r() * 70},${50 + r() * 30},20,${0.3 + r() * 0.4})`;
      c.beginPath();
      c.arc(x, y, 0.002 + r() * 0.006, 0, TAU);
      c.fill();
    }
    hub(c, 0.042, RUST);
  } else {
    // néon : la lueur elle-même est un sprite additif séparé (drawNeon)
    ring(c, 0, rim - 0.01, 'rgba(8,11,16,0.55)');
    for (let i = 0; i < 6; i++)
      at(c, 0, 0, (i / 6) * TAU, () => tube(c, line([[0, 0.03], [0.03, inR * 0.6], [0, inR]], 0.05), 0.02, 0x22262b));
    rimRing(c, rim, 0.026, 0x1b1f24);
    ring(c, inR - 0.016, inR - 0.004, css(lit(accent, 0.65)));
    hub(c, 0.044, 0x2a2f35);
  }
}

/** Halo de la jante néon, posé en mode additif. */
export function drawNeon(c: Ctx, r: number, accent: number): void {
  const col = mix(accent, 0xffffff, 0.15);
  for (const [w, a] of [[0.13, 0.1], [0.085, 0.16], [0.045, 0.3], [0.018, 0.6]] as const) {
    c.strokeStyle = css(col, a);
    c.lineWidth = w;
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.stroke();
  }
  c.strokeStyle = 'rgba(255,255,255,0.9)';
  c.lineWidth = 0.007;
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.stroke();
}

/** Flou de rotation : moyenne de copies tournées, affichée à la place de la roue nette à grande vitesse. */
function drawBlur(c: Ctx, box: number, rim: number, inside: number, draw: (c: Ctx) => void): void {
  const k = scaleOf(c);
  const size = Math.ceil(box * 2 * k);
  const make = () => {
    const el = document.createElement('canvas');
    el.width = el.height = size;
    return el;
  };
  const sharp = make();
  const sc = sharp.getContext('2d')!;
  sc.setTransform(k, 0, 0, -k, size / 2, size / 2);
  draw(sc);
  let sum = sharp;
  // moyenne progressive : la n-ième copie pèse 1/n, toutes finissent avec le même poids
  // angles au nombre d'or : un pas régulier retomberait sur celui des rayons et dessinerait des stries
  // deux passes : la seconde lisse ce que la première laisse de rayons isolés
  for (const [n, turn] of [[34, 0.618034], [21, 0.414214]] as const) {
    const next = make();
    const bc = next.getContext('2d')!;
    for (let i = 0; i < n; i++) {
      bc.setTransform(1, 0, 0, 1, size / 2, size / 2);
      bc.rotate(i * turn * TAU);
      bc.globalAlpha = 1 / (i + 1);
      bc.drawImage(sum, -size / 2, -size / 2);
    }
    sum = next;
  }
  c.save();
  c.scale(1, -1);
  // des rayons lancés à fond ne sont plus qu'un voile : on voit le décor à travers
  c.save();
  c.beginPath();
  c.arc(0, 0, rim - 0.026, 0, TAU);
  c.clip();
  c.globalAlpha = inside;
  c.drawImage(sum, -box, -box, box * 2, box * 2);
  c.restore();
  // l'accumulation en 8 bits rend le pneu légèrement transparent : deux passes, hors des rayons
  c.beginPath();
  c.arc(0, 0, box, 0, TAU);
  c.arc(0, 0, rim - 0.026, 0, TAU, true);
  c.clip();
  for (let i = 0; i < 2; i++) c.drawImage(sum, -box, -box, box * 2, box * 2);
  c.restore();
}

/** Lumière fixe posée sur la roue qui tourne : reflet en haut à gauche, creux en bas. */
function drawShade(c: Ctx, bike: BikeId): void {
  const rim = RIM[bike];
  const mid = (rim + R) / 2;
  // reflet centré en haut à gauche, fondu des deux côtés
  const hi = c.createConicGradient(2.2 - Math.PI, 0, 0);
  for (const [t, k] of [[0, 0], [0.27, 0], [0.42, 0.3], [0.5, 0.42], [0.58, 0.3], [0.73, 0], [1, 0]]) hi.addColorStop(t, `rgba(225,236,246,${k})`);
  ring(c, mid - (R - rim) * 0.2, mid + (R - rim) * 0.2, hi);
  const g = c.createLinearGradient(0, R * 0.3, 0, -R);
  g.addColorStop(0, 'rgba(3,6,12,0)');
  g.addColorStop(1, 'rgba(3,6,12,0.62)');
  ring(c, rim - 0.004, R - 0.004, g);
  // l'aile et le cadre font de l'ombre sur le haut de la jante
  const h = c.createLinearGradient(0, rim, 0, -rim);
  h.addColorStop(0, 'rgba(3,6,12,0.34)');
  h.addColorStop(0.4, 'rgba(3,6,12,0)');
  c.fillStyle = h;
  c.beginPath();
  c.arc(0, 0, rim - 0.004, 0, TAU);
  c.fill();
}

export const FRONT_SPROCKET = 0.034;
export const REAR_SPROCKET = 0.086;

function drawSprocket(c: Ctx, accent: number): void {
  const p = new Path2D();
  const n = 26;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    p.lineTo(...polar(REAR_SPROCKET - 0.004, a));
    p.lineTo(...polar(REAR_SPROCKET + 0.005, a + 0.07));
    p.lineTo(...polar(REAR_SPROCKET + 0.005, a + 0.13));
    p.lineTo(...polar(REAR_SPROCKET - 0.004, a + 0.2));
  }
  p.closePath();
  for (let i = 0; i < 6; i++) {
    const [x, y] = polar(REAR_SPROCKET * 0.63, (i / 6) * TAU);
    p.moveTo(x + 0.017, y);
    p.arc(x, y, 0.017, 0, TAU);
  }
  const base = mix(accent, 0xb0b8bc, 0.35);
  c.fillStyle = grad(c, -0.08, 0.08, 0.08, -0.08, [[0, css(lit(base, 0.5))], [0.5, css(base)], [1, css(lit(base, -0.5))]]);
  c.fill(p, 'evenodd');
  c.strokeStyle = 'rgba(4,8,12,0.75)';
  c.lineWidth = 0.003;
  c.stroke(p);
  hub(c, 0.026, ALLOY);
}
/** Pas de la chaîne et longueur du brin dessiné : on fait défiler la texture d'un maillon au plus. */
export const LINK = 0.032;
export const CHAIN = 0.704;
function drawChain(c: Ctx): void {
  const h = 0.0085;
  c.fillStyle = 'rgba(8,10,13,0.95)';
  c.fillRect(0, -h * 0.62, CHAIN, h * 1.24);
  for (let i = -1; i < (CHAIN / LINK) * 2 + 1; i++) {
    const x = i * (LINK / 2);
    c.fillStyle = i % 2 ? '#7b8388' : '#a8b0b3';
    c.beginPath();
    c.ellipse(x + LINK / 4, 0, LINK * 0.26, h * (i % 2 ? 0.55 : 0.8), 0, 0, TAU);
    c.fill();
    c.fillStyle = '#1a1e22';
    c.beginPath();
    c.arc(x, 0, h * 0.34, 0, TAU);
    c.fill();
  }
}

/** Roue peinte : le bord des crampons tombe sur le rayon physique ; la même image sert à l'avant et à l'arrière. */
export function addWheelsArt(atlas: Atlas, sheet: Sheet, style: WheelId, accent: number): void {
  const b = 0.345;
  const box = [-b, -b, b, b] as const;
  const q = R + 0.003;
  const draw = (c: Ctx) => {
    c.save();
    c.scale(1, -1);
    c.imageSmoothingQuality = 'high';
    c.drawImage(sheet.base, -q, -q, q * 2, q * 2);
    c.restore();
    if (style === 'rusty') return;
    // liseré de jante à l'accent
    const r = STRIPE[style];
    c.lineWidth = style === 'neon' ? 0.012 : 0.0062;
    c.strokeStyle = css(style === 'neon' ? mix(accent, 0xffffff, 0.45) : accent, style === 'neon' ? 1 : 0.92);
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.stroke();
  };
  atlas.add('wheelR', box, draw);
  atlas.add('blurR', box, (c) => drawBlur(c, b, 0.262, style === 'disc' ? 1 : style === 'neon' ? 0.85 : 0.6, draw), 0.5);
  atlas.add('wheelShade', box, (c) => {
    c.globalAlpha = 0.7;
    drawShade(c, 'mistral');
  }, 0.5);
  if (style === 'neon') atlas.add('neon', [-0.4, -0.4, 0.4, 0.4], (c) => {
    drawNeon(c, STRIPE.neon, accent);
    glow(c, 0, 0, 0.4, accent, 0.14);
  }, 0.5);
  atlas.add('sprocket', [-0.1, -0.1, 0.1, 0.1], (c) => drawSprocket(c, accent));
  atlas.add('chain', [0, -0.012, CHAIN, 0.012], drawChain);
}
/** Rayon du liseré sur chaque image, en mètres. */
const STRIPE: Record<WheelId, number> = { spokes: 0.2585, mags: 0.246, disc: 0.2, rusty: 0, neon: 0.258 };

export function addWheels(atlas: Atlas, bike: BikeId, style: WheelId, accent: number): void {
  const b = 0.345;
  const box = [-b, -b, b, b] as const;
  for (const rear of [true, false]) {
    const k = rear ? 'R' : 'F';
    const draw = (c: Ctx) => drawWheel(c, bike, style, accent, rear);
    atlas.add(`wheel${k}`, box, draw);
    atlas.add(`blur${k}`, box, (c) => drawBlur(c, b, RIM[bike], style === 'disc' || style === 'neon' ? 1 : 0.6, draw), 0.5);
  }
  atlas.add('wheelShade', box, (c) => drawShade(c, bike), 0.5);
  if (style === 'neon') atlas.add('neon', [-0.4, -0.4, 0.4, 0.4], (c) => {
    drawNeon(c, RIM[bike] - 0.034, accent);
    glow(c, 0, 0, 0.4, accent, 0.14);
  }, 0.5);
  atlas.add('sprocket', [-0.1, -0.1, 0.1, 0.1], (c) => drawSprocket(c, accent));
  atlas.add('chain', [0, -0.012, CHAIN, 0.012], drawChain);
}
