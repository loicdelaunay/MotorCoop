/**
 * Banc d'essai du dessin des motos, avec de vraies vues de la simulation.
 * ?view=poses (défaut) | looks | corps | heads | gestes | zoom | live | garage ; &bike= &look={json} &scale=
 * &debug superpose le gabarit physique, &dessin force les dessins de secours, &nu retire le pilote
 */
import { Application, Container, Graphics, Text } from 'pixi.js';
import { BIKE_IDS, GEO } from '@shared/bikes';
import { ACCESSORIES, DECALS, defaultLook, EXHAUSTS, HELMETS, WHEELS, type PlayerLook } from '@shared/cosmetics';
import { mk } from '@shared/input';
import { COUNTDOWN_TICKS, initPhysics, Sim } from '@shared/sim/sim';
import { drawnRider } from '@shared/riderpose';
import type { BikeId, BikeView, LevelDef } from '@shared/types';
import { BikeSprite } from '../render/bike';
import type { Mood } from '../render/bike/head';
import { Showroom } from '../render/showroom';

const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'poses';
const extra = JSON.parse(q.get('look') ?? '{}') as Partial<PlayerLook>;

const level: LevelDef = {
  id: 't', world: 'docks', index: 1, kind: 'race', name: { fr: '', en: '' }, hint: { fr: '', en: '' }, spawn: [0, 0],
  solids: [{ pts: [-30, 0, 24, 0, 28, 0.5, 32, 1.8, 33.5, 2.5, 33.51, -4, 80, -4, 80, 30, 81, 30, 81, -20, -30, -20], skin: 'concrete' }],
  mechs: [], props: [], checkpoints: [], finish: { x: 9999, y: 0, w: 1, h: 1 }, killY: -50, kills: [], decor: [],
  medals: { gold: 1, silver: 2, bronze: 3 }, bounds: { x0: 0, x1: 1, y0: 0, y1: 1 },
};
type Script = { name: string; input: (t: number, b: BikeView) => number; stop: (b: BikeView, t: number) => boolean };
/** enfoncement moyen des deux suspensions (m) */
const sag = (b: BikeView): number => {
  const c = Math.cos(b.chassis.a), s = Math.sin(b.chassis.a);
  const y = (p: { x: number; y: number }) => -(p.x - b.chassis.x) * s + (p.y - b.chassis.y) * c;
  return (y(b.rear) + y(b.front)) / 2 - GEO.rear.y;
};
const SCRIPTS: Record<string, Script> = {
  repos: { name: 'repos', input: () => mk(0), stop: (_, t) => t > 50 },
  avant: { name: 'penché avant', input: () => mk(0.55, 1), stop: (_, t) => t > 75 },
  arriere: { name: 'penché arrière', input: (t) => mk(t < 70 ? 0.4 : 0.1, t < 40 ? 0 : -1), stop: (_, t) => t > 80 },
  cabre: { name: 'cabré', input: (t) => mk(1, t < 25 ? 0 : -1), stop: (b) => b.chassis.a > 0.62 || b.status === 'crashed' },
  vitesse: { name: 'à fond', input: () => mk(1, 0.35), stop: (b) => b.chassis.x > 23 },
  saut: { name: 'en l’air', input: (_, b) => mk(b.airTicks > 0 ? 0 : 1, b.airTicks > 4 ? -0.4 : 0.4), stop: (b) => b.airTicks > 46 },
  reception: { name: 'réception', input: (_, b) => mk(b.airTicks > 0 ? 0 : 1, b.airTicks > 4 ? 0 : 0.4), stop: (b, t) => t > 150 && b.airTicks === 0 && b.chassis.x > 34 },
  compression: { name: 'compression', input: (_, b) => mk(b.airTicks > 0 ? 0 : 1, b.airTicks > 4 ? -0.1 : 0.4), stop: (b, t) => t > 150 && b.chassis.x > 34 && b.airTicks === 0 && sag(b) > 0.07 },
  chute: { name: 'chute', input: (t) => mk(1, t < 30 ? 0.2 : -1), stop: (b) => b.status === 'crashed' && b.crashT > 26 },
};
/** Joue le scénario jusqu'à l'instant voulu ; les tissus et ressorts vivent donc toute l'action. */
function play(bike: BikeId, sc: Script): BikeView[] {
  const sim = new Sim(level, [{ bike }]);
  for (let i = 0; i < COUNTDOWN_TICKS; i++) sim.step([mk(0)]);
  const out: BikeView[] = [];
  for (let t = 0; t < 400; t++) {
    const b = sim.view().bikes[0];
    out.push(b);
    if (sc.stop(b, t)) break;
    sim.step([sc.input(t, b)]);
  }
  sim.free();
  return out;
}

const looks: Partial<PlayerLook>[] = [
  { paint: 0, accent: 5, suit: 0, suitAccent: 5, decal: 'stripe', helmet: 'open', accessory: 'scarf', face: 0 },
  { paint: 1, accent: 4, suit: 1, suitAccent: 4, decal: 'number', number: 42, helmet: 'cross', accessory: 'cape', face: 1, wheels: 'mags', exhaust: 'twin' },
  { paint: 2, accent: 4, suit: 5, suitAccent: 2, decal: 'flames', helmet: 'hardhat', accessory: 'backpack', face: 2, wheels: 'rusty', exhaust: 'stack' },
];
const make = (over: Partial<PlayerLook>): PlayerLook => ({ ...defaultLook(0), ...over, ...extra });

const app = new Application();
async function start(w: number, h: number): Promise<void> {
  await app.init({ width: w, height: h, background: 0x2a3b45, antialias: true, preference: 'webgl' });
  document.body.append(app.canvas);
}
const text = (s: string, x: number, y: number) => {
  const t = new Text({ text: s, style: { fontFamily: 'Sofia Sans Semi Condensed', fontSize: 15, fill: 0xdce4e0 } });
  t.position.set(x, y);
  app.stage.addChild(t);
};
/** Case centrée sur la moto ; renvoie le conteneur « monde » (y vers le haut). */
function cell(cx: number, cy: number, scale: number, b: BikeView): Container {
  const c = new Container();
  c.scale.set(scale, -scale);
  c.position.set(cx - b.chassis.x * scale, cy + b.chassis.y * scale);
  app.stage.addChild(c);
  return c;
}
/** La moto seule : pilote « tombé » très loin, comme pour les photos des menus. */
const alone = (b: BikeView): BikeView => ({ ...b, status: 'crashed', ragdoll: Array.from({ length: 6 }, () => ({ x: b.chassis.x + 90, y: 0, a: 0 })) });
async function posed(look: PlayerLook, frames: BikeView[], cx: number, cy: number, scale: number, o: { mood?: Mood; ppm?: number; ghost?: boolean; debug?: boolean } = {}): Promise<BikeSprite> {
  const s = await BikeSprite.create(look, null, { ppm: o.ppm });
  if (q.has('nu')) frames = frames.map(alone);
  const last = frames[frames.length - 1];
  const c = cell(cx, cy, scale, last);
  const g = new Graphics();
  c.addChild(g, s.view);
  if (o.mood) s.setMood(o.mood);
  if (o.ghost) s.setGhost(true);
  frames.forEach((b, i) => s.update(b, 1 / 60, i));
  if (last.airTicks === 0 && last.status !== 'crashed') g.rect(last.chassis.x - 1.4, Math.min(last.rear.y, last.front.y) - 0.335 - 0.03, 2.8, 0.03).fill(0x16232b);
  if (o.debug) {
    // gabarit physique : roues, tête, buste
    const d = new Graphics();
    d.circle(last.rear.x, last.rear.y, 0.335).circle(last.front.x, last.front.y, 0.335).stroke({ width: 0.008, color: 0xff40ff });
    if (last.status !== 'crashed') {
      const { x, y, a } = last.rider;
      const p = (lx: number, ly: number): [number, number] => [x + lx * Math.cos(a) - ly * Math.sin(a), y + lx * Math.sin(a) + ly * Math.cos(a)];
      d.circle(...p(0.2, 1.24), 0.16).stroke({ width: 0.008, color: 0x40ffff });
      d.moveTo(...p(-0.2, 0.5)).lineTo(...p(0.08, 0.98)).stroke({ width: 0.008, color: 0x40ffff });
      // pose de drawnRider : tête et buste tels que la simulation peut les poser
      const r = drawnRider(a - last.chassis.a);
      d.circle(...p(r.head.x, r.head.y), 0.16).stroke({ width: 0.008, color: 0x60ff60 });
      d.moveTo(...p(r.hip.x, r.hip.y)).lineTo(...p(r.shoulder.x, r.shoulder.y)).stroke({ width: 0.012, color: 0x60ff60 });
      // poignée et repose-pied de GEO
      const g = (gx: number, gy: number): [number, number] => [last.chassis.x + gx * Math.cos(last.chassis.a) - gy * Math.sin(last.chassis.a), last.chassis.y + gx * Math.sin(last.chassis.a) + gy * Math.cos(last.chassis.a)];
      for (const q of [GEO.bars, GEO.pegs]) d.circle(...g(q.x, q.y), 0.018).fill(0x60ff60);
    } else for (const r of last.ragdoll) d.circle(r.x, r.y, 0.03).fill(0x40ffff);
    c.addChild(d);
  }
  return s;
}

document.title = 'chargement';
await initPhysics();
if (view === 'poses') {
  const names = (q.get('poses') ?? Object.keys(SCRIPTS).join(',')).split(',');
  const cols = +(q.get('cols') ?? 4), scale = +(q.get('scale') ?? 190);
  const bikes = q.get('bike') ? [q.get('bike') as BikeId] : BIKE_IDS;
  const cw = scale * 2.35, ch = scale * 2.3;
  const rows = Math.ceil(names.length / cols);
  await start(cols * cw, rows * ch * bikes.length);
  for (const [bi, bike] of bikes.entries())
    for (const [i, n] of names.entries()) {
      const x = (i % cols) * cw, y = (Math.floor(i / cols) + bi * rows) * ch;
      await posed(make({ ...looks[BIKE_IDS.indexOf(bike)], bike }), play(bike, SCRIPTS[n]), x + cw / 2, y + ch * 0.66, scale, { debug: q.has('debug'), ghost: q.has('ghost') });
      text(`${bike} · ${SCRIPTS[n].name}`, x + 8, y + 6);
    }
} else if (view === 'looks') {
  // une ligne par famille d'options
  const scale = +(q.get('scale') ?? 150);
  const bike = (q.get('bike') ?? 'mistral') as BikeId;
  const sets: [string, Partial<PlayerLook>][] = [
    ...EXHAUSTS.map((exhaust) => [exhaust, { exhaust }] as [string, Partial<PlayerLook>]),
    ...WHEELS.map((wheels) => [wheels, { wheels }] as [string, Partial<PlayerLook>]),
    ...DECALS.map((decal) => [decal, { decal, paint: 1, accent: 0 }] as [string, Partial<PlayerLook>]),
    ...ACCESSORIES.map((accessory) => [accessory, { accessory }] as [string, Partial<PlayerLook>]),
  ];
  const cols = 6, cw = scale * 2.3, ch = scale * 2.3;
  await start(cols * cw, Math.ceil(sets.length / cols) * ch);
  const frames = play(bike, SCRIPTS[q.get('pose') ?? 'vitesse']);
  for (const [i, [n, o]] of sets.entries()) {
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    await posed(make({ bike, ...o }), frames, x + cw / 2, y + ch * 0.66, scale);
    text(n, x + 8, y + 6);
  }
} else if (view === 'corps') {
  // les trois motos nues : une colonne par décalcomanie, puis par pot
  const scale = +(q.get('scale') ?? 230);
  const sets = q.get('liste') === 'pots' ? EXHAUSTS.map((exhaust) => ({ exhaust })) : DECALS.map((decal) => ({ decal }));
  const colors: Partial<PlayerLook>[] = [{ paint: 0, accent: 5 }, { paint: 1, accent: 4 }, { paint: 2, accent: 4 }];
  const cw = scale * 2.15, ch = scale * 1.6;
  await start(sets.length * cw, 3 * ch);
  for (const [r, bike] of BIKE_IDS.entries())
    for (const [i, o] of sets.entries()) await posed(make({ bike, ...colors[r], number: 42, ...o }), play(bike, SCRIPTS.repos).map(alone), i * cw + cw / 2, r * ch + ch * 0.58, scale);
} else if (view === 'heads') {
  const scale = +(q.get('scale') ?? 420);
  const moods: Mood[] = ['neutral', 'effort', 'scream'];
  const cw = scale * 0.92, ch = scale * 0.86;
  const only = q.has('casques');
  await start((only ? 5 : 6) * cw, (only ? 3 : 6) * ch);
  const frames = play('mistral', SCRIPTS.repos);
  const put = async (o: Partial<PlayerLook>, col: number, row: number, mood: Mood) => {
    // seule la tête intéresse : la case la centre et le reste est masqué
    const s = await posed(make(o), frames, col * cw + cw * 0.28, row * ch + ch * 0.5 + 1.23 * scale, scale, { mood, ppm: 480 });
    const mask = new Graphics().rect(col * cw + 2, row * ch + 2, cw - 4, ch - 4).fill(0xffffff);
    app.stage.addChild(mask);
    s.view.parent!.mask = mask;
  };
  if (!only) for (let f = 0; f < 6; f++) for (const [r, m] of moods.entries()) await put({ face: f, helmet: 'open', suit: f, suitAccent: (f + 4) % 10 }, f, r, m);
  for (const [i, helmet] of HELMETS.entries()) for (const [r, m] of moods.entries()) await put({ face: (i + 1) % 6, helmet, suit: [0, 1, 0, 6, 8][i], suitAccent: [5, 4, 2, 0, 0][i] }, i, only ? r : r + 3, m);
} else if (view === 'gestes') {
  // émotes 1 à 7, arrivée, rupteur, freinage : la moto est à l'arrêt et on force les champs concernés
  const scale = 200, cw = 470, ch = 460;
  await start(5 * cw, 2 * ch);
  const base = play('mistral', SCRIPTS.repos);
  const last = base[base.length - 1];
  const cases: [string, Partial<BikeView>][] = [
    ...['klaxon', 'attends', 'vas-y', 'à l’aide', 'merci', 'oups', 'rire'].map((n, i) => [n, { emote: i + 1, emoteT: 60 }] as [string, Partial<BikeView>]),
    ['arrivée', { status: 'finished' }],
    ['rupteur', { throttle: 1, rearSpin: 56 }],
    ['frein', { brake: 1 }],
  ];
  for (const [i, [n, o]] of cases.entries()) {
    const x = (i % 5) * cw, y = Math.floor(i / 5) * ch;
    const held = Array.from({ length: i === 0 ? 8 : 48 + (i === 8 ? +(q.get('n') ?? 0) : 0) }, () => ({ ...last, ...o }));
    await posed(make({ ...looks[i % 3], bike: 'mistral', accessory: i === 0 ? 'duck' : 'none', exhaust: 'stock' }), [...base, ...held], x + cw / 2, y + ch * 0.7, scale);
    text(n, x + 8, y + 6);
  }
} else if (view === 'zoom') {
  const scale = +(q.get('scale') ?? 520);
  const w = +(q.get('w') ?? 1300), h = +(q.get('h') ?? 1150);
  await start(w, h);
  await posed(make({ bike: (q.get('bike') ?? 'mistral') as BikeId }), play((q.get('bike') ?? 'mistral') as BikeId, SCRIPTS[q.get('pose') ?? 'repos']), w / 2 + +(q.get('dx') ?? 0), h * 0.62 + +(q.get('dy') ?? 0), scale, { ppm: 600, debug: q.has('debug') });
} else if (view === 'live') {
  // boucle continue : sert à juger le mouvement et à chronométrer update()
  const scale = 150;
  await start(1500, 620);
  const runs = await Promise.all(BIKE_IDS.map(async (bike, i) => {
    const s = await BikeSprite.create(make({ ...looks[i], bike }), null);
    const c = new Container();
    c.addChild(s.view);
    c.scale.set(scale, -scale);
    app.stage.addChild(c);
    return { s, c, frames: play(bike, SCRIPTS[['chute', 'saut', 'cabre'][i]]), i };
  }));
  let n = 0;
  let spent = 0;
  app.ticker.add((tk) => {
    n++;
    for (const r of runs) {
      const b = r.frames[n % r.frames.length];
      r.c.position.set(250 + r.i * 500 - b.chassis.x * scale, 400 + b.chassis.y * scale);
      const t0 = performance.now();
      r.s.update(b, Math.min(0.05, tk.deltaMS / 1000), n);
      spent += performance.now() - t0;
    }
    if (n === 240) console.log(`update() ms par moto : ${(spent / n / 3).toFixed(3)}`);
  });
} else if (view === 'garage') {
  document.body.style.background = 'linear-gradient(#4b4238, #1a1f24 70%)';
  const big = document.createElement('div'), small = document.createElement('div');
  big.style.cssText = 'width:1100px;height:760px;display:inline-block;vertical-align:bottom';
  small.style.cssText = 'width:300px;height:220px;display:inline-block;vertical-align:bottom;outline:1px solid #fff3';
  document.body.append(big, small);
  const look = make({ bike: (q.get('bike') ?? 'mistral') as BikeId, ...looks[+(q.get('n') ?? 0)] });
  const a = await Showroom.create(big, look, null), b = await Showroom.create(small, look, null);
  Object.assign(window, { a, b, make });
}
document.title = 'ok';
