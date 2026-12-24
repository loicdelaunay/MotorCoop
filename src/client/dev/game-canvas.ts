import { PAINTS, type PlayerLook } from '@shared/cosmetics';
import { GEO } from '@shared/bikes';
import type { BikeView, LevelDef, WorldView } from '@shared/types';
import type { AudioLike, RendererLike } from '../game/engine';

const css = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;
interface Cam {
  x: number;
  y: number;
}

/** Rendu de secours de la démo : solides, mécanismes et motos en aplats sur un canvas 2D. */
export class CanvasRenderer implements RendererLike {
  private readonly canvas = document.createElement('canvas');
  private readonly g = this.canvas.getContext('2d')!;
  private level!: LevelDef;
  private looks: PlayerLook[] = [];
  private follow: number[] = [0];
  private cams: Cam[] = [];
  private split = false;
  private canSplit = false;
  private ghost: [BikeView, BikeView] | null = null;
  private w = 0;
  private h = 0;

  constructor(private readonly host: HTMLElement) {
    this.canvas.style.cssText = 'display:block;width:100%;height:100%';
    host.append(this.canvas);
    this.resize();
  }
  async setLevel(level: LevelDef, looks: PlayerLook[]): Promise<void> {
    this.level = level;
    this.looks = looks;
    this.cams = looks.map((_, i) => {
      const s = i === 0 ? level.spawn : (level.spawnB ?? level.spawn);
      return { x: s[0], y: s[1] };
    });
  }
  setFace(): void {}
  setQuality(q: string): void {
    this.canvas.dataset.quality = q;
  }
  onEvents(): void {}
  setView(v: { follow: number[]; split: 'auto' | 'never' }): void {
    this.follow = v.follow;
    this.canSplit = v.split === 'auto';
  }
  setGhost(): void {}
  updateGhost(prev: BikeView | null, cur: BikeView | null): void {
    this.ghost = prev && cur ? [prev, cur] : null;
  }
  resize(): void {
    const dpr = Math.min(2, devicePixelRatio);
    this.w = this.host.clientWidth;
    this.h = this.host.clientHeight;
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
  }
  destroy(): void {
    this.canvas.remove();
  }
  private scale(): number {
    return Math.min(this.h / 11, this.w / 17);
  }
  private view(player: number): { x0: number; w: number; cam: Cam } {
    // comme le vrai rendu : le pilote le plus à gauche a la moitié gauche
    if (this.split) return { x0: this.cams[player].x < this.cams[1 - player].x ? 0 : this.w / 2, w: this.w / 2, cam: this.cams[player] };
    const f = this.follow.map((i) => this.cams[i]);
    return { x0: 0, w: this.w, cam: { x: f.reduce((s, c) => s + c.x, 0) / f.length, y: f.reduce((s, c) => s + c.y, 0) / f.length } };
  }
  project(x: number, y: number, player: number): { x: number; y: number; visible: boolean } {
    const v = this.view(player);
    const k = this.scale();
    const px = v.x0 + v.w / 2 + (x - v.cam.x - 2) * k;
    const py = this.h * 0.6 - (y - v.cam.y - 0.6) * k;
    return { x: px, y: py, visible: px >= v.x0 && px <= v.x0 + v.w && py >= 0 && py <= this.h };
  }
  frame(prev: WorldView, cur: WorldView, alpha: number): void {
    const { g } = this;
    cur.bikes.forEach((b, i) => {
      const c = this.cams[i];
      const jump = Math.abs(c.x - b.chassis.x) > 12;
      c.x += (b.chassis.x + b.vx * 0.12 - c.x) * (jump ? 1 : 0.12);
      c.y += (b.chassis.y - 0.6 - c.y) * (jump ? 1 : 0.08);
    });
    this.split = this.canSplit && Math.abs(this.cams[0].x - this.cams[1].x) > 11;
    const dpr = this.canvas.width / Math.max(1, this.w);
    const views = this.split ? [0, 1] : [this.follow[0]];
    for (const v of views) {
      const { x0, w, cam } = this.view(v);
      const k = this.scale();
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.save();
      g.beginPath();
      g.rect(x0, 0, w, this.h);
      g.clip();
      const sky = g.createLinearGradient(0, 0, 0, this.h);
      sky.addColorStop(0, '#1c3541');
      sky.addColorStop(0.62, '#c98a4b');
      sky.addColorStop(0.64, '#24343b');
      sky.addColorStop(1, '#101a20');
      g.fillStyle = sky;
      g.fillRect(x0, 0, w, this.h);
      g.translate(x0 + w / 2, this.h * 0.6);
      g.scale(k, -k);
      g.translate(-cam.x - 2, -cam.y - 0.6);
      for (const s of this.level.solids) this.poly(s.pts, s.skin === 'container' ? '#7a4a36' : '#3b474d', '#8d9a9c');
      this.level.mechs.forEach((m, i) => {
        const p = cur.mechs[i].pose;
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.a);
        if (m.kind === 'mover' || m.kind === 'rotor') this.poly(m.shape, '#5b6a70', '#cfd8d4');
        else if (m.kind === 'plate') {
          g.fillStyle = cur.mechs[i].value > 0.5 ? '#5fae6b' : '#8d9a9c';
          g.fillRect(-m.w / 2, 0, m.w, 0.08);
        }
        g.restore();
      });
      this.level.checkpoints.forEach((c, i) => {
        g.fillStyle = i <= cur.teamCheckpoint ? '#5fae6b' : '#dce4e0';
        g.fillRect(c.x, c.y, 0.06, 2.6);
      });
      g.fillStyle = '#dce4e0';
      g.fillRect(this.level.finish.x, this.level.finish.y, 0.1, this.level.finish.h);
      if (this.ghost) {
        g.globalAlpha = 0.35;
        this.bike(this.ghost[0], this.ghost[1], alpha, '#dce4e0');
        g.globalAlpha = 1;
      }
      cur.bikes.forEach((b, i) => this.bike(prev.bikes[i], b, alpha, css(PAINTS[this.looks[i].paint].hex)));
      g.restore();
    }
    if (this.split) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = '#0d161b';
      g.fillRect(this.w / 2 - 2, 0, 4, this.h);
    }
  }
  private poly(pts: number[], fill: string, line: string): void {
    const { g } = this;
    g.beginPath();
    for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = 0.05;
    g.strokeStyle = line;
    g.stroke();
  }
  private bike(p: BikeView, c: BikeView, k: number, color: string): void {
    const { g } = this;
    const mix = (a: number, b: number) => (Math.abs(a - b) > 2 ? b : a + (b - a) * k);
    g.lineWidth = 0.09;
    for (const w of ['rear', 'front'] as const) {
      g.beginPath();
      g.arc(mix(p[w].x, c[w].x), mix(p[w].y, c[w].y), GEO.rearR - 0.05, 0, 7);
      g.strokeStyle = '#0d161b';
      g.stroke();
    }
    g.save();
    g.translate(mix(p.chassis.x, c.chassis.x), mix(p.chassis.y, c.chassis.y));
    g.rotate(mix(p.chassis.a, c.chassis.a));
    g.fillStyle = color;
    g.fillRect(-0.6, -0.12, 1.15, 0.34);
    g.restore();
    if (c.status === 'crashed') {
      g.fillStyle = color;
      for (const r of c.ragdoll) g.fillRect(r.x - 0.12, r.y - 0.12, 0.24, 0.24);
      return;
    }
    g.save();
    g.translate(mix(p.rider.x, c.rider.x), mix(p.rider.y, c.rider.y));
    g.rotate(mix(p.rider.a, c.rider.a));
    g.strokeStyle = '#e6dfcf';
    g.lineWidth = 0.2;
    g.beginPath();
    g.moveTo(GEO.rider.hip.x, GEO.rider.hip.y);
    g.lineTo(GEO.rider.shoulder.x, GEO.rider.shoulder.y);
    g.stroke();
    g.beginPath();
    g.arc(GEO.rider.head.x, GEO.rider.head.y, 0.17, 0, 7);
    g.fillStyle = color;
    g.fill();
    g.restore();
  }
}

/** Son muet qui note ce qu'on lui demande : la démo vérifie l'ordre des appels. */
export const silentAudio = (): AudioLike & { calls: string[] } => {
  const calls: string[] = [];
  const note = (s: string) => {
    if (calls[calls.length - 1] !== s) calls.push(s);
  };
  return {
    calls,
    unlock: async () => note('unlock'),
    setVolumes: () => note('volumes'),
    music: (x) => note(`music:${x}`),
    startLevel: () => note('start'),
    frame: () => note('frame'),
    onEvents: () => undefined,
    stopLevel: () => note('stop'),
    ui: (x) => note(`ui:${x}`),
    suspend: () => note('suspend'),
    resume: () => note('resume'),
  };
};
