import { Container, Sprite, type Texture } from 'pixi.js';
import type { BikeView, LevelDef } from '@shared/types';
import { EMOTES } from '@shared/input';
import type { Bank } from './bank';
import type { View } from './camera';
import { Quads, type Scene } from './core';
import { css, DANGER, PLAYER_COLORS, rgb, SIGNAL, type Theme } from './theme';

const INK = '#16232b';
const BONE = '#ece5d4';
type G = CanvasRenderingContext2D;

/** Pictogrammes d'émotes, dessinés dans un carré de 100 : lisibles à 40 px, sans police d'emoji. */
const ICONS: Record<(typeof EMOTES)[number], (g: G) => void> = {
  none: () => undefined,
  horn(g) {
    g.beginPath();
    g.moveTo(34, 42);
    g.lineTo(62, 22);
    g.lineTo(62, 78);
    g.lineTo(34, 58);
    g.closePath();
    g.fill();
    g.beginPath();
    g.arc(25, 50, 13, 0, 7);
    g.fill();
    g.lineWidth = 6;
    for (const r of [14, 25]) {
      g.beginPath();
      g.arc(66, 50, r, -0.75, 0.75);
      g.stroke();
    }
  },
  wait(g) {
    // main ouverte
    g.lineWidth = 11;
    for (const [x, y] of [[33, 30], [45, 19], [57, 19], [69, 27]]) {
      g.beginPath();
      g.moveTo(x, 56);
      g.lineTo(x, y);
      g.stroke();
    }
    g.beginPath();
    g.roundRect(27.5, 46, 47, 36, 15);
    g.fill();
    g.lineWidth = 11;
    g.beginPath();
    g.moveTo(35, 70);
    g.lineTo(17, 52);
    g.stroke();
  },
  go(g) {
    g.fillStyle = css(SIGNAL);
    for (const x of [16, 48]) {
      g.beginPath();
      for (const [a, b] of [[x, 18], [x + 18, 18], [x + 42, 50], [x + 18, 82], [x, 82], [x + 24, 50]]) g.lineTo(a, b);
      g.fill();
    }
  },
  help(g) {
    // bouée de sauvetage
    g.lineWidth = 20;
    g.strokeStyle = '#fff';
    g.beginPath();
    g.arc(50, 50, 28, 0, 7);
    g.stroke();
    g.strokeStyle = css(DANGER);
    for (let k = 0; k < 4; k++) {
      g.beginPath();
      g.arc(50, 50, 28, k * 1.571 + 0.4, k * 1.571 + 1.17);
      g.stroke();
    }
    g.lineWidth = 3.5;
    g.strokeStyle = INK;
    for (const r of [17.5, 38.5]) {
      g.beginPath();
      g.arc(50, 50, r, 0, 7);
      g.stroke();
    }
  },
  thanks(g) {
    g.fillStyle = css(DANGER);
    g.beginPath();
    g.moveTo(50, 83);
    g.bezierCurveTo(4, 50, 16, 16, 36, 19);
    g.quadraticCurveTo(47, 21, 50, 34);
    g.quadraticCurveTo(53, 21, 64, 19);
    g.bezierCurveTo(84, 16, 96, 50, 50, 83);
    g.fill();
  },
  oops(g) {
    face(g);
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(37, 68);
    for (let k = 1; k <= 4; k++) g.lineTo(37 + k * 6.5, k % 2 ? 61 : 68);
    g.stroke();
    for (const x of [38, 60]) {
      g.beginPath();
      g.arc(x, 46, 4.6, 0, 7);
      g.fill();
    }
    g.fillStyle = '#5fb0d8';
    g.beginPath();
    g.moveTo(80, 12);
    g.quadraticCurveTo(95, 32, 84, 38);
    g.quadraticCurveTo(70, 36, 80, 12);
    g.fill();
  },
  laugh(g) {
    face(g);
    g.lineWidth = 5.5;
    for (const x of [36, 62]) {
      g.beginPath();
      g.arc(x, 47, 7, Math.PI, 0);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(31, 56);
    g.lineTo(67, 56);
    g.quadraticCurveTo(64, 78, 49, 78);
    g.quadraticCurveTo(34, 78, 31, 56);
    g.fill();
    g.fillStyle = css(DANGER);
    g.beginPath();
    g.ellipse(49, 72, 9, 5, 0, 0, 7);
    g.fill();
  },
};
function face(g: G): void {
  g.fillStyle = '#f0c74a';
  g.beginPath();
  g.arc(49, 52, 35, 0, 7);
  g.fill();
  g.lineWidth = 4;
  g.stroke();
  g.fillStyle = INK;
}

const bubble = (bank: Bank, emote: number, player: number): Texture =>
  bank.custom(`emote:${emote}:${player}`, 176, 200, (g) => {
    const c = css(PLAYER_COLORS[player % 2]);
    g.lineJoin = g.lineCap = 'round';
    const shape = () => {
      g.beginPath();
      g.roundRect(12, 10, 152, 144, 34);
      g.moveTo(66, 150);
      g.lineTo(88, 190);
      g.lineTo(110, 150);
    };
    g.shadowColor = 'rgba(0,0,0,.45)';
    g.shadowBlur = 10;
    g.shadowOffsetY = 4;
    shape();
    g.fillStyle = c;
    g.strokeStyle = c;
    g.lineWidth = 9;
    g.stroke();
    g.shadowColor = 'transparent';
    shape();
    g.fillStyle = BONE;
    g.fill();
    g.translate(33, 27);
    g.scale(1.1, 1.1);
    g.fillStyle = g.strokeStyle = INK;
    ICONS[EMOTES[emote] ?? 'none'](g);
  });

const nameTag = (bank: Bank, name: string, player: number): Texture =>
  bank.custom(`name:${player}:${name}`, 360, 60, (g) => {
    g.font = '700 34px "Sofia Sans Semi Condensed", sans-serif';
    g.textBaseline = 'middle';
    const w = Math.min(290, g.measureText(name).width);
    const x = 180 - (w + 26) / 2;
    g.shadowColor = 'rgba(8,14,18,.95)';
    g.shadowBlur = 7;
    g.fillStyle = css(PLAYER_COLORS[player % 2]);
    g.beginPath();
    g.roundRect(x, 21, 16, 18, 4);
    g.fill();
    g.fillStyle = '#eef3f0';
    for (let k = 0; k < 2; k++) g.fillText(name, x + 26, 31, 290);
  });

const pointer = (bank: Bank, player: number): Texture =>
  bank.custom(`pointer:${player}`, 112, 112, (g) => {
    g.translate(56, 56);
    g.shadowColor = 'rgba(0,0,0,.5)';
    g.shadowBlur = 8;
    g.beginPath();
    for (const [x, y] of [[44, 0], [6, -32], [6, -13], [-34, -13], [-34, 13], [6, 13], [6, 32]]) g.lineTo(x, y);
    g.closePath();
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(12,20,25,.9)';
    g.lineWidth = 11;
    g.stroke();
    g.shadowColor = 'transparent';
    g.fillStyle = css(PLAYER_COLORS[player % 2]);
    g.fill();
  });

interface Marks {
  emote: Sprite;
  name: Sprite;
  arrow: Sprite;
  pop: number;
  last: number;
}

/** Tout ce qui se dessine à plat par-dessus une vue : pluie, voile, pseudos, émotes, flèche vers l'autre pilote. */
export class Overlay {
  readonly view = new Container();
  private readonly rain: Quads;
  private readonly veil: Quads;
  private readonly fore: Quads;
  private readonly marks: Marks[] = [];

  constructor(scene: Scene, private readonly bank: Bank, private readonly level: LevelDef, private readonly theme: Theme, names: string[]) {
    this.rain = new Quads(scene, bank.rain(), 3, false);
    this.veil = new Quads(scene, bank.mist(), 3, false);
    this.fore = new Quads(scene, bank.foreground(level.world), 3, false);
    this.view.addChild(this.veil.mesh, this.fore.mesh, this.rain.mesh);
    names.forEach((n, i) => {
      const mk = (t: Texture, ay: number) => {
        const q = new Sprite(t);
        q.anchor.set(0.5, ay);
        q.visible = false;
        this.view.addChild(q);
        return q;
      };
      this.marks.push({ name: mk(nameTag(bank, n, i), 1), arrow: mk(pointer(bank, i), 0.5), emote: mk(bubble(bank, 1, i), 0.96), pop: 0, last: 0 });
    });
  }

  /** rien au premier plan près d'une machine ou d'un danger : on doit toujours pouvoir les lire */
  private clear(x: number): boolean {
    return this.level.mechs.every((m) => {
      const [a, b] = m.kind === 'mover' ? [m.path[0][0], m.path[m.path.length - 1][0]] : m.kind === 'balance' ? [m.a[0], m.b[0]] : m.kind === 'bridge' ? [m.from[0], m.to[0]] : [m.x, m.x];
      return x < Math.min(a, b) - 13 || x > Math.max(a, b) + 13;
    });
  }
  /** arrows : opacité des flèches, 0..1 (elles attendent que l'écran soit vraiment coupé) ; viewers : pilotes que cette vue suit ; local : pilotes de cet appareil, dont le pseudo est inutile */
  update(v: View, bikes: readonly BikeView[], viewers: readonly number[], local: readonly number[], time: number, dt: number, quality: 'low' | 'medium' | 'high', arrows: number): void {
    const W = v.sw;
    const H = v.sh;
    const ui = Math.max(0.62, Math.min(1.1, H / 820));
    const w = this.level.weather ?? 'clear';
    this.rain.begin();
    if (w === 'rain' || w === 'storm') {
      const tilt = w === 'storm' ? 0.34 : 0.16;
      const c = Math.cos(tilt);
      const s = Math.sin(tilt);
      const n = quality === 'low' ? 1 : quality === 'medium' ? 2 : 3;
      for (let k = 0; k < n; k++) {
        const z = 0.55 + k * 0.5;
        const hw = (W * c + H * s) / 2 + 40;
        const hh = (W * s + H * c) / 2 + 40;
        const px = 300 * z * (H / 900 + 0.35);
        const u = (v.x * v.ppm * (0.4 + 0.45 * k)) / px + k * 0.37;
        const q = (v.y * v.ppm * (0.4 + 0.45 * k)) / px - time * (2.6 + k * 0.7) + k * 0.21;
        // les traits descendent : l'axe « hauteur » de la texture suit l'inclinaison du vent
        this.rain.sprite(W / 2, H / 2, 0, c * hw, s * hw, s * hh, -c * hh, [u - hw / px, q - hh / px, u + hw / px, q + hh / px], 0.82, 0.9, 1, (w === 'storm' ? 0.5 : 0.36) - k * 0.07, 0.25);
      }
    }
    this.rain.end();
    this.veil.begin();
    if (w === 'fog' && quality !== 'low') {
      const [r, g, b] = rgb(this.theme.haze);
      for (let k = 0; k < 2; k++) {
        const h = H * (0.62 + k * 0.2);
        const ww = h * 3;
        const u = (v.x * v.ppm * (0.75 + k * 0.4)) / ww + time * 0.014 * (k ? -1 : 1);
        this.veil.sprite(W / 2, H * (0.74 - k * 0.12), 0, W / 2, 0, 0, -h / 2, [u, 0, u + W / ww, 1], r * 1.25, g * 1.25, b * 1.25, 0.24, 0);
      }
    }
    this.veil.end();
    this.fore.begin();
    if (quality !== 'low') {
      // silhouettes floues tout près de l'objectif : elles filent plus vite que la piste et s'effacent devant une moto
      const gap = 47;
      const z = 1.5;
      const h = H * 0.84;
      const fw = h * 1.1;
      const first = Math.floor((v.x - (W / v.ppm) * 1.2) / gap);
      for (let k = first; k < first + 5; k++) {
        const at = (k + 0.5) * gap + ((((k * 7919) % 13) + 13) % 13);
        const sx = W / 2 + (at - v.x) * v.ppm * z;
        if (sx < -fw || sx > W + fw || !this.clear(at)) continue;
        let a = 0.88;
        for (const b of bikes) a = Math.min(a, 0.14 + 0.74 * Math.max(0, Math.min(1, (Math.abs(W / 2 + (b.chassis.x - v.x) * v.ppm - sx) - fw * 0.42) / (W * 0.14))));
        const y = H * 0.7 + Math.max(-0.1, Math.min(0.4, (v.y - this.level.spawn[1]) * 0.02)) * H;
        const f = k % 2 ? -1 : 1;
        this.fore.sprite(sx, y, 0, (f * fw) / 2, 0, 0, -h / 2, [0, 0, 1, 1], 1, 1, 1, a, 0);
      }
    }
    this.fore.end();

    for (let i = 0; i < this.marks.length; i++) {
      const m = this.marks[i];
      const b = bikes[i];
      if (!b) continue;
      const crashed = b.status === 'crashed' && b.ragdoll.length > 1;
      const hx = crashed ? b.ragdoll[1].x : b.chassis.x;
      const hy = crashed ? b.ragdoll[1].y + 0.35 : b.chassis.y + 1.3;
      const sx = W / 2 + (hx - v.x) * v.ppm;
      const sy = H / 2 - (hy - v.y) * v.ppm;
      const inside = sx > 6 && sx < W - 6 && sy > 0 && sy < H + 60;
      // émote : jaillit avec un léger rebond, puis s'efface
      const e = b.emoteT > 0 ? b.emote : 0;
      if (e !== m.last) {
        m.last = e;
        if (e) {
          m.emote.texture = bubble(this.bank, e, i);
          m.pop = 0;
        }
      }
      m.pop += dt;
      m.emote.visible = e > 0;
      if (e) {
        const t = Math.min(1, m.pop / 0.22);
        const over = 1 + 0.35 * Math.sin(t * Math.PI) * (1 - t) + (e === 1 || e === 7 ? 0.035 * Math.sin(time * 26) : 0);
        m.emote.scale.set(ui * 0.52 * t * over);
        m.emote.alpha = Math.min(1, b.emoteT / 14);
        m.emote.rotation = e === 7 ? 0.05 * Math.sin(time * 14) : 0;
        m.emote.position.set(Math.max(44 * ui, Math.min(W - 44 * ui, sx)), Math.max(108 * ui, Math.min(H - 8, sy - 4)));
      }
      const mine = viewers.length === 1 && viewers[0] === i;
      m.name.visible = inside && !mine && !local.includes(i) && e === 0;
      if (m.name.visible) {
        m.name.scale.set(ui * 0.52);
        m.name.alpha = 0.82;
        m.name.position.set(sx, sy - 2);
      }
      m.arrow.visible = arrows > 0.01 && !inside && !mine && b.status !== 'finished';
      if (m.arrow.visible) {
        const cx = W / 2;
        const cy = H / 2;
        const pad = 46 * ui;
        const dx = sx - cx;
        const dy = sy - cy;
        const k = Math.min((cx - pad) / Math.max(1, Math.abs(dx)), (cy - pad) / Math.max(1, Math.abs(dy)));
        m.arrow.position.set(cx + dx * k, cy + dy * k);
        m.arrow.rotation = Math.atan2(dy, dx);
        m.arrow.scale.set(ui * 0.5 * (1 + 0.07 * Math.sin(time * 5)));
        m.arrow.alpha = 0.92 * arrows;
      }
    }
  }
  destroy(): void {
    this.rain.destroy();
    this.veil.destroy();
    this.fore.destroy();
    this.view.destroy({ children: true });
  }
}

/** Dernière passe, sur l'écran entier : vignettage, étalonnage léger, trait de séparation. */
export class Finishing {
  readonly view = new Container();
  private readonly vig: Quads;
  private readonly grade: Quads;
  private readonly bar: Quads;
  constructor(scene: Scene, private readonly bank: Bank, theme: Theme) {
    const v = bank.custom('vignette', 256, 256, (g) => {
      const q = g.createRadialGradient(128, 120, 62, 128, 128, 182);
      for (const [t, a] of [[0, 0], [0.45, 0.06], [0.75, 0.3], [1, 0.72]]) q.addColorStop(t, `rgba(4,8,12,${a})`);
      g.fillStyle = q;
      g.fillRect(0, 0, 256, 256);
    });
    const k = bank.custom(`grade:${theme.gradeTop}`, 4, 256, (g) => {
      const q = g.createLinearGradient(0, 0, 0, 256);
      q.addColorStop(0, css(theme.gradeTop));
      q.addColorStop(0.5, css(theme.gradeTop, 0));
      q.addColorStop(0.62, css(theme.gradeBottom, 0));
      q.addColorStop(1, css(theme.gradeBottom));
      g.fillStyle = q;
      g.fillRect(0, 0, 4, 256);
    });
    this.vig = new Quads(scene, v, 3, false);
    this.grade = new Quads(scene, k, 1, false);
    this.bar = new Quads(scene, bank.fx, 3, false);
    this.view.addChild(this.grade.mesh, this.vig.mesh, this.bar.mesh);
  }
  update(W: number, H: number, split: number, flash: number, grade: boolean): void {
    const full: [number, number, number, number] = [0, 0, 1, 1];
    this.grade.begin();
    if (grade) this.grade.sprite(W / 2, H / 2, 0, W / 2, 0, 0, -H / 2, full, 1, 1, 1, 0.8, 1);
    this.grade.end();
    this.vig.begin();
    if (split > 0) for (const x of [W / 4, (W * 3) / 4]) this.vig.sprite(x, H / 2, 0, W / 4, 0, 0, -H / 2, full, 1, 1, 1, split * 0.8, 0);
    if (split < 1) this.vig.sprite(W / 2, H / 2, 0, W / 2, 0, 0, -H / 2, full, 1, 1, 1, 1 - split, 0);
    this.vig.end();
    this.bar.begin();
    const c = this.bank.cell.white;
    if (flash > 0.02) this.bar.sprite(W / 2, H / 2, 0, W / 2, 0, 0, H / 2, c, 0.8, 0.88, 1, flash * 0.16, 1);
    if (split > 0) {
      const a = Math.min(1, split * 3);
      const h = H * Math.min(1, split * 2.2);
      this.bar.sprite(W / 2, H / 2, 0, 3.5, 0, 0, h / 2, c, 0.055, 0.09, 0.11, a, 0);
      this.bar.sprite(W / 2, H / 2, 0, 0.75, 0, 0, h / 2, c, 0.86, 0.89, 0.88, a * 0.8, 0);
    }
    this.bar.end();
  }
  destroy(): void {
    this.vig.destroy();
    this.grade.destroy();
    this.bar.destroy();
    this.view.destroy();
  }
}
