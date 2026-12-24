/**
 * Banc sonore : tout écouter à la main (page), ou tout rendre dans un fichier (window.bench, pour les mesures).
 */
import { BIKE_IDS } from '@shared/bikes';
import { defaultLook, EXHAUSTS, type ExhaustId, type PlayerLook } from '@shared/cosmetics';
import { decodeTrack, mk } from '@shared/input';
import { levelById } from '@shared/levels';
import { initPhysics, Sim } from '@shared/sim/sim';
import type { BikeId, BikeView, LevelDef, SimEvent, WorldId, WorldView } from '@shared/types';
import { AudioCore } from '../audio/core';
import { findLoop, type JingleId, type TrackId } from '../audio/music';
import { LoopVoice } from '../audio/loop-voice';
import { engineProfile } from '../audio/profiles';
import { SHOTS, type ShotId } from '../audio/shots';
import { SONG_IDS } from '../audio/songs';
import { LOOPS, type LoopId } from '../audio/textures';
import { setLang } from '../i18n';
import { autopilot, testLevel } from './audio-scene';

// la page vit dans dev/, les fichiers du jeu sont résolus depuis la racine
document.head.append(Object.assign(document.createElement('base'), { href: '../' }));

const looks: [PlayerLook, PlayerLook] = [defaultLook(0), { ...defaultLook(1), bike: 'puce' }];
let weather: LevelDef['weather'] = 'storm';
let world: WorldId = 'docks';

// ───────────────────────── page ─────────────────────────
const app = document.getElementById('app')!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, kids: (Node | string)[] = []): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  Object.assign(n, props);
  n.append(...kids);
  return n;
};
const button = (text: string, run: (b: HTMLButtonElement) => void, className = '') => {
  const b = el('button', { type: 'button', textContent: text, className });
  b.onclick = () => run(b);
  return b;
};
const row = (...kids: Node[]) => el('div', { className: 'row' }, kids);
const section = (title: string, kids: Node[], wide = false) => el('section', { className: wide ? 'wide' : '' }, [el('h2', { textContent: title }), ...kids]);
const slider = (name: string, min: number, max: number, value: number, set: (v: number) => void, show = (v: number) => v.toFixed(2)) => {
  const out = el('output', { textContent: show(value) });
  const input = el('input', { type: 'range', min: String(min), max: String(max), step: String((max - min) / 200), value: String(value) });
  input.oninput = () => {
    out.textContent = show(Number(input.value));
    set(Number(input.value));
  };
  return el('label', {}, [name, input, out]);
};
const select = <T extends string>(values: readonly T[], value: T, set: (v: T) => void) => {
  const s = el('select', {}, values.map((v) => el('option', { value: v, textContent: v, selected: v === value })));
  s.onchange = () => set(s.value as T);
  return s;
};

let ctx: AudioContext | null = null;
let core: AudioCore | null = null;
let analyser: AnalyserNode | null = null;
const volumes = { master: 0.8, music: 0.6, sfx: 0.9 };
async function open(): Promise<AudioCore> {
  if (core) return core;
  ctx = new AudioContext();
  core = new AudioCore(ctx);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 4096;
  // l'analyseur écoute les bus, à côté du trajet normal
  for (const n of [core.mix.engines, core.mix.sfx, core.mix.ambience, core.mix.music]) n.connect(analyser);
  core.mix.setVolumes(volumes);
  await core.ready;
  return core;
}

/** Moto immobile sur un banc : on règle la roue et les gaz à la main. */
const bench = { throttle: 0, speed: 0, air: false, slip: 0, skin: 'concrete' as BikeView['rearGround'], on: false };
const pose = { x: 0, y: 0, a: 0 };
const benchView = (): BikeView => ({
  status: 'riding', chassis: pose, rear: pose, front: pose, rider: pose, ragdoll: [], vx: bench.speed, vy: 0, speed: bench.speed, rearSpin: bench.speed / 0.335,
  throttle: bench.throttle, brake: 0, lean: 0, rearGround: bench.air ? null : bench.skin, frontGround: bench.air ? null : bench.skin, slip: bench.slip, emote: 0, emoteT: 0,
  checkpoint: 0, faults: 0, finishTick: -1, solid: true, crashT: 0, airTicks: bench.air ? 40 : 0,
});

let sim: Sim | null = null;
let clock = 0;
const keys = new Set<string>();
window.addEventListener('keydown', (e) => keys.add(e.code));
window.addEventListener('keyup', (e) => keys.delete(e.code));

function build(): void {
  const start = button('Activer le son', async (b) => {
    await open();
    b.textContent = 'Son actif';
  }, 'big');
  const scope = el('canvas', { width: 1200, height: 200 });
  const track = el('canvas', { width: 1200, height: 150 });

  const loopsOn = new Map<LoopId, LoopVoice>();
  let loopRate = 1;
  const loopButtons = (Object.keys(LOOPS) as LoopId[]).map((id) =>
    button(id, async (b) => {
      const c = await open();
      const v = loopsOn.get(id);
      if (v) {
        v.dispose();
        loopsOn.delete(id);
      } else {
        await c.bank.load(`loop/${id}`);
        loopsOn.set(id, new LoopVoice(c.mix, id, c.mix.sfx));
      }
      b.setAttribute('aria-pressed', String(loopsOn.has(id)));
    }),
  );

  const startBench = async (level: LevelDef, on: boolean) => {
    const c = await open();
    sim?.free();
    sim = null;
    bench.on = false;
    c.stopLevel();
    if (!on) return;
    await c.preloadLevel(level, looks);
    return c;
  };

  app.append(
    el('header', {}, [el('h1', { textContent: 'Banc sonore' }), row(start)]),
    section('Ce qu’on entend', [scope, track], true),
    section('Volumes', [
      slider('Général', 0, 1, volumes.master, (v) => core?.mix.setVolumes(Object.assign(volumes, { master: v }))),
      slider('Musique', 0, 1, volumes.music, (v) => core?.mix.setVolumes(Object.assign(volumes, { music: v }))),
      slider('Bruitages', 0, 1, volumes.sfx, (v) => core?.mix.setVolumes(Object.assign(volumes, { sfx: v }))),
      row(
        button('Pause', async (b) => {
          const on = b.getAttribute('aria-pressed') !== 'true';
          (await open()).setPaused(on);
          b.setAttribute('aria-pressed', String(on));
        }),
      ),
    ]),
    section('Musique', [
      row(...SONG_IDS.map((id) => button(id, async () => (await open()).play(id))), button('Silence', () => core?.play(null))),
      row(...(['victory', 'defeat'] as JingleId[]).map((id) => button(id, async () => (await open()).jingle(id)))),
    ]),
    section('Moteur au banc', [
      row(
        select(BIKE_IDS, looks[0].bike, (v: BikeId) => (looks[0] = { ...looks[0], bike: v })),
        select(EXHAUSTS, looks[0].exhaust, (v: ExhaustId) => (looks[0] = { ...looks[0], exhaust: v })),
        button('Démarrer', async () => {
          const l = { ...testLevel(world, 'clear'), mechs: [], props: [] };
          const c = await startBench(l, true);
          c?.startLevel(l, [looks[0]], [0]);
          bench.on = true;
        }),
        button('Couper', () => void startBench(testLevel(world, weather), false)),
        button('Essai garage', async () => (await open()).rev(looks[0])),
      ),
      slider('Gaz', 0, 1, 0, (v) => (bench.throttle = v)),
      slider('Vitesse (m/s)', 0, 21, 0, (v) => (bench.speed = v), (v) => v.toFixed(1)),
      slider('Glisse (m/s)', 0, 9, 0, (v) => (bench.slip = v), (v) => v.toFixed(1)),
      row(
        select(['concrete', 'container', 'wood', 'grate', 'dirt', 'wet'] as const, 'concrete', (v) => (bench.skin = v)),
        button('En l’air', (b) => b.setAttribute('aria-pressed', String((bench.air = !bench.air)))),
      ),
    ]),
    section('Course simulée', [
      row(
        select(['docks', 'foundry', 'skyline'] as const, world, (v) => (world = v)),
        select(['clear', 'rain', 'storm', 'embers', 'fog'] as const, 'storm', (v) => (weather = v)),
        button('Lancer', async () => {
          const l = testLevel(world, weather);
          const c = await startBench(l, true);
          await initPhysics();
          sim = new Sim(l, looks.map((x) => ({ bike: x.bike })));
          clock = 0;
          c?.startLevel(l, looks, [0]);
        }),
      ),
      el('p', { textContent: 'Flèches pour piloter la première moto. Sans rien toucher, elle roule seule.' }),
    ]),
    section('Langue des voix', [row(...(['fr', 'en'] as const).map((l) => button(l, () => setLang(l)))), el('p', { textContent: 'Les émotes parlées suivent la langue du jeu.' })]),
    section('Bruitages', [row(...(Object.keys(SHOTS) as ShotId[]).map((id) => button(id, async () => (await open()).mix.play(id, { ui: id.startsWith('ui.') }))))], true),
    section('Boucles', [slider('Vitesse', 0.2, 3, 1, (v) => (loopRate = v)), row(...loopButtons)], true),
  );

  const g = scope.getContext('2d')!;
  const tg = track.getContext('2d')!;
  let last = performance.now();
  const bins = new Uint8Array(2048);
  const wave = new Uint8Array(2048);
  const draw = (now: number) => {
    requestAnimationFrame(draw);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    for (const v of loopsOn.values()) v.set(1, loopRate);
    let view: WorldView | null = null;
    if (core && bench.on) {
      view = { tick: Math.round(now * 0.06), countdown: 0, bikes: [benchView()], mechs: [], props: [], signals: {}, teamCheckpoint: 0, over: false };
      core.frame(view, dt);
    } else if (core && sim) {
      clock += dt;
      const events: SimEvent[] = [];
      while (clock >= 1 / 60) {
        clock -= 1 / 60;
        const v = sim.view();
        const manual = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].some((k) => keys.has(k));
        const p0 = manual ? mk(keys.has('ArrowUp') ? 1 : 0, (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0), keys.has('ArrowDown') ? 1 : 0) : autopilot(v, 0);
        sim.step([p0, autopilot(v, 1)]);
        events.push(...sim.events);
      }
      view = sim.view();
      core.onEvents(events, view);
      core.frame(view, dt);
    }
    g.clearRect(0, 0, 1200, 200);
    if (analyser) {
      analyser.getByteFrequencyData(bins);
      analyser.getByteTimeDomainData(wave);
      g.fillStyle = '#5fae6b';
      for (let x = 0; x < 1200; x += 4) {
        const f = 30 * Math.pow(600, x / 1200);
        const v = bins[Math.min(2047, Math.round((f * 4096) / analyser.context.sampleRate))] / 255;
        g.fillRect(x, 200 - v * 140, 3, v * 140);
      }
      g.strokeStyle = '#dce4e0';
      g.beginPath();
      for (let i = 0; i < 1200; i++) g.lineTo(i, 30 + ((wave[i] - 128) / 128) * 28);
      g.stroke();
    }
    tg.clearRect(0, 0, 1200, 150);
    if (view && sim) {
      const lines = sim.debugLines();
      const cx = view.bikes[0].chassis.x;
      tg.strokeStyle = '#7d949b';
      tg.beginPath();
      for (let i = 0; i < lines.length; i += 4) {
        tg.moveTo(600 + (lines[i] - cx) * 14, 110 - lines[i + 1] * 14);
        tg.lineTo(600 + (lines[i + 2] - cx) * 14, 110 - lines[i + 3] * 14);
      }
      tg.stroke();
    }
  };
  requestAnimationFrame(draw);
}
build();

// ───────────────────────── mesures hors ligne ─────────────────────────
interface SceneOpts {
  seconds: number;
  bikes: BikeId[];
  exhausts?: ExhaustId[];
  local: number[];
  world?: WorldId;
  weather?: LevelDef['weather'];
  volumes?: { master: number; music: number; sfx: number };
  music?: TrackId | null;
  /** gaz ouverts en permanence, motos collées : le pire cas pour le niveau */
  flat?: boolean;
  /** simule un navigateur sans AudioWorklet */
  noWorklet?: boolean;
  /** rejoue une preuve du bot sur un vrai niveau, à la place de la piste d'essai */
  replay?: { level: string; tracks: string[] };
}
const pack = (b: AudioBuffer): { sr: number; data: string[] } => ({
  sr: b.sampleRate,
  data: Array.from({ length: b.numberOfChannels }, (_, i) => {
    // base64 : bien plus rapide à faire sortir de la page qu'un tableau JSON
    const u = new Uint8Array(b.getChannelData(i).slice().buffer);
    let s = '';
    for (let k = 0; k < u.length; k += 32768) s += String.fromCharCode(...u.subarray(k, k + 32768));
    return btoa(s);
  }),
});

async function offline(seconds: number, setup: (c: AudioCore, x: OfflineAudioContext) => Promise<((t: number, k: number) => unknown) | void>, noWorklet = false) {
  const x = new OfflineAudioContext(2, Math.ceil(seconds * 48000), 48000);
  if (noWorklet) Object.defineProperty(x, 'audioWorklet', { value: undefined });
  const c = new AudioCore(x);
  await c.ready;
  const step = await setup(c, x);
  if (step) {
    const at = (k: number) => {
      const t = k / 60;
      if (t >= seconds - 0.02) return;
      void x.suspend(t).then(async () => {
        // le temps hors ligne est arrêté : on peut attendre un décodage sans décaler le rendu
        await step(t, k);
        at(k + 1);
        void x.resume();
      });
    };
    at(1);
  }
  const t0 = performance.now();
  const b = await x.startRendering();
  const cpu = (performance.now() - t0) / 1000 / seconds;
  return { ...pack(b), cpu };
}

const harness = {
  /** une partie entière, avec la vraie simulation */
  async scene(o: SceneOpts) {
    await initPhysics();
    const level = (o.replay && levelById(o.replay.level)) ?? testLevel(o.world ?? 'docks', o.weather ?? 'clear');
    const tape = o.replay?.tracks.map((t) => decodeTrack(t));
    const l = o.bikes.map((bike, i) => ({ ...defaultLook(i === 0 ? 0 : 1), bike, exhaust: o.exhausts?.[i] ?? 'stock' }) satisfies PlayerLook);
    const s = new Sim(level, l.map((k) => ({ bike: k.bike })));
    const log: string[] = [];
    const r = await offline(
      o.seconds,
      async (c) => {
        c.mix.setVolumes(o.volumes ?? { master: 0.8, music: 0.6, sfx: 0.9 });
        await c.preloadLevel(level, l);
        c.startLevel(level, l, o.local);
        if (o.music) await c.music.play(o.music);
        return () => {
          const v = s.view();
          s.step(o.bikes.map((_, i) => tape ? (tape[i][v.tick] ?? mk(0)) : (o.flat ? mk(1, v.bikes[i].airTicks > 4 ? Math.max(-1, Math.min(1, v.bikes[i].chassis.a * 2.2)) : 0.3) : autopilot(v, i))));
          const cur = s.view();
          for (const e of s.events) log.push(`${(cur.tick / 60).toFixed(2)} ${e.type}${e.player !== undefined ? ` J${e.player + 1}` : ''}${e.id ? ` ${e.id}` : ''}${e.value !== undefined ? ` ${e.value.toFixed(1)}` : ''}`);
          c.onEvents(s.events, cur);
          c.frame(cur, 1 / 60);
        };
      },
      o.noWorklet,
    );
    s.free();
    return { ...r, log };
  },
  /** piste musicale autour de son point de bouclage */
  async loop(track: TrackId) {
    const { manifest, musicUrl } = await import('../assets');
    const m = await manifest();
    if (!m.music[track]) return null;
    const probe = new OfflineAudioContext(2, 1, 44100);
    const b = await probe.decodeAudioData(await (await fetch(musicUrl(track))).arrayBuffer());
    const t0 = performance.now();
    const points = findLoop(b);
    return { points, ms: performance.now() - t0, duration: b.duration };
  },
  /** joue la musique réelle pendant n secondes, en accéléré */
  music: (track: TrackId, seconds: number, then?: { at: number; track: TrackId | null }, jingle?: { at: number; name: JingleId }) =>
    offline(seconds, async (c) => {
      c.mix.setVolumes({ master: 1, music: 1, sfx: 1 });
      await c.music.play(track);
      if (then?.track) await c.bank.load(`song/${then.track}`);
      return (t) => {
        if (then && Math.abs(t - then.at) < 1 / 120) return c.music.play(then.track);
        if (jingle && Math.abs(t - jingle.at) < 1 / 120) return c.music.jingle(jingle.name);
        return undefined;
      };
    }),
  /** réglage de volume et pause en plein son : aucun clic toléré */
  clicks: () =>
    offline(4, async (c) => {
      await c.bank.load('loop/dyno');
      const v = new LoopVoice(c.mix, 'dyno', c.mix.sfx);
      const tone = c.ctx.createOscillator();
      tone.frequency.value = 220;
      const g = c.ctx.createGain();
      g.gain.value = 0.2;
      tone.connect(g).connect(c.mix.music);
      tone.start();
      return (t) => {
        v.set(t < 3.3 ? 0.8 : 0, 1);
        const at = (x: number) => Math.abs(t - x) < 1 / 120;
        if (at(0.7)) c.mix.setVolumes({ master: 0.2, music: 0.6, sfx: 0.9 });
        if (at(1.2)) c.mix.setVolumes({ master: 1, music: 0.1, sfx: 0.1 });
        if (at(1.7)) c.mix.setVolumes({ master: 0.8, music: 0.6, sfx: 0.9 });
        if (at(2.2)) c.setPaused(true);
        if (at(2.8)) c.setPaused(false);
      };
    }),
  /** gain réel de la chaîne de mixage selon le niveau d'entrée (sinus à 500 Hz, paliers d'une seconde) */
  chain: (levels: number[]) =>
    offline(levels.length, async (c, x) => {
      c.mix.setVolumes({ master: 1, music: 1, sfx: 1 });
      const o = x.createOscillator();
      o.frequency.value = 500;
      const g = x.createGain();
      levels.forEach((db, i) => g.gain.setValueAtTime(10 ** (db / 20), i));
      o.connect(g).connect(c.mix.sfx);
      o.start();
    }),
  /** chaque machine à son tour pendant 3 s, moteurs coupés ; l'ordre est celui de la liste rendue */
  async machines() {
    const base = testLevel('skyline', 'clear');
    const box = [-1, -0.2, 1, -0.2, 1, 0.2, -1, 0.2];
    const level: LevelDef = {
      ...base,
      mechs: [
        { kind: 'dyno', id: 'dyno', x: 0, y: 0, signal: 'd' },
        { kind: 'mover', id: 'mover', path: [[0, 0], [0, 9]], shape: box, skin: 'steel', speed: 2, drive: { type: 'cycle' } },
        { kind: 'rotor', id: 'rotor', x: 0, y: 0, shape: box, skin: 'steel', from: 0, to: 2, speed: 0.6, drive: { type: 'signal', signal: 'd' } },
        { kind: 'seesaw', id: 'seesaw', x: 0, y: 0, len: 6 },
        { kind: 'balance', id: 'balance', a: [-2, 0], b: [2, 0], w: 3, travel: 2 },
        { kind: 'pendulum', id: 'pendulum', x: 0, y: 8, len: 7, r: 0.6, amp: 0.8, period: 3 },
        { kind: 'hazard', id: 'fire', look: 'fire', x: 1, y: 0, w: 1, h: 3 },
        { kind: 'hazard', id: 'steam', look: 'steam', x: 1, y: 0, w: 1, h: 3 },
        { kind: 'hazard', id: 'metal', look: 'metal', x: 1, y: 0, w: 1, h: 3 },
        { kind: 'hazard', id: 'electric', look: 'electric', x: 1, y: 0, w: 1, h: 3 },
      ],
      props: [
        { id: 'block', kind: 'block', x: 2, y: 0.6, w: 1.2, mass: 165 },
        { id: 'barrel', kind: 'barrel', x: 2, y: 6, w: 0.7, mass: 20 },
      ],
    };
    const slot = 3;
    const r = await offline((level.mechs.length + 2) * slot, async (c) => {
      await c.preloadLevel(level, [looks[0]]);
      c.startLevel(level, [looks[0]], [0]);
      c.mix.engines.gain.value = 0;
      c.mix.ambience.gain.value = 0;
      return (t, k) => {
        const which = Math.floor(t / slot);
        const u = t - which * slot;
        const wave = Math.sin((u / slot) * Math.PI);
        const mechs = level.mechs.map((m, i) => {
          const on = i === which ? wave : 0;
          const run = i === which ? u : i < which ? slot : 0;
          if (m.kind === 'pendulum') {
            const a = i === which ? 0.8 * Math.sin((u / 3) * 2 * Math.PI) : 0;
            return { pose: { x: 7 * Math.sin(a), y: 8 - 7 * Math.cos(a), a: 0 }, value: a };
          }
          if (m.kind === 'dyno') return { pose, pose2: { x: 0, y: 0, a: (run < 1.6 ? run * run * 11 : 28 + (run - 1.6) * 4) % 6.283 }, value: on };
          if (m.kind === 'rotor' || m.kind === 'seesaw') return { pose: { x: 0, y: 0, a: (1 - Math.cos((run / slot) * Math.PI)) * 0.6 }, value: on };
          return { pose: { x: 0, y: Math.min(run, 2.4) * 2, a: 0 }, pose2: { x: 2, y: 0, a: 0 }, value: m.kind === 'hazard' ? (on > 0.4 ? 1 : 0) : on };
        });
        const n = level.mechs.length;
        const push = which === n ? u : which > n ? slot : 0;
        const drop = which === n + 1 ? u : 0;
        const height = 6 - Math.min(6, 7.7 * drop * drop);
        const props = [{ x: 2 + push * 0.7, y: 0.6, a: 0 }, { x: 2, y: height, a: 0 }];
        c.frame({ tick: 400 + k, countdown: 0, bikes: [{ ...benchView(), speed: 0, vx: 0, rearSpin: 0, throttle: 0, slip: 0 }], mechs, props, signals: {}, teamCheckpoint: 0, over: false }, 1 / 60);
      };
    });
    return { ...r, slot, names: [...level.mechs.map((m) => m.id), ...level.props.map((q) => q.id)] };
  },
  /** coût du graphe entier (deux moteurs, roulement, météo, réverbération), hors allers-retours avec la page */
  async graphCost() {
    await initPhysics();
    const level = testLevel('docks', 'storm');
    const s = new Sim(level, [{ bike: 'mistral' }, { bike: 'puce' }]);
    for (let k = 0; k < 330; k++) s.step([autopilot(s.view(), 0), autopilot(s.view(), 1)]);
    const v = s.view();
    s.free();
    const r = await offline(20, async (c) => {
      await c.preloadLevel(level, looks);
      c.startLevel(level, looks, [0]);
      for (let k = 0; k < 90; k++) c.frame({ ...v, tick: v.tick + k }, 1 / 60);
    });
    return r.cpu;
  },
  /** coût du seul worklet : n moteurs à fond */
  async engineCost(n: number) {
    const x = new OfflineAudioContext(1, 48000 * 20, 48000);
    await x.audioWorklet.addModule(new URL('../audio/engine.worklet.js', import.meta.url));
    for (let i = 0; i < n; i++) {
      const p = engineProfile(BIKE_IDS[i % 3], 'twin');
      const node = new AudioWorkletNode(x, 'motorcoop-engine', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { profile: p, seed: i + 1 } });
      node.parameters.get('rpm')!.value = p.limit * 0.9;
      node.parameters.get('load')!.value = 1;
      node.parameters.get('run')!.value = 1;
      node.connect(x.destination);
    }
    const t0 = performance.now();
    await x.startRendering();
    return (performance.now() - t0) / 1000 / 20;
  },
};
declare global {
  interface Window {
    bench: typeof harness;
  }
}
window.bench = harness;
