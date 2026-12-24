import { initPhysics, Sim } from '@shared/sim/sim';
import { decodeTrack, mk } from '@shared/input';
import { defaultLook } from '@shared/cosmetics';
import type { BikeId, LevelDef, WorldId, WorldView } from '@shared/types';
import { GameRenderer, type Quality } from '../render';
import { decorAt, decors, machines, matieres, quai } from './render-levels';
import { QUAI_TRACKS } from './render-tracks';

/**
 * Démo du rendu. Paramètres d'URL :
 *   level = quai | matieres | machines | decors | id de campagne ; world = docks | foundry | skyline ; weather
 *   t = ticks simulés avant la première image ; run = 1 joue en continu ; players = 1 | 2 ; q = low | medium | high
 *   x, y = place la moto 1 à cet endroit (vue fixe) ; decor = nom d'un décor à cadrer ; emote ; on = signaux forcés
 */
const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const world = (q.get('world') ?? 'docks') as WorldId;
const name = q.get('level') ?? 'quai';
// un niveau de la campagne (« docks-2 ») se charge à la demande : la démo marche même si la campagne est en chantier
const level: LevelDef = /-\d+$/.test(name) ? (await import('@shared/levels')).levelById(name)! : { quai, matieres, machines, decors }[name as 'quai'](world);
if (q.has('weather')) level.weather = q.get('weather') as LevelDef['weather'];

await initPhysics();
const players = num('players', 1);
const bikes: BikeId[] = ['mistral', (q.get('bike2') ?? 'puce') as BikeId];
const sim = new Sim(level, bikes.slice(0, players).map((bike) => ({ bike })));
const tracks = [decodeTrack(QUAI_TRACKS.mistral), decodeTrack(QUAI_TRACKS[bikes[1]])];
// late : le second pilote part n ticks après, pour écarter les motos et voir l'écran se partager
const late = num('late', 0);
const input = (p: number) => {
  const k = sim.tick - (p === 1 ? late : 0);
  if (level.id !== 'quai') return mk(q.has('gas') ? num('gas', 0) : 0, 0, q.has('gas') ? 0 : 1);
  return k < 0 ? 0 : (tracks[p][k] ?? 0);
};
let prev: WorldView = sim.view();
let cur: WorldView = prev;

const g = await GameRenderer.create(document.getElementById('host')!, { quality: (q.get('q') ?? 'high') as Quality });
const looks = [defaultLook(0), defaultLook(1)].slice(0, players);
const t0 = performance.now();
await g.setLevel(level, looks, looks.map(() => null));
const built = performance.now() - t0;
g.setView({ follow: q.get('follow') ? q.get('follow')!.split(',').map(Number) : looks.map((_, i) => i), split: (q.get('split') ?? 'auto') as 'auto' });

const at = q.has('decor') ? decorAt()[q.get('decor')!] : q.has('x') ? num('x', 0) : null;
const inner = (g as unknown as { L: { stage: { ground: { top(x: number): number } } } }).L;
const autoY = at === null ? 0 : Math.max(level.killY + 3, inner.stage.ground.top(at)) + 0.62;
/** vue d'atelier : la moto est posée où l'on veut, les machines vivent leur vie */
const stage = (v: WorldView): WorldView => {
  if (at === null) return v;
  const b = v.bikes[0];
  const dx = at - b.chassis.x;
  const dy = num('y', autoY) - b.chassis.y;
  const mv = <T extends { x: number; y: number }>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy });
  const signals = { ...v.signals };
  for (const k of (q.get('on') ?? '').split(',').filter(Boolean)) signals[k] = 1;
  const b0 = { ...b, chassis: mv(b.chassis), rear: mv(b.rear), front: mv(b.front), rider: mv(b.rider), vx: 0, vy: 0, emote: num('emote', 0), emoteT: q.has('emote') ? 60 : 0 };
  return { ...v, signals, bikes: [b0, ...v.bikes.slice(1)] };
};
const step = () => {
  prev = cur;
  sim.step(looks.map((_, i) => input(i)));
  cur = stage(sim.view());
  g.onEvents(sim.events, cur);
};
/** avance de n ticks en dessinant chaque image : les particules et la caméra se comportent comme en jeu */
const screen = (g as unknown as { renderer: { render(o: unknown): void } }).renderer;
const draw = screen.render;
const play = (n: number) => {
  for (let i = 0; i < n; i++) {
    step();
    // la carte graphique logicielle des tests est très lente : on ne dessine vraiment que la dernière image
    screen.render = i < n - 1 ? () => undefined : draw;
    g.frame(prev, cur, 1, 1 / 60);
  }
  screen.render = draw;
};
const T = num('t', 60);
const warm = Math.min(T, num('warm', 50));
for (let i = 0; i < T - warm; i++) step();
play(warm);
const info = document.getElementById('info')!;
const show = () => {
  const s = g.stats();
  info.textContent = q.has('info') ? `${level.id} · tick ${sim.tick} · ${s.fps.toFixed(0)} i/s · ${s.ms.toFixed(1)} ms · ${s.drawCalls} maillages · construit en ${built.toFixed(0)} ms` : '';
};
show();
/** épreuve de solidité : enchaîne les niveaux, y compris en se coupant la parole, puis détruit tout */
const soak = async () => {
  const seen: string[] = [];
  const nil = looks.map(() => null);
  for (const w of ['docks', 'foundry', 'skyline'] as const) {
    // le premier chargement est abandonné en route par le second
    await Promise.all([g.setLevel(quai(w), looks, nil), g.setLevel(machines(w), looks, nil)]);
    g.setGhost(looks[0]);
    await new Promise((r) => setTimeout(r, 300));
    for (const quality of ['low', 'medium', 'high'] as const) {
      g.setQuality(quality);
      g.updateGhost(prev.bikes[0], cur.bikes[0]);
      g.frame(prev, cur, 0.5, 1 / 60);
      const s = g.stats();
      seen.push(`${w}/${quality}: ${s.drawCalls} maillages, x${s.resolution}`);
    }
    g.setGhost(null);
  }
  const gl = document.querySelector('canvas')!.getContext('webgl2');
  seen.push(`erreur GL : ${gl?.getError()}`);
  g.destroy();
  seen.push(`canevas restants : ${document.querySelectorAll('canvas').length}`);
  return seen;
};
Object.assign(window, { __ready: true, __play: play, __soak: soak, __stats: () => ({ ...g.stats(), built }), __g: g });
if (q.has('run')) {
  let last = performance.now();
  let acc = 0;
  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    acc += dt * 60;
    while (acc >= 1) {
      step();
      acc--;
    }
    g.frame(prev, cur, acc, dt);
    show();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
