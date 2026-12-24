import { beforeAll, describe, expect, it } from 'vitest';
import { raceLevel, coopLevel } from '../src/client/dev/game-levels';
import tapes from '../src/client/dev/game-tapes.json';
import { openGhost } from '../src/client/game/ghost';
import { createLocalSession } from '../src/client/game/session';
import { FixedStepper, MAX_CATCH_UP, STEP_MS } from '../src/client/game/stepper';
import { defaultLook } from '../src/shared/cosmetics';
import { decodeTrack, encodeTrack, mk, NEUTRAL } from '../src/shared/input';
import { COUNTDOWN_TICKS, initPhysics, Sim } from '../src/shared/sim/sim';
import type { SimEvent } from '../src/shared/types';

beforeAll(() => initPhysics());

describe('pas de temps fixe', () => {
  const run = (hz: number, seconds: number, jitter = 0) => {
    const s = new FixedStepper();
    const counts: number[] = [];
    for (let k = 0; k < hz * seconds; k++) counts.push(s.advance(1000 / hz + (k % 2 ? jitter : -jitter)));
    return { total: counts.reduce((a, b) => a + b, 0), counts, s };
  };
  it('donne 60 ticks par seconde quelle que soit la fréquence de l’écran', () => {
    for (const hz of [30, 60, 75, 90, 120, 144, 240]) expect(Math.abs(run(hz, 10).total - 600)).toBeLessThanOrEqual(1);
  });
  it('un écran 60 Hz qui tremble donne exactement un tick par image', () => {
    expect(new Set(run(60, 5, 0.6).counts)).toEqual(new Set([1]));
  });
  it('ne rattrape jamais plus de six ticks et abandonne le retard', () => {
    const s = new FixedStepper();
    expect(s.advance(5000)).toBe(MAX_CATCH_UP);
    expect(s.advance(STEP_MS)).toBe(1);
  });
  it('alpha reste entre 0 et 1 et ignore un temps aberrant', () => {
    const s = new FixedStepper();
    for (const dt of [3, 7, 0, -20, NaN, 11, 29, 1]) {
      expect(s.advance(dt)).toBeGreaterThanOrEqual(0);
      expect(s.alpha).toBeGreaterThanOrEqual(0);
      expect(s.alpha).toBeLessThanOrEqual(1);
    }
  });
});

describe('session locale', () => {
  const looks = [{ ...defaultLook(0), bike: 'puce' as const }];
  const play = (hz: number, tape: ArrayLike<number>) => {
    let k = 0;
    const s = createLocalSession({ level: raceLevel(), looks, faces: [null], input: () => tape[k++] ?? NEUTRAL });
    const events: SimEvent[] = [];
    for (let i = 0; i < hz * 60 && !s.over; i++) {
      s.update(1000 / hz);
      events.push(...s.drainEvents());
    }
    return { s, events };
  };
  const tape = () => decodeTrack(tapes.runs.puce.tracks[0]);

  it('rejoue une piste enregistrée au même temps, à toute fréquence d’affichage', () => {
    for (const hz of [37, 60, 144]) {
      const { s, events } = play(hz, tape());
      expect(s.results()).toEqual([{ ticks: tapes.runs.puce.ticks, faults: 0 }]);
      expect(events.filter((e) => e.type === 'count').map((e) => e.value)).toEqual([3, 2, 1]);
      expect(events.filter((e) => e.type === 'over')).toHaveLength(1);
      s.dispose();
    }
  });
  it('les pistes rendues, rejouées dans une Sim neuve, redonnent les mêmes résultats', () => {
    const { s } = play(60, tape());
    for (let k = 0; k < 90; k++) s.update(STEP_MS); // roue libre après l'arrivée : hors piste
    const tracks = s.tracks().map((t) => decodeTrack(encodeTrack(t)));
    const sim = new Sim(raceLevel(), [{ bike: 'puce' }]);
    for (let k = 0; k < tracks[0].length; k++) sim.step([tracks[0][k]]);
    expect(sim.over).toBe(true);
    expect(sim.results()).toEqual(s.results());
    expect(tracks[0].length).toBe(COUNTDOWN_TICKS + tapes.runs.puce.ticks);
    sim.free();
    s.dispose();
  });
  it('appelle l’entrée une fois par tick et par joueur, dès le tick 0', () => {
    const calls = [0, 0];
    const s = createLocalSession({ level: coopLevel(), looks: [defaultLook(0), defaultLook(1)], faces: [null, null], input: (p) => (calls[p]++, mk(0.4)) });
    expect(s.local).toEqual([0, 1]);
    for (let k = 0; k < 200; k++) s.update(k % 7 === 0 ? 40 : 12);
    expect(calls).toEqual([s.cur.tick, s.cur.tick]);
    expect(s.tracks().map((t) => t.length)).toEqual(calls);
    expect(s.cur.tick - s.prev.tick).toBe(1);
    s.dispose();
  });
  it('garde ses résultats après dispose() et n’avance plus', () => {
    const { s } = play(60, tape());
    const r = s.results();
    s.dispose();
    s.dispose();
    const { tick } = s.cur;
    s.update(100);
    expect(s.cur.tick).toBe(tick);
    expect(s.results()).toEqual(r);
  });
});

describe('fantôme', () => {
  const data = { bikes: ['puce' as const], tracks: tapes.runs.puce.tracks };
  it('prend de l’avance, connaît ses passages et finit à son temps', () => {
    const g = openGhost(raceLevel(), data)!;
    g.run(COUNTDOWN_TICKS + tapes.runs.puce.ticks + 1, 0);
    expect(g.finish).toBe(tapes.runs.puce.ticks);
    expect(g.splits).toHaveLength(2);
    expect(g.splits[0]).toBeGreaterThan(0);
    expect(g.splits[1]).toBeGreaterThan(g.splits[0]);
    expect(g.at(0).chassis.x).toBeCloseTo(0, 1);
    const [p, q] = [g.at(499).chassis.x, g.at(500).chassis.x];
    expect(g.between(500, 0.25).chassis.x).toBeCloseTo(p + (q - p) * 0.25, 9);
    g.run(1e5, 0); // au-delà de la fin : dernière image, sans boucle infinie
    expect(g.at(1e6).status).toBe('finished');
    expect(g.complete).toBe(true);
    expect(openGhost(raceLevel(), data)).toBe(g); // recommencer ne resimule rien
    g.dispose();
  });
  it('une piste illisible donne une partie sans fantôme', () => {
    expect(openGhost(raceLevel(), { bikes: ['puce'], tracks: ['____'] })).toBeNull();
    expect(openGhost(raceLevel(), { bikes: [], tracks: [] })).toBeNull();
    expect(openGhost(raceLevel(), null)).toBeNull();
  });
});
