import { beforeAll, describe, expect, it } from 'vitest';
import { coopLevel, raceLevel } from '../src/client/dev/game-levels';
import { guardAudio, type AudioLike } from '../src/client/game/engine';
import { Course } from '../src/client/game/hud/course';
import { HudModel } from '../src/client/game/hud/model';
import { flipSpec, formatDelta, noticeFor, type NoticeContext } from '../src/client/game/hud/notices';
import { sectionTips, teaches } from '../src/client/game/hud/tips';
import { QualityGovernor } from '../src/client/game/quality';
import '../src/client/game/texts';
import { missingKeys, t } from '../src/client/i18n';
import { mk, NEUTRAL } from '../src/shared/input';
import { LEVELS, levelById } from '../src/shared/levels';
import { COUNTDOWN_TICKS, initPhysics, RESET_HOLD_TICKS, Sim } from '../src/shared/sim/sim';
import type { BikeView, SimEvent, WorldView } from '../src/shared/types';

beforeAll(() => initPhysics());

const ev = (e: Partial<SimEvent>): SimEvent => ({ tick: 400, type: 'checkpoint', x: 0, y: 0, ...e });
const ctx = (o: Partial<NoticeContext> = {}): NoticeContext => ({
  kind: 'race',
  names: ['Ana', 'Bo'],
  local: [0],
  teamCheckpoint: -1,
  checkpoints: 2,
  ghost: null,
  countdownTicks: COUNTDOWN_TICKS,
  ...o,
});

describe('annonces', () => {
  it('écart avec le fantôme : signe, couleur, et rien si le fantôme n’est pas passé', () => {
    const ghost = { splits: [245], finish: 800 };
    expect(noticeFor(ev({ player: 0, value: 0 }), ctx({ ghost }))).toMatchObject({ tone: 'gain', delta: '−0.42' });
    expect(noticeFor(ev({ player: 0, value: 0, tick: 491 }), ctx({ ghost }))).toMatchObject({ tone: 'loss', delta: '+1.10' });
    expect(noticeFor(ev({ player: 0, value: 1 }), ctx({ ghost }))).toMatchObject({ key: 'hud.checkpoint', tone: 'plain' });
    expect(noticeFor(ev({ type: 'finish', player: 0, value: 800 }), ctx({ ghost }))?.delta).toBe('±0.00');
    expect(formatDelta(-4000)).toBe('−66.67');
  });
  it('entraide : attendre l’autre, le rejoindre, puis « En équipe ! »', () => {
    const c = ctx({ kind: 'coop' });
    expect(noticeFor(ev({ player: 0, value: 0 }), c)).toMatchObject({ key: 'hud.waitMate', vars: { name: 'Bo' } });
    expect(noticeFor(ev({ player: 1, value: 0 }), c)).toMatchObject({ key: 'hud.joinMate', vars: { name: 'Bo' } });
    expect(noticeFor(ev({ player: 1, value: 0 }), { ...c, teamCheckpoint: 0 })).toBeNull();
    expect(noticeFor(ev({ id: 'team', value: 0 }), c)).toMatchObject({ key: 'hud.team', tone: 'team' });
  });
  it('niveau mixte : le dernier checkpoint d’équipe lance la course', () => {
    expect(noticeFor(ev({ id: 'team', value: 0 }), ctx({ kind: 'mixed' }))?.key).toBe('hud.team');
    expect(noticeFor(ev({ id: 'team', value: 1 }), ctx({ kind: 'mixed' }))?.key).toBe('hud.duel');
  });
  it('saltos : sens et nombre', () => {
    expect(flipSpec(1).key).toBe('hud.back1');
    expect(flipSpec(-2).key).toBe('hud.front2');
    expect(flipSpec(5)).toEqual({ key: 'hud.backN', vars: { n: 5 } });
    expect(noticeFor(ev({ type: 'flip', player: 1, value: 1 }), ctx())).toBeNull(); // celui de l'autre
  });
  it('tous les textes existent dans les deux langues', () => {
    expect(missingKeys()).toEqual([]);
    for (const n of [1, 2, 3]) expect(t(`hud.back${n}`)).toMatch(/arrière/);
  });
});

describe('avancement', () => {
  const rider = (x: number, y: number, checkpoint: number, status: BikeView['status'] = 'riding') => ({ chassis: { x, y, a: 0 }, checkpoint, status });
  it('suit la course de 0 à 1 et place les encoches', () => {
    const c = new Course(raceLevel());
    expect(c.length).toBeCloseTo(141, 0);
    expect(c.marks[0]).toBeCloseTo(56 / 141, 2);
    expect(c.at(rider(-5, 0.6, -1))).toBe(0);
    expect(c.at(rider(28, 0.6, -1))).toBeCloseTo(28 / 141, 2);
    expect(c.at(rider(56, 0.4, 0))).toBeCloseTo(c.marks[0], 2);
    expect(c.at(rider(80, 0, 1, 'finished'))).toBe(1);
  });
  it('reste juste dans un niveau qui revient sur ses pas', () => {
    const c = new Course({ spawn: [0, 0], checkpoints: [{ x: 50, y: 0 }, { x: 50, y: 20 }], finish: { x: -4, y: 18, w: 4, h: 6 } });
    const path = [rider(25, 0, -1), rider(50, 0, 0), rider(50, 10, 0), rider(50, 20, 1), rider(25, 20, 1)].map((r) => c.at(r));
    expect(path).toEqual([...path].sort((a, b) => a - b));
    expect(new Set(path).size).toBe(5);
  });
});

describe('modèle du HUD', () => {
  const drive = (kind: 'coop' | 'mixed', ticks: number, input: (t: number) => [number, number], each?: (m: HudModel, v: WorldView) => void, held = () => 0) => {
    const level = coopLevel(kind);
    const sim = new Sim(level, [{ bike: 'mistral' }, { bike: 'mistral' }]);
    const m = new HudModel(level, ['Ana', 'Bo'], [0, 1], null, held);
    for (let k = 0; k < ticks; k++) {
      sim.step(input(k));
      const v = sim.view();
      m.update(v, sim.events, 1000 / 60);
      each?.(m, v);
    }
    sim.free();
    return m;
  };
  it('compte 3, 2, 1, Go puis s’efface', () => {
    const seen: number[] = [];
    const m = drive('coop', 260, () => [NEUTRAL, NEUTRAL], (h) => seen.at(-1) !== h.count.value && seen.push(h.count.value));
    expect(seen).toEqual([3, 2, 1, 0, -1]);
    expect(m.ticks).toBe(80);
  });
  it('compte la faute d’un retour volontaire et l’annonce du bon côté', () => {
    let lane = '';
    const m = drive('coop', 220, (t) => [NEUTRAL, t === 200 ? mk(0, 0, 0, true) : NEUTRAL], (h) => {
      const n = h.notices.value.find((x) => x.key === 'hud.faultMade');
      if (n) lane = n.lane;
    });
    expect(m.riders.value.map((r) => r.faults)).toEqual([0, 1]);
    expect(lane).toBe('right');
  });
  it('barre de maintien : invisible sur un appui bref, pleine au moment de la remise en place', () => {
    let held = 0;
    const m = drive('coop', 200, () => [NEUTRAL, NEUTRAL], undefined, () => held);
    const v = { tick: 300, countdown: 0, bikes: [], mechs: [], props: [], signals: {}, teamCheckpoint: -1, over: false } as WorldView;
    const sim = new Sim(coopLevel(), [{ bike: 'mistral' }, { bike: 'mistral' }]);
    v.bikes = sim.view().bikes;
    sim.free();
    const at = (h: number) => {
      held = h;
      m.update(v, [], 16);
      return m.hold.value[0] ?? 0;
    };
    expect(at(8)).toBe(0);
    expect(at(40)).toBeGreaterThan(0.3);
    expect(at(RESET_HOLD_TICKS)).toBe(1);
    expect(at(RESET_HOLD_TICKS + 1)).toBe(0);
  });
  it('les annonces s’effacent et ne s’empilent jamais à plus de deux', () => {
    const m = drive('coop', 1, () => [NEUTRAL, NEUTRAL]);
    const v = { tick: 300, countdown: 0, bikes: [], mechs: [], props: [], signals: {}, teamCheckpoint: 0, over: false } as WorldView;
    const reset = ev({ type: 'reset' });
    m.update(v, [reset, reset, reset], 16);
    expect(m.notices.value).toHaveLength(2);
    m.update(v, [], 5000);
    expect(m.notices.value).toHaveLength(0);
  });
});

describe('consignes', () => {
  const done = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`docks-${i + 1}`, { best: 1, medal: null, done: true }]));
  it('les touches sont rappelées à un débutant quel que soit le niveau, puis seulement aux docks', () => {
    expect(teaches({ world: 'foundry', index: 1 }, {})).toBe(true);
    expect(teaches({ world: 'foundry', index: 1 }, done(2))).toBe(true);
    expect(teaches({ world: 'foundry', index: 1 }, done(3))).toBe(false);
    expect(teaches({ world: 'docks', index: 2 }, done(3))).toBe(true);
    expect(teaches({ world: 'docks', index: 4 }, done(3))).toBe(false);
  });
  it('chaque dynamo de la campagne est expliquée dans sa section, et la remise en place vient vite partout', () => {
    for (const l of LEVELS.filter((x) => x.kind !== 'race')) {
      const all = [-1, ...l.checkpoints.keys()].map((k) => sectionTips(l, k));
      for (const tips of all) {
        expect(tips.slice(0, 2)).toContain('hud.tip.reset');
        for (const k of tips) expect(t(k)).not.toBe(k);
      }
      expect(all.some((x) => x[0] === 'hud.tip.dyno'), l.id).toBe(l.mechs.some((m) => m.kind === 'dyno'));
    }
    const l = levelById('docks-3')!;
    expect(sectionTips(l, 2)[0]).toBe('hud.tip.dyno');
    expect(sectionTips(l, 4)).toEqual(['hud.tip.reset']);
  });

  /** Fait défiler le HUD sur une vue figée dont on choisit le tick et la section. */
  const still = (id: string, local = [0, 1]) => {
    const level = levelById(id)!;
    const sim = new Sim(level, [{ bike: 'mistral' }, { bike: 'mistral' }]);
    const { bikes } = sim.view();
    sim.free();
    const m = new HudModel(level, ['Ana', 'Bo'], local, null, () => 0);
    const at = (tick: number, teamCheckpoint: number, o: { events?: SimEvent[]; finish?: number } = {}) => {
      if (o.finish !== undefined) bikes[0] = { ...bikes[0], status: 'finished', finishTick: o.finish };
      m.update({ tick, countdown: 0, bikes, mechs: [], props: [], signals: {}, teamCheckpoint, over: false } as WorldView, o.events ?? [], 16);
      return m.tip.value;
    };
    return { level, m, at };
  };
  it('en entrant dans une section, montre la consigne écrite par le niveau, puis l’efface', () => {
    const { level, at } = still('docks-3');
    expect(at(400, -1)).toBeNull();
    expect(at(1000, 2)).toEqual({ label: level.checkpoints[2].label });
    expect(at(1000 + 60 * 6, 2)).not.toBeNull();
    expect(at(1000 + 60 * 8, 2)).toBeNull();
  });
  it('si l’équipe piétine : une aide de plus, puis une autre, et un sursis après une remise en place', () => {
    const { at } = still('docks-3');
    at(1000, 2);
    at(2000, 2);
    expect(at(1000 + 60 * 39, 2)).toBeNull();
    expect(at(1000 + 60 * 40, 2)).toEqual({ key: 'hud.tip.dyno' });
    expect(at(1000 + 60 * 50, 2, { events: [ev({ type: 'reset' })] })).toBeNull();
    expect(at(1000 + 60 * 80, 2)).toBeNull();
    expect(at(1000 + 60 * 90, 2)).toEqual({ key: 'hud.tip.reset' });
  });
  it('sprint d’un final : la règle au départ, plus aucune aide ensuite', () => {
    const { level, at } = still('docks-4');
    const last = level.checkpoints.length - 1;
    expect(at(5000, last)).toEqual({ key: 'hud.tip.sprint' });
    at(5600, last);
    expect(at(5000 + 60 * 60, last)).toBeNull();
  });
  it('rien en course', () => {
    const { at } = still('docks-1');
    expect(at(400, 1)).toBeNull();
    expect(at(400 + 60 * 60, 1)).toBeNull();
  });
});

describe('qualité automatique', () => {
  const feed = (g: QualityGovernor, ms: number, seconds: number) => {
    const out: string[] = [];
    for (let k = 0; k < (seconds * 1000) / ms; k++) {
      const q = g.sample(ms);
      if (q) out.push(q);
    }
    return out;
  };
  it('descend quand la machine peine, reste en place à 60 images/s', () => {
    expect(feed(new QualityGovernor('high'), 16.7, 60)).toEqual([]);
    const g = new QualityGovernor('high');
    expect([...feed(g, 40, 6), ...feed(g, 26, 6), ...feed(g, 21, 20)]).toEqual(['medium', 'low']);
  });
  it('cadence bridée à 30 images/s : revient à une qualité correcte au lieu de s’acharner', () => {
    expect(feed(new QualityGovernor('high'), 33.3, 60)).toEqual(['medium', 'low', 'medium']);
  });
  it('remonte après un long calme, jamais vers un palier déjà refusé', () => {
    expect(feed(new QualityGovernor('medium'), 16.7, 40)).toEqual(['high']);
    const g = new QualityGovernor('high');
    feed(g, 30, 5);
    expect(g.level).toBe('medium');
    expect(feed(g, 16.7, 120)).toEqual([]);
  });
  it('un gel isolé ne change rien', () => {
    const g = new QualityGovernor('high');
    const out: unknown[] = [];
    for (let k = 0; k < 2000; k++) out.push(g.sample(k % 300 === 0 ? 900 : 16.7));
    expect(out.every((q) => q === null)).toBe(true);
  });
});

describe('son en panne', () => {
  it('la partie continue et la panne n’est signalée qu’une fois', async () => {
    const boom = () => {
      throw new Error('pas de sortie audio');
    };
    const log: unknown[] = [];
    const warn = console.warn;
    console.warn = (...a: unknown[]) => log.push(a);
    const a = guardAudio({ frame: boom, ui: boom, unlock: () => Promise.reject(new Error('refusé')) } as unknown as AudioLike);
    a.frame({} as WorldView, 0.016);
    a.ui('move');
    await a.unlock();
    console.warn = warn;
    expect(log).toHaveLength(1);
  });
});
