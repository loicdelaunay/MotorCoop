import { initPhysics, Sim } from '@shared/sim/sim';
import { decodeTrack, mk, type InputBits } from '@shared/input';
import { sanitizeLook, type PlayerLook } from '@shared/cosmetics';
import { levelById } from '@shared/levels';
import type { BikeId, LevelDef, SimEvent, WorldView } from '@shared/types';
import { AudioCore } from '../audio/core';
import { GameRenderer } from '../render';
import { builtinFace } from '../render/faces';

/**
 * Studio de tournage : rejoue de vraies parties et rend chaque image à la demande, sans temps réel.
 * Piloté par tools/film/shoot.cjs. Une prise = window.film.load(shot), puis film.frame() autant de fois que
 * d'images ; film.sound(shot) rend les bruitages de la même prise, à l'échantillon près.
 */
export interface Shot {
  level: string;
  /** pistes compressées, une par joueur */
  tracks: string[];
  bikes: BikeId[];
  looks: Partial<PlayerLook>[];
  /** premier tick filmé et durée à l'écran en secondes */
  from: number;
  seconds: number;
  /** vitesse de lecture : 0,5 = ralenti deux fois ; une courbe [seconde, vitesse][] est interpolée */
  speed?: number | [number, number][];
  follow?: number[];
  split?: 'auto' | 'never';
  caption?: { text: string; at: number; until: number; coop?: boolean };
  /** à partir de ce tick, le premier pilote fait n'importe quoi (scènes de chute) */
  cut?: { tick: number; throttle: number; lean: number; brake?: number };
}
const FPS = 60;
const $ = (id: string) => document.getElementById(id)!;
const looksOf = (s: Shot): PlayerLook[] => s.bikes.map((bike, i) => sanitizeLook({ ...s.looks[i], bike }, i as 0 | 1));
const speedAt = (s: Shot, t: number): number => {
  if (s.speed === undefined) return 1;
  if (typeof s.speed === 'number') return s.speed;
  const c = s.speed;
  if (t <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) if (t < c[i][0]) return c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * (t - c[i - 1][0])) / (c[i][0] - c[i - 1][0]);
  return c[c.length - 1][1];
};

class Take {
  readonly sim: Sim;
  private readonly tracks: ArrayLike<InputBits>[];
  prev: WorldView;
  cur: WorldView;
  private acc = 0;
  private n = 0;
  events: SimEvent[] = [];
  constructor(
    readonly shot: Shot,
    readonly level: LevelDef,
  ) {
    this.tracks = shot.tracks.map((t) => decodeTrack(t));
    this.sim = new Sim(level, shot.bikes.map((bike) => ({ bike })));
    while (this.sim.tick < shot.from) this.step();
    this.events = [];
    this.prev = this.cur = this.sim.view();
  }
  private step(): void {
    const t = this.sim.tick;
    const c = this.shot.cut;
    this.sim.step(this.tracks.map((k, i) => (c && i === 0 && t >= c.tick ? mk(c.throttle, c.lean, c.brake ?? 0) : (k[t] ?? mk(0)))));
    this.events.push(...this.sim.events);
  }
  /** avance d'une image ; renvoie l'alpha d'interpolation et le temps de jeu écoulé */
  next(): { alpha: number; dt: number } {
    const v = speedAt(this.shot, this.n++ / FPS);
    this.events = [];
    this.acc += v;
    while (this.acc >= 1) {
      this.acc -= 1;
      this.prev = this.cur;
      this.step();
      this.cur = this.sim.view();
    }
    return { alpha: this.acc, dt: v / FPS };
  }
}

await initPhysics();
let g: GameRenderer | null = null;
let take: Take | null = null;
let count = 0;

const film = {
  ready: true,
  async load(shot: Shot, lead = 50): Promise<void> {
    g ??= await GameRenderer.create($('host'), { quality: 'high' });
    const level = levelById(shot.level)!;
    take?.sim.free();
    take = new Take({ ...shot, from: Math.max(1, shot.from - lead) }, level);
    const looks = looksOf(shot);
    const faces = await Promise.all(looks.map((l) => (l.face >= 0 ? builtinFace(l.face) : Promise.resolve(null))));
    await g.setLevel(level, looks, faces);
    g.setView({ follow: [], split: 'never' });
    g.setView({ follow: shot.follow ?? shot.bikes.map((_, i) => i), split: shot.split ?? 'never', local: shot.bikes.map((_, i) => i) });
    await document.fonts.load("800 60px 'Big Shoulders Stencil'");
    // mise en route hors champ : la caméra, les particules et les lumières se posent avant la première image
    for (let i = 0; i < lead; i++) this.draw(1);
    take = Object.assign(take, { shot });
    (take as unknown as { n: number }).n = 0;
    count = 0;
    const c = $('cap');
    c.className = shot.caption?.coop ? 'vert' : '';
    c.firstElementChild!.textContent = shot.caption?.text ?? '';
  },
  quality(q: 'low' | 'medium' | 'high'): void {
    g?.setQuality(q);
  },
  draw(force?: number): void {
    if (!take || !g) return;
    if (force) {
      const s = take.shot.speed;
      take.shot.speed = force;
      const { dt } = take.next();
      take.shot.speed = s;
      g.frame(take.prev, take.cur, 0, dt);
      if (take.events.length) g.onEvents(take.events, take.cur);
      return;
    }
    const { alpha, dt } = take.next();
    g.frame(take.prev, take.cur, alpha, dt);
    if (take.events.length) g.onEvents(take.events, take.cur);
  },
  /** avance de n images en n'en dessinant que les dernières : assez pour un essai, la caméra se recale */
  skip(n: number): void {
    const drawn = Math.min(14, n);
    if (take) for (let i = 0; i < n - drawn; i++, count++) take.next();
    for (let i = 0; i < drawn; i++) this.frame();
  },
  frame(): void {
    this.draw();
    const t = count++ / FPS;
    const c = take?.shot.caption;
    const el = $('cap').firstElementChild as HTMLElement;
    if (!c) el.style.opacity = '0';
    else {
      const ease = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3;
      const inn = ease((t - c.at) / 0.32);
      const out = ease((c.until - t) / 0.22);
      el.style.opacity = String(Math.min(inn, out));
      el.style.transform = `translateX(${(1 - inn) * -5}vw) skewX(${(1 - inn) * -8}deg)`;
    }
  },
  /** État utile pour choisir les moments à filmer. */
  scan(shot: Shot, ticks: number): { tick: number; bikes: { x: number; y: number; a: number; v: number; air: number; s: string }[]; ev: string[] }[] {
    const t = new Take({ ...shot, from: 0 }, levelById(shot.level)!);
    const out = [];
    for (let i = 0; i < ticks && !t.sim.over; i++) {
      t.next();
      if (i % 15 === 0 || t.events.length)
        out.push({
          tick: t.sim.tick,
          bikes: t.cur.bikes.map((b) => ({ x: +b.chassis.x.toFixed(1), y: +b.chassis.y.toFixed(1), a: Math.round((b.chassis.a * 180) / Math.PI), v: +b.speed.toFixed(1), air: b.airTicks, s: b.status })),
          ev: t.events.map((e) => `${e.type}${e.player ?? ''}${e.value !== undefined ? `=${(+e.value).toFixed(1)}` : ''}`),
        });
    }
    t.sim.free();
    return out;
  },
  /** Bruitages de la prise en WAV (base64), sans musique. */
  async sound(shot: Shot): Promise<string> {
    const RATE = 48000;
    const pre = 0.8; // le moteur se cale avant la première image
    const x = new OfflineAudioContext(2, Math.ceil((shot.seconds + pre) * RATE), RATE);
    const core = new AudioCore(x);
    await core.ready;
    core.mix.setVolumes({ master: 1, music: 0, sfx: 1 });
    const level = levelById(shot.level)!;
    const looks = looksOf(shot);
    await core.preloadLevel(level, looks);
    core.startLevel(level, looks, shot.bikes.map((_, i) => i));
    const t = new Take({ ...shot, from: Math.max(1, shot.from - Math.round(pre * 60)) }, level);
    const lead = Math.round(pre * FPS);
    const at = (k: number): void => {
      if (k / FPS >= shot.seconds + pre - 0.02) return;
      void x.suspend(k / FPS).then(() => {
        if (k === lead) (t as unknown as { n: number }).n = 0;
        const s = t.shot.speed;
        if (k < lead) t.shot.speed = 1;
        t.next();
        t.shot.speed = s;
        core.frame(t.cur, 1 / FPS);
        if (t.events.length) core.onEvents(t.events, t.cur);
        at(k + 1);
        void x.resume();
      });
    };
    at(1);
    const b = await x.startRendering();
    t.sim.free();
    const skip = Math.round(pre * RATE);
    const n = b.length - skip;
    const pcm = new Int16Array(n * 2);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) pcm[i * 2 + c] = Math.max(-1, Math.min(1, d[i + skip])) * 32767;
    }
    let s = '';
    const u = new Uint8Array(pcm.buffer);
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
    return btoa(s);
  },
};
declare global {
  interface Window {
    film: typeof film;
  }
}
window.film = film;
