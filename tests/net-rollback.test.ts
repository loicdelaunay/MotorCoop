import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MAX_PREDICT, type RollbackSession } from '../src/client/net/rollback';
import { mk, NEUTRAL, type InputBits } from '../src/shared/input';
import { encodeState } from '../src/shared/net/packets';
import { initPhysics, Sim, type SimState } from '../src/shared/sim/sim';
import type { LevelDef, SimEvent } from '../src/shared/types';
import { testLevel } from './helpers';
import { duel, LAN, playground, reckless, rng, type Conditions, type Side } from './net-sim';

beforeAll(() => initPhysics());
let open: Side[] = [];
afterEach(() => {
  for (const s of open) s.session.dispose();
  open = [];
});
const start = (o: Parameters<typeof duel>[0]) => {
  const d = duel(o);
  open.push(...d.sides);
  return d;
};

/** Rejoue les pistes dans une simulation neuve : c'est ce que fera le serveur pour le classement. */
function referee(level: LevelDef, tracks: InputBits[][]): { sim: Sim; events: SimEvent[] } {
  const sim = new Sim(level, [{ bike: 'mistral' }, { bike: 'mule' }]);
  const events: SimEvent[] = [];
  for (let t = 0; t < tracks[0].length; t++) {
    sim.step([tracks[0][t], tracks[1][t]]);
    events.push(...sim.events);
  }
  return { sim, events };
}
const IMPORTANT = ['crash', 'checkpoint', 'finish', 'reset', 'over'];
const important = (ev: SimEvent[]) => ev.filter((e) => IMPORTANT.includes(e.type)).map((e) => `${e.tick} ${e.type} ${e.player ?? ''} ${e.id ?? ''} ${e.value ?? ''}`);
const report = (name: string, s: RollbackSession) => {
  const x = s.stats;
  console.log(`${name} : ${x.ticks} ticks, ${x.rollbacks} retours, ${(x.replayed / Math.max(1, x.rollbacks)).toFixed(1)} ticks rejoués en moyenne (max ${x.deepest}), attente ${x.stalledMs.toFixed(0)} ms, délai ${x.delay}, ${x.cpuMs.toFixed(2)} ms par image`);
};

/** Tout ce qui doit être vrai à la fin d'une partie, quelles que soient les conditions. */
function verdict(level: LevelDef, sides: [Side, Side]): SimEvent[] {
  const [a, b] = sides.map((s) => s.session);
  expect(a.ended).toBeNull();
  expect(b.ended).toBeNull();
  expect(a.over && b.over).toBe(true);
  const tracks = a.tracks();
  expect(b.tracks()).toEqual(tracks);
  expect(b.results()).toEqual(a.results());
  const ref = referee(level, tracks);
  expect(ref.sim.over).toBe(true);
  expect(ref.sim.results()).toEqual(a.results());
  // les évènements importants sont exactement ceux de la vérité : ni annulés, ni doublés, ni oubliés
  const upTo = tracks[0].length;
  for (const s of sides) expect(important(s.events.filter((e) => e.tick <= upTo))).toEqual(important(ref.events));
  expect(a.stats.desyncs + b.stats.desyncs).toBe(0);
  ref.sim.free();
  return ref.events;
}

describe('partie complète', () => {
  const cases: [string, Conditions, number][] = [
    ['réseau local', LAN, 1],
    ['fibre', { latency: 18, jitter: 6, loss: 0.01, dup: 0 }, 2],
    ['mauvais Wi-Fi', { latency: 40, jitter: 35, loss: 0.1, dup: 0.05 }, 3],
    ['autre continent', { latency: 95, jitter: 30, loss: 0.1, dup: 0.05 }, 4],
    ['paquets abîmés', { latency: 30, jitter: 20, loss: 0.1, dup: 0.1, corrupt: 0.2 }, 5],
  ];
  for (const [name, cond, seed] of cases)
    it(`${name} : même monde, mêmes résultats`, () => {
      const level = playground();
      const { clock, sides } = start({ level, cond, seed, play: reckless(seed) });
      expect(clock.run(180_000, () => sides.every((s) => s.session.over))).toBe(true);
      const events = verdict(level, sides);
      sides.forEach((s, p) => report(`${name}, joueur ${p + 1}`, s.session));
      // le parcours exerce vraiment les chutes, les mécanismes et les checkpoints d'équipe
      const kinds = new Set(events.map((e) => (e.type === 'checkpoint' && e.id === 'team' ? 'team' : e.type)));
      for (const k of ['crash', 'respawn', 'plateOn', 'moveStart', 'team', 'finish', 'over']) expect(kinds).toContain(k);
      if (cond.latency >= 30) expect(sides[0].session.stats.rollbacks).toBeGreaterThan(20);
      for (const s of sides) expect(s.session.stats.deepest).toBeLessThanOrEqual(MAX_PREDICT);
    });

  it('cadences d’écran différentes (144 Hz contre 40 Hz) et arrivée tardive de l’invité', () => {
    const level = playground();
    const { clock, sides } = start({ level, cond: { latency: 25, jitter: 10, loss: 0.05, dup: 0 }, play: reckless(6), frames: [() => 1000 / 144, () => 25], lateMs: 2500 });
    expect(clock.run(180_000, () => sides.every((s) => s.session.over))).toBe(true);
    verdict(level, sides);
  });

  it('même empreinte au même tick, en continu', () => {
    const level = playground();
    const { clock, sides } = start({ level, cond: { latency: 50, jitter: 40, loss: 0.1, dup: 0.1 }, play: reckless(7) });
    const seen = new Map<number, number>();
    let compared = 0;
    clock.run(20_000, () => {
      for (const { session } of sides) {
        const truth = (session as unknown as { truth: Sim }).truth;
        const h = truth.hash();
        const other = seen.get(truth.tick);
        if (other === undefined) seen.set(truth.tick, h);
        else if (other !== h) throw new Error(`écart au tick ${truth.tick}`);
        else compared++;
      }
      return false;
    });
    expect(compared).toBeGreaterThan(500);
  });
});

describe('fluidité', () => {
  const flat = () => testLevel((b) => b.pen(-14, 0, 'concrete').flat(600).downTo(-9), 'race', { spawnB: [-3, 0] });

  it('les horloges se synchronisent et le délai suit la latence', () => {
    const { clock, sides } = start({ level: flat(), cond: { latency: 60, jitter: 10, loss: 0, dup: 0 }, play: () => mk(0.5, 0.2) });
    clock.run(12_000);
    const gap = sides[0].session.cur.tick - sides[1].session.cur.tick;
    expect(Math.abs(gap)).toBeLessThanOrEqual(2);
    expect(sides[0].session.stats.delay).toBe(3);
    for (const s of sides) s.out.cond = { latency: 2, jitter: 1, loss: 0, dup: 0 };
    clock.run(4000);
    expect(sides[0].session.stats.delay).toBe(1);
    // plus aucune entrée devinée : plus aucun retour en arrière
    const before = sides[0].session.stats.rollbacks;
    clock.run(3000);
    expect(sides[0].session.stats.rollbacks - before).toBeLessThan(5);
  });

  it('un appui bref n’est jamais perdu ni répété, même quand le délai change', () => {
    let presses = 0;
    const play = (p: number, n: number) => {
      if (p !== 0 || n < 300 || n % 97 !== 0) return mk(0.3, 0.1);
      presses++;
      return mk(0.3, 0.1, 0, true);
    };
    const { clock, sides } = start({ level: flat(), cond: { latency: 70, jitter: 0, loss: 0, dup: 0 }, play });
    for (let k = 0; k < 6; k++) {
      clock.run(2300);
      for (const s of sides) s.out.cond = k % 2 ? { latency: 70, jitter: 0, loss: 0, dup: 0 } : { latency: 1, jitter: 0, loss: 0, dup: 0 };
    }
    const track = sides[0].session.tracks()[0];
    const held = track.filter((b, i) => (b & (1 << 13)) !== 0 && !((track[i - 1] ?? 0) & (1 << 13))).length;
    expect(presses).toBeGreaterThan(3);
    expect(Math.abs(held - presses)).toBeLessThanOrEqual(1); // le dernier peut être encore en vol
    // et chaque appui donne une réapparition immédiate, une seule fois, chez le joueur concerné
    const respawns = sides[0].events.filter((e) => e.type === 'respawn' && e.player === 0);
    expect(new Set(respawns.map((e) => e.tick)).size).toBe(respawns.length);
    expect(Math.abs(respawns.length - presses)).toBeLessThanOrEqual(1);
  });

  it('l’émote du coéquipier sort une seule fois, sans être devinée', () => {
    const play = (p: number, n: number) => (p === 1 && n >= 260 && n < 264 ? mk(0.4, 0, 0, false, 3) : mk(0.4));
    for (const latency of [1, 25, 60, 120]) {
      const { clock, sides } = start({ level: flat(), cond: { latency, jitter: latency / 2, loss: 0.1, dup: 0.1 }, play, seed: latency });
      clock.run(9000);
      for (const s of sides) expect(s.events.filter((e) => e.type === 'emote')).toHaveLength(1);
    }
  });

  it('les corrections du coéquipier sont lissées à l’écran', () => {
    // entrées du coéquipier impossibles à deviner : il alterne plein gaz et frein
    const play = (p: number, n: number) => (p === 1 ? ((n >> 3) & 1 ? mk(1, 0.3) : mk(0, 0, 1)) : mk(0.2));
    const { clock, sides } = start({ level: flat(), cond: { latency: 95, jitter: 0, loss: 0, dup: 0 }, play });
    clock.run(5000);
    const s = sides[0].session;
    expect(s.stats.rollbacks).toBeGreaterThan(20);
    let worst = 0;
    let last: number | null = null;
    clock.run(3000, () => {
      const a = s.prev.bikes[1].chassis.x;
      const b = s.cur.bikes[1].chassis.x;
      const x = a + (b - a) * s.alpha;
      if (last !== null && x !== last) worst = Math.max(worst, Math.abs(x - last));
      last = x;
      return false;
    });
    // à ~8 m/s un tick fait 0,13 m : on tolère le double, un saut brut ferait plus
    expect(worst).toBeLessThan(0.45);
  });
});

describe('coupures et écarts', () => {
  it('coupure de 3 s : la partie attend, puis reprend et se termine à l’identique', () => {
    const level = playground();
    const { clock, sides } = start({ level, cond: { latency: 30, jitter: 10, loss: 0.05, dup: 0 }, play: reckless(8) });
    clock.run(7000);
    for (const s of sides) s.out.cut = true;
    clock.run(2500);
    for (const s of sides) {
      expect(s.session.net.stalled).toBe(true);
      expect(s.session.waiting?.reason).toBe('lost');
      expect(s.session.waiting!.left).toBeGreaterThan(15);
    }
    const frozen = sides[0].session.cur.tick;
    clock.run(500);
    expect(sides[0].session.cur.tick).toBe(frozen);
    for (const s of sides) s.out.cut = false;
    clock.run(1000);
    expect(sides[0].session.cur.tick).toBeGreaterThan(frozen);
    expect(sides[0].session.waiting).toBeNull();
    expect(clock.run(180_000, () => sides.every((s) => s.session.over))).toBe(true);
    verdict(level, sides);
  });

  it('coupure définitive : fin propre après 20 s, résultats lisibles', () => {
    const { clock, sides } = start({ level: playground(), cond: LAN, play: reckless(9) });
    clock.run(6000);
    for (const s of sides) s.out.cut = true;
    clock.run(18_000);
    expect(sides[0].session.over).toBe(false);
    clock.run(4000);
    for (const s of sides) {
      expect(s.session.ended).toBe('peer-lost');
      expect(s.session.over).toBe(true);
      expect(s.session.results()).toHaveLength(2);
      s.session.dispose();
      expect(s.session.results()).toHaveLength(2);
      expect(s.session.tracks()[0].length).toBeGreaterThan(200);
      s.session.update(16); // sans effet, sans erreur
    }
  });

  it('onglet masqué chez l’un : l’autre attend et sait pourquoi', () => {
    const { clock, sides } = start({ level: playground(), cond: LAN, play: () => mk(0.3) });
    clock.run(5000);
    sides[1].session.setAway(true);
    sides[1].paused = true;
    // son navigateur répond encore aux pings
    const pong = () => {
      sides[0].heardAt = clock.now;
      clock.after(400, pong);
    };
    pong();
    clock.run(3000);
    expect(sides[0].session.waiting?.reason).toBe('away');
    sides[1].session.setAway(false);
    sides[1].paused = false;
    const t = sides[0].session.cur.tick;
    clock.run(2000);
    expect(sides[0].session.cur.tick - t).toBeGreaterThan(90);
    expect(sides[0].session.waiting).toBeNull();
  });

  it('le coéquipier part après l’arrivée : le résultat ne change pas et l’image continue', () => {
    const { clock, sides } = start({ level: playground(), cond: LAN, play: reckless(1) });
    expect(clock.run(180_000, () => sides.every((s) => s.session.over))).toBe(true);
    const [a, b] = sides;
    b.paused = true;
    a.out.cut = b.out.cut = true;
    a.session.end('peer-left');
    const t = a.session.cur.tick;
    clock.run(2000);
    expect(a.session.ended).toBeNull();
    expect(a.session.cur.tick - t).toBeGreaterThan(100);
  });

  it('état divergent : détecté, réparé par l’état de l’hôte, partie terminée ensemble', () => {
    const level = playground();
    const { clock, sides } = start({ level, cond: { latency: 30, jitter: 10, loss: 0.05, dup: 0 }, play: reckless(10) });
    clock.run(6000);
    const guest = sides[1].session as unknown as { truth: { v: Float64Array; hash(): number; tick: number } };
    guest.truth.v[4 + 4] += 3; // faux nombre de fautes chez l'invité : tout le reste suivra
    clock.run(4000);
    expect(sides[0].session.stats.desyncs).toBeGreaterThan(0);
    expect(clock.run(180_000, () => sides.every((s) => s.session.over))).toBe(true);
    expect(sides[1].session.results()).toEqual(sides[0].session.results());
    expect(sides[1].session.tracks()).toEqual(sides[0].session.tracks());
    const ref = referee(level, sides[0].session.tracks());
    expect(ref.sim.results()).toEqual(sides[1].session.results());
    // une seule réparation suffit : les empreintes suivantes concordent
    expect(sides[0].session.stats.desyncs).toBeLessThanOrEqual(2);
    ref.sim.free();
  });

  it('paquets hostiles : ignorés sans planter ni gonfler la mémoire', () => {
    const { clock, sides } = start({ level: playground(), cond: LAN, play: () => mk(0.5) });
    clock.run(4000);
    const s = sides[0].session;
    for (let i = 0; i < 3000; i++) {
      const junk = new Uint8Array(1 + ((i * 7) % 300)).map((_, k) => (i * 31 + k * 17) & 255);
      s.receiveFast(junk);
      s.receiveState(junk);
      sides[1].session.receiveState(junk);
    }
    s.receive({ t: 'go', match: 1, in: 0 });
    s.receive({ t: 'up', match: 999 });
    clock.run(2000);
    expect(s.ended).toBeNull();
    expect(sides[0].session.cur.tick).toBeGreaterThan(300);
    expect(s.net.stalled).toBe(false);
  });

  it('état de l’hôte falsifié : la partie s’arrête proprement au lieu de figer ou de planter l’onglet', () => {
    // le tick est la première variable de la simulation
    const lies: [string, (s: SimState, tick: number) => { tick?: number; hash?: number }][] = [
      ['tick de départ très loin dans le passé', (s) => ((s.vars[0] = -1e15), {})],
      ['tick de départ illisible', (s) => ((s.vars[0] = NaN), {})],
      ['variable infinie', (s) => ((s.vars[s.vars.length - 1] = Infinity), {})],
      ['annoncé au début de la partie', () => ({ tick: 1 })],
      ['empreinte fausse', () => ({ hash: 1 })],
    ];
    for (const [what, lie] of lies) {
      // à l'arrêt : la partie doit encore durer après 16 s
      const { clock, sides } = start({ level: playground(), cond: LAN, play: () => NEUTRAL });
      clock.run(16_000);
      expect(sides[1].session.over).toBe(false);
      const host = sides[0].session as unknown as { truth: Sim };
      const state = host.truth.save();
      const tick = host.truth.tick;
      const told = { tick, hash: host.truth.hash(), ...lie(state, tick) };
      sides[1].session.receiveState(encodeState({ match: 1, resync: 1, ...told, state }));
      const t0 = performance.now();
      clock.run(200);
      expect(performance.now() - t0, what).toBeLessThan(3000);
      expect(sides[1].session.ended, what).toBe('peer-lost');
      expect(sides[1].session.results()).toHaveLength(2);
    }
  });

  it('instantanés physiques abîmés : jamais d’exception à l’image, ni en quittant', () => {
    const { clock, sides } = start({ level: playground(), cond: LAN, play: () => mk(0.4) });
    clock.run(5000);
    const host = sides[0].session as unknown as { truth: Sim };
    const r = rng(12);
    const survivors: Side[] = [];
    for (let k = 0; k < 60; k++) {
      const d = start({ level: playground(), cond: LAN, play: () => mk(0.4) });
      d.clock.run(1500);
      const state = host.truth.save();
      state.vars[0] = 20;
      for (let i = 0; i < 6; i++) state.phys[Math.floor(r() * state.phys.length)] ^= 1 << Math.floor(r() * 8);
      const g = d.sides[1].session as unknown as { live: Sim };
      // l'empreinte d'un tricheur est juste : elle est calculée sur l'état qu'il envoie
      let hash = 0;
      try {
        g.live.load(state);
        hash = g.live.hash();
      } catch {
        /* illisible : l'invité s'en apercevra aussi */
      }
      d.sides[1].session.receiveState(encodeState({ match: 1, resync: 1, tick: 20, hash, state }));
      d.clock.run(600);
      if (!d.sides[1].session.ended) survivors.push(d.sides[1]);
      for (const s of d.sides) s.session.dispose();
    }
    expect(survivors.length).toBeLessThan(60);
    // le moteur physique marche toujours pour la partie suivante
    const after = start({ level: playground(), cond: LAN, play: () => mk(0.4) });
    after.clock.run(5000);
    expect(after.sides[1].session.cur.tick).toBeGreaterThan(200);
  });

  it('téléphone figé 21 s : la fin chez l’un met fin à la partie chez l’autre', () => {
    const { clock, sides } = start({ level: playground(), cond: LAN, play: () => mk(0.3) });
    clock.run(5000);
    const [a, b] = sides;
    b.paused = true;
    a.out.cut = b.out.cut = true;
    clock.run(21_500);
    expect(a.session.ended).toBe('peer-lost');
    // il se réveille : la connexion tient toujours, son coéquipier répond aux pings
    b.paused = false;
    a.out.cut = b.out.cut = false;
    const pong = () => {
      a.heardAt = b.heardAt = clock.now;
      clock.after(400, pong);
    };
    pong();
    clock.run(1000);
    expect(b.session.ended).toBe('peer-lost');
    expect(b.session.waiting).toBeNull();
  });

  it('sans commandes branchées, le pilote reste neutre', () => {
    const { clock, sides } = start({ level: playground(), cond: LAN, play: () => NEUTRAL });
    sides[0].session.setInput(null);
    clock.run(4000);
    expect(sides[0].session.tracks()[0].every((b) => b === NEUTRAL)).toBe(true);
  });
});
