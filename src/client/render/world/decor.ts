import { signText } from './signs';
import type { DecorDef, DecorKind } from '@shared/types';
import { spark, type Actor, type Stage } from './actors';
import { ART } from './art';
import { Body, frame, Geo } from './core';
import { lamp, type Lamp } from './lights';
import { Mold, type Rig } from './mold';
import { container, ibeam, strut } from './shapes';
import { CONTAINER_PAINTS, css, DANGER_HOT, mixHex } from './theme';

/** Décor posé derrière (layer -1) ou devant la piste (layer 1). */
interface Placed {
  x: number;
  y: number;
  k: number;
  z: number;
  d: DecorDef;
}
/** profondeur de pose par genre : les géants sont loin, les petits objets au fond de la bande de roulement */
const DEPTH: Partial<Record<DecorKind, number>> = {
  crane: 42, gantry: 36, ship: 56, stack: 16, furnace: 1.9, containers: 2.2, scaffolding: 1.75, ladle: 1.5, tarp: 1.5, girders: 1.5, forklift: 1.45, fence: 1.62, pipes: 1.9, fireglow: 1.6,
  lamp: 1.36, floodlight: 1.4, sign: 1.42, arrow: 1.42, tires: 1.4, barrier: 1.3, drum: 1.25, cone: 1.15, chain: 1.1, cables: 1.7, text: 1.6,
};
const FRONT_Z = -1.35;
/** ampoule dans l'image ou dans le dessin : écart au centre (part de la largeur) et hauteur (part de la hauteur) */
const BULB = {
  lamp: { image: [-0.3, 0.815], drawn: [0.226, 0.944] },
  floodlight: { image: [0.04, 0.92], drawn: [0, 0.924] },
  ladle: { image: [0, 0.52], drawn: [0, 0.62] },
  furnace: { image: [0, 0.5], drawn: [0, 0.34] },
  arrow: { image: [0.06, 0.78], drawn: [0.1, 0.7] },
} as const;
const ART_OF: Partial<Record<DecorKind, string>> = { sign: 'signboard', tires: 'tyres' };
const HANGING = new Set<DecorKind>(['chain', 'cables', 'ladle']);

class Decor implements Actor {
  private rig: Rig | null = null;
  private card: Body | null = null;
  private label: Body | null = null;
  private beacon: Body | null = null;
  private readonly lamps: Lamp[] = [];
  private readonly p: Placed;
  private tint = 1;

  constructor(s: Stage, d: DecorDef) {
    const front = d.layer === 1;
    this.p = { x: d.x, y: d.y, k: d.s ?? 1, z: front ? FRONT_Z : (DEPTH[d.kind] ?? 1.4), d };
    this.build(s, front);
  }

  private light(s: Stage, o: Parameters<typeof lamp>[0]): void {
    this.lamps.push(s.lights.add(lamp(o)));
  }
  private bulb(s: Stage, name: keyof typeof BULB, w: number, h: number): { x: number; y: number; image: boolean } {
    const { x, y, d } = this.p;
    const { image } = s.bank.art(name);
    const [u, v] = BULB[name][image ? 'image' : 'drawn'];
    return { x: x + (d.flip ? -u : u) * w, y: (HANGING.has(d.kind) ? y - h : y) + v * h, image };
  }
  /** image ou dessin posé debout, éclairé par les lampes du niveau */
  private stand(s: Stage, name: string, front: boolean, w?: number, h?: number, glow = 0): { w: number; h: number } {
    const { x, y, z, d } = this.p;
    const a = s.bank.art(name);
    // sans échelle explicite, la largeur (ou la hauteur) demandée par le niveau fixe la taille
    const k = d.s === undefined && w === undefined && h === undefined ? (d.w ? d.w / a.w : d.h ? d.h / a.h : 1) : this.p.k;
    const W = (w ?? a.w) * k;
    const H = (h ?? a.h) * k;
    const g = new Geo();
    const base = HANGING.has(d.kind) ? y - H : y;
    g.card(x - W / 2, base, W, H, z, [0.002, 0.002, 0.998, 0.998], 0xffffff, { flip: d.flip, angle: d.angle, glow });
    // les géants lointains se fondent dans la brume ; ceux de devant restent en silhouette
    this.card = new Body(s.scene, g, a.tex, { relief: 0, gloss: 0, depthFog: z > 4 ? 0.0145 : 0.02, pin: z > 4 ? y : undefined }, true);
    if (front) this.card.setTint(0x4a555c);
    (front ? s.jets : s.cards).addChild(this.card.mesh);
    return { w: W, h: H };
  }
  private volume(s: Stage, m: Mold): void {
    this.rig = m.cast(s.scene, s.bank, { depthFog: 0.03 }).addTo(s.solids);
  }

  private build(s: Stage, front: boolean): void {
    const { x, y, k, z, d } = this.p;
    const f = d.flip ? -1 : 1;
    const L = s.theme.lamp;
    switch (d.kind) {
      case 'lamp': {
        const { w, h } = this.stand(s, 'lamp', front);
        const b = this.bulb(s, 'lamp', w, h);
        this.light(s, { x: b.x, y: b.y, z: -0.2, hz: z, r: 9.5 * k, col: L, i: 1.4, halo: b.image ? 1.5 : 1.9, dx: 0, dy: -1, beam: h * 0.85 });
        break;
      }
      case 'floodlight': {
        const { w, h } = this.stand(s, 'floodlight', front);
        const b = this.bulb(s, 'floodlight', w, h);
        this.light(s, { x: b.x, y: b.y, z: -2.6, hz: z, r: 15 * k, col: [1, 0.93, 0.8], i: 1.2, halo: b.image ? 1.7 : 2.6, dx: f * 0.78, dy: -0.62, beam: 11 * k });
        break;
      }
      case 'containers': {
        // vraies boîtes, en pile : le décor partage la perspective de la piste
        const m = new Mold();
        const c = d.paint ?? 0;
        const n = Math.max(1, Math.round((d.w ?? 12.4) / 6.2));
        const rows = Math.max(1, Math.round((d.h ?? 5.2) / 2.6));
        for (let r = 0; r < rows; r++)
          for (let q = 0; q < n; q++) {
            if (r > 0 && r === rows - 1 && (q * 7 + c) % 3 === 2) continue;
            const px = x + (q - (n - 1) / 2) * 6.25 * k + (((q * 13 + r * 5 + c) % 5) - 2) * 0.05;
            container(m, frame(px, y + (r + 0.5) * 2.62 * k), 6.1 * k, 2.6 * k, z, z + 2.4 * k, c + q * 3 + r * 5);
          }
        this.volume(s, m);
        break;
      }
      case 'pipes': {
        const m = new Mold();
        const g = m.geo('metal');
        const w = d.w ?? 6;
        const col = d.paint === undefined ? 0x9c7a66 : CONTAINER_PAINTS[d.paint & 7];
        const n = Math.max(2, Math.round((d.h ?? 1.6) / 0.5));
        for (let i = 0; i < n; i++) {
          const r = [0.2, 0.13, 0.17][i % 3] * k;
          const yy = y + 0.6 + i * 0.5 * k;
          strut(g, x - w / 2, yy, x + w / 2, yy, z, r, mixHex(col, 0x8a979c, (i * 0.37) % 0.8));
          for (let u = -w / 2 + 0.7; u < w / 2; u += 2.2) g.tube(frame(x + u, yy), 0, 0.12, 0, z, r * 1.25, 0x59646a, 1, 10);
        }
        for (const u of [-w / 2 + 0.4, 0, w / 2 - 0.4]) strut(g, x + u, y, x + u, y + 0.6 + n * 0.5 * k, z + 0.35, 0.07, 0x4c565b);
        this.volume(s, m);
        break;
      }
      case 'girders': {
        if (!d.h || !d.w || d.h < d.w * 0.8) {
          this.stand(s, 'girders', front);
          break;
        }
        // plus haut que large : des glissières verticales, accrochées par le haut en (x, y)
        const m = new Mold();
        for (const u of [-1, 1]) {
          const px = x + u * (d.w / 2 - 0.15);
          ibeam(m, { x: px, y: y - d.h / 2, c: 0, s: 1 }, d.h, 0.3, 1.45, 1.85, s.theme.beamPaint);
          for (let q = 0.8; q < d.h; q += 1.6) m.geo('metal').box(frame(px, y - q), -0.2, -0.06, 1.42, 0.2, 0.06, 1.9, 0xaab3b7, 1.5);
        }
        ibeam(m, frame(x, y), d.w + 0.4, 0.34, 1.4, 1.95, s.theme.beamPaint);
        this.volume(s, m);
        break;
      }
      case 'fence': {
        const w = d.w ?? 4;
        const n = Math.max(1, Math.round(w / 4));
        const a = s.bank.art('fence');
        const g = new Geo();
        for (let i = 0; i < n; i++) g.card(x - w / 2 + (i * w) / n, y, w / n, a.h * k, z, [0.002, 0.002, 0.998, 0.998]);
        this.card = new Body(s.scene, g, a.tex, { relief: 0, gloss: 0 }, true);
        s.cards.addChild(this.card.mesh);
        break;
      }
      case 'puddle': {
        // flaque : elle repose sur la bande de roulement et brille comme elle
        const w = (d.w ?? 2.4) * k;
        const g = new Geo();
        const o = g.v(x, y + 0.012, 0.25, 0, 1, 0, 0, 0, 0x9fb4bd, 0, 1, 1);
        let p = -1;
        for (let i = 0; i <= 28; i++) {
          const a = (i / 28) * Math.PI * 2;
          const r = 1 + 0.14 * Math.sin(a * 3 + x) + 0.08 * Math.sin(a * 5);
          const v = g.v(x + (Math.cos(a) * r * w) / 2, y + 0.012, 0.25 + Math.sin(a) * r * 0.62, 0, 1, 0, Math.cos(a) / 4, Math.sin(a) / 4, 0x9fb4bd, 0, 1, 1);
          if (i) g.tri(o, p, v);
          p = v;
        }
        this.card = new Body(s.scene, g, s.bank.tile('wet'), { gloss: 1, relief: 0, tread: 0.8 }, true);
        this.card.alpha = 0.9;
        s.cards.addChild(this.card.mesh);
        break;
      }
      case 'text': {
        const t = signText(d.text ?? '');
        if (!t) return;
        const h = (d.h ?? 1.3) * k;
        const px = 128;
        const probe = document.createElement('canvas').getContext('2d')!;
        const font = `900 ${px * 0.92}px "Big Shoulders Stencil", sans-serif`;
        probe.font = font;
        const w = Math.ceil(probe.measureText(t).width) + 24;
        const tex = s.bank.custom(`text:${t}:${d.paint ?? -1}`, w, px, (g) => {
          g.font = font;
          g.textBaseline = 'middle';
          g.fillStyle = d.paint === undefined ? 'rgba(226,220,202,.86)' : css(mixHex(CONTAINER_PAINTS[d.paint & 7], 0xffffff, 0.25), 0.9);
          g.fillText(t, 12, px * 0.54);
          this.wear(s, g, w, px);
        });
        // peint à même la façade quand le texte est sous la ligne du sol ; sinon une tôle sur pieds le porte,
        // sans quoi les lettres flotteraient devant le fond
        const at = s.ground.inside(x, y + h / 2);
        const W = (h * w) / px;
        if (!at) {
          const m = new Mold();
          const metal = m.geo('metal');
          metal.box(frame(x, y), -W / 2 - 0.3, -0.25, z + 0.03, W / 2 + 0.3, h + 0.2, z + 0.12, 0x78868d, 2.4);
          const floor = s.ground.below(x, y);
          if (y - floor < 4) for (const u of [-1, 1]) strut(metal, x + u * (W / 2 - 0.2), floor, x + u * (W / 2 - 0.2), y - 0.25, z + 0.08, 0.07, 0x5a666c);
          this.volume(s, m);
        }
        const g = new Geo();
        g.card(x - W / 2, y, W, h, at ? -0.83 : z, [0, 0, 1, 1], 0xffffff, { angle: d.angle });
        this.card = new Body(s.scene, g, tex, { relief: 0, gloss: 0 }, true);
        s.cards.addChild(this.card.mesh);
        break;
      }
      case 'sign': {
        const { w, h } = this.stand(s, 'signboard', front);
        if (!d.text) break;
        const t = signText(d.text);
        const tex = s.bank.custom(`sign:${t}`, 384, 192, (g) => {
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillStyle = 'rgba(236,230,212,.94)';
          const lines = t.length > 11 && t.includes(' ') ? [t.slice(0, t.lastIndexOf(' ', 12)), t.slice(t.lastIndexOf(' ', 12) + 1)] : [t];
          let size = lines.length > 1 ? 84 : 128;
          g.font = `800 ${size}px "Big Shoulders Stencil", sans-serif`;
          const m = Math.max(...lines.map((l) => g.measureText(l).width));
          size *= Math.min(1, 350 / m);
          g.font = `800 ${size}px "Big Shoulders Stencil", sans-serif`;
          lines.forEach((l, i) => g.fillText(l, 192, 100 + (i - (lines.length - 1) / 2) * size));
          this.wear(s, g, 384, 192);
        });
        const g = new Geo();
        g.card(x - w * 0.44, y + h * 0.44, w * 0.88, h * 0.52, z - 0.02, [0, 0, 1, 1]);
        const label = new Body(s.scene, g, tex, { relief: 0, gloss: 0 }, true);
        s.cards.addChild(label.mesh);
        this.label = label;
        break;
      }
      case 'arrow': {
        const image = s.bank.art('arrow').image;
        const { w, h } = this.stand(s, 'arrow', front, undefined, undefined, image ? 0 : 0.5);
        const b = this.bulb(s, 'arrow', w, h);
        this.light(s, { x: b.x, y: b.y, z: 0.4, hz: z, r: 4.5, col: [1, 0.68, 0.3], i: 0.7, halo: image ? 1.7 : 1.1, on: 0 });
        break;
      }
      case 'ladle': {
        const { w, h } = this.stand(s, 'ladle', front);
        const b = this.bulb(s, 'ladle', w, h);
        this.light(s, { x: b.x, y: b.y, z: -0.6, hz: z, r: 9 * k, col: [1, 0.5, 0.14], i: 1.6, halo: 2.2 * k, flicker: 1, phase: x });
        break;
      }
      case 'furnace': {
        const { w, h } = this.stand(s, 'furnace', front);
        const b = this.bulb(s, 'furnace', w, h);
        this.light(s, { x: b.x, y: b.y, z: -0.6, hz: z, r: 12 * k, col: [1, 0.46, 0.12], i: 1.6, halo: (b.image ? 2.6 : 3.4) * k, flicker: 1, phase: x });
        break;
      }
      case 'fireglow':
        this.light(s, { x, y: y + 0.6, z: 0.2, r: Math.min(15, Math.max(6, d.w ?? 9)) * k, col: [1, 0.44, 0.12], i: 1.3, halo: d.w ? 0 : 2.6 * k, flicker: 1, phase: x });
        break;
      case 'crane':
      case 'gantry': {
        if (d.kind === 'gantry' && d.w && d.w <= 14) {
          // petit pont roulant : une poutre et son chariot, accrochés en (x, y)
          const m = new Mold();
          ibeam(m, frame(x, y + 0.45), d.w, Math.min(0.7, (d.h ?? 1) * 0.45), 0.55, 1.35, s.theme.beamPaint);
          for (const u of [-1, 1]) m.geo('metal').box(frame(x + u * (d.w / 2 - 0.2), y + 0.45), -0.12, -0.5, 0.5, 0.12, 0.5, 1.4, 0xaab3b7, 1.5);
          this.volume(s, m);
          break;
        }
        const { w, h } = this.stand(s, d.kind, front);
        // feux de balisage : des halos solidaires du dessin, qui suivent la même perspective que lui
        const dot = s.bank.custom('dot', 64, 64, (q) => {
          const r = q.createRadialGradient(32, 32, 0, 32, 32, 32);
          for (const [t, a] of [[0, 1], [0.18, 0.75], [0.4, 0.22], [1, 0]]) r.addColorStop(t, `rgba(255,255,255,${a})`);
          q.fillStyle = r;
          q.fillRect(0, 0, 64, 64);
        });
        const g = new Geo();
        const r = 1.5 * k;
        for (const [u, v] of d.kind === 'crane' ? [[0.485, 0.83], [-0.21, 0.985]] : s.bank.art('gantry').image ? [[-0.012, 0.985], [0.485, 0.655]] : [[-0.024, 0.985], [0.486, 0.762]]) g.card(x + f * u * w - r, y + v * h - r, r * 2, r * 2, z - 0.05, [0, 0, 1, 1], 0x000000, { glow: 1 });
        this.beacon = new Body(s.scene, g, dot, { relief: 0, gloss: 0, pin: y }, true);
        this.beacon.setGlow(DANGER_HOT, 1.3);
        s.cards.addChild(this.beacon.mesh);
        break;
      }
      case 'chain':
        this.stand(s, 'chain', front, ART.chain.w, d.h ?? ART.chain.h);
        break;
      case 'cables':
        this.stand(s, 'cables', front, d.w ?? ART.cables.w, d.h ?? ART.cables.h);
        break;
      case 'steam':
      case 'sparks':
      case 'smoke':
        break;
      default: {
        // genre dessiné tel quel ; un genre inconnu du rendu est simplement ignoré
        const name = ART_OF[d.kind] ?? d.kind;
        if (ART[name]) this.stand(s, name, front);
      }
    }
  }
  /** peinture écaillée : on gratte le texte avec le bruit du monde */
  private wear(s: Stage, g: CanvasRenderingContext2D, w: number, h: number): void {
    const n = s.bank.fields;
    const im = g.getImageData(0, 0, w, h);
    for (let j = 0, i = 3; j < h; j++) for (let k = 0; k < w; k++, i += 4) if (im.data[i]) im.data[i] *= Math.max(0, Math.min(1, (0.8 - n.at(n.mid, k * 2, j * 2)) * 8)) * (0.72 + 0.28 * n.at(n.fine, k, j));
    g.putImageData(im, 0, 0);
  }

  update(s: Stage): void {
    const { x, y, k, z, d } = this.p;
    this.rig?.cull(s.x0 - 2, s.x1 + 2, s.y0, s.y1);
    // la perspective rapproche les objets lointains du point de fuite : marge d'élagage plus large
    const m = 2 + z * 3;
    this.card?.cull(s.x0 - m, s.x1 + m, s.y0 - m * 2, s.y1 + m * 2);
    this.label?.cull(s.x0, s.x1, s.y0, s.y1);
    if (this.beacon && this.card && this.beacon.mesh.visible !== this.card.mesh.visible) this.beacon.mesh.visible = this.card.mesh.visible;
    const on = x > s.x0 - 3 && x < s.x1 + 3;
    switch (d.kind) {
      case 'crane':
      case 'gantry':
        if (this.beacon) this.beacon.alpha = 0.3 + 0.7 * Math.max(0, Math.sin(s.time * 2.2 + x)) ** 4;
        break;
      case 'arrow': {
        const b = Math.sin(s.time * 5.2) > 0 ? 1 : 0.18;
        this.lamps[0].on = b;
        this.card?.setGlow(0xffa040, b > 0.5 ? 0.5 : 0);
        break;
      }
      case 'stack':
        if (on && Math.random() < s.dt * 5) s.dust.emit({ x: x + (Math.random() - 0.5) * k, y: y + ART.stack.h * k, z, vx: 0.4, vy: 1.4 * k, life: 5, size: 1.1 * k, grow: 0.75, cell: Math.random() < 0.5 ? 'puff' : 'puff2', color: 0x5a5652, alpha: 0.3, drag: 0.1, spin: 0.1 });
        break;
      case 'smoke':
        if (on && Math.random() < s.dt * 7) s.dust.emit({ x: x + (Math.random() - 0.5) * 0.4, y, z: 0.9, vx: 0.2, vy: 1.1, life: 3.4, size: 0.4 * k, grow: 0.42, cell: Math.random() < 0.5 ? 'puff' : 'puff2', color: 0x6b6966, alpha: 0.3, drag: 0.15, spin: 0.25 });
        break;
      case 'steam': {
        const g = 0.45 + 0.55 * Math.sin(s.time * 0.9 + x) ** 2;
        if (on && Math.random() < s.dt * 16 * g) s.dust.emit({ x: x + (Math.random() - 0.5) * 0.24, y, z: 0.9, vx: (Math.random() - 0.5) * 0.5, vy: 2.6 * k, life: 1.7, size: 0.2 * k, grow: 0.6, cell: 'puff', color: 0xdce6ea, alpha: 0.24, drag: 0.8, spin: 0.4 });
        break;
      }
      case 'sparks': {
        // soudure : rafales irrégulières avec leur propre éclair
        const burst = Math.sin(s.time * 1.7 + x * 3) + Math.sin(s.time * 0.83 + x) > 0.35;
        if (on && burst) {
          spark(s.glows, s.bank, x, y, 0.8, s.flashes ? 0.9 + Math.random() * 0.5 : 1.1, 0xbfd8ff, s.flashes ? 0.8 : 0.5);
          for (let i = 0; i < 2; i++) if (Math.random() < s.dt * 45) s.dust.emit({ x, y, z: 0.7, vx: (Math.random() - 0.5) * 5, vy: Math.random() * 3.4, life: 0.5 + Math.random() * 0.6, size: 0.026, cell: 'streak', color: 0xffcf80, add: 1, gravity: 11, stretch: 0.11, bounce: 0.35 });
        }
        break;
      }
      case 'fireglow':
        if (on && Math.random() < s.dt * 5) s.dust.emit({ x: x + (Math.random() - 0.5) * 3 * k, y, z: 0.8, vx: (Math.random() - 0.5) * 0.6, vy: 1 + Math.random() * 1.6, life: 1.8, size: 0.028, cell: 'glow', color: 0xff9a40, add: 1, drag: 0.3 });
        break;
      case 'ladle':
        // élingues jusqu'au pont roulant, hors champ
        if (on) for (const u of [-1.35, 1.35]) s.lines.line(x + u * k, y - 0.1, z, x + u * k * 0.6, y + 12, z, 0.07, s.bank.cell.cable, 0.5, 0.45, 0.42, 1, 0);
        if (on && Math.random() < s.dt * 7) s.dust.emit({ x: x + (Math.random() - 0.5) * 1.6 * k, y: y - ART.ladle.h * k * 0.4, z: 1.3, vx: (Math.random() - 0.5) * 2, vy: 1 + Math.random() * 2, life: 0.9, size: 0.028, cell: 'streak', color: DANGER_HOT, add: 1, gravity: 5, stretch: 0.1 });
        break;
      default:
    }
    // un objet du premier plan s'efface quand une moto passe derrière lui
    if (d.layer === 1 && this.card) {
      const c = this.card;
      let want = 1;
      for (const b of s.cur.bikes) if (b.chassis.x > c.x0 - 1.4 && b.chassis.x < c.x1 + 1.4 && b.chassis.y < c.y1 + 1 && b.chassis.y > c.y0 - 1) want = 0.3;
      this.tint += (want - this.tint) * Math.min(1, s.dt * 9);
      c.alpha = this.tint;
    }
  }
  destroy(): void {
    this.rig?.destroy();
    this.card?.destroy();
    this.label?.destroy();
    this.beacon?.destroy();
  }
}

/** images utiles à un genre de décor, pour ne télécharger que celles du niveau */
export const decorArt = (k: DecorKind): string => ART_OF[k] ?? k;
export const buildDecor = (list: readonly DecorDef[], s: Stage): Actor[] =>
  // du plus lointain au plus proche : les panneaux sont translucides, l'ordre compte
  [...list].sort((a, b) => (DEPTH[b.kind] ?? 1.4) - (DEPTH[a.kind] ?? 1.4)).map((d) => new Decor(s, d));
