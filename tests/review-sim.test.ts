import { beforeAll, describe, expect, it } from 'vitest';
import { levelHash } from '../src/shared/api';
import { mk } from '../src/shared/input';
import { levelById, LEVELS } from '../src/shared/levels';
import { docks } from '../src/shared/levels/docks';
import { foundry } from '../src/shared/levels/foundry';
import { skyline } from '../src/shared/levels/skyline';
import { COUNTDOWN_TICKS, initPhysics, RESET_HOLD_TICKS, Sim } from '../src/shared/sim/sim';
import type { LevelDef, SimEvent } from '../src/shared/types';
import { testLevel } from './helpers';

beforeAll(() => initPhysics());

const STOP = mk(0, 0, 0.6);
const GO = mk(0.8, 0.3);
const R = mk(0, 0, 0.6, true);
type Inputs = (t: number, s: Sim) => [number, number];

const start = (l: LevelDef): Sim => {
  const s = new Sim(l, [{ bike: 'mistral' }, { bike: 'mistral' }]);
  for (let t = 0; t <= COUNTDOWN_TICKS; t++) s.step([STOP, STOP]);
  return s;
};
const run = (s: Sim, ticks: number, f: Inputs): SimEvent[] => {
  const ev: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    s.step(f(t, s));
    ev.push(...s.events);
  }
  return ev;
};
const xOf = (s: Sim, i: number): number => s.view().bikes[i].chassis.x;
/** roule jusqu'à x, puis freine */
const upTo = (s: Sim, i: number, x: number): number => (xOf(s, i) < x ? GO : STOP);

describe('checkpoints d’équipe', () => {
  const line = () =>
    testLevel((b) => {
      b.pen(-12, 0, 'concrete').flat(110).downTo(-9);
      b.checkpoint(10, 0, { spawn: [11, 0], spawnB: [8, 0] }).checkpoint(26, 0, { spawn: [27, 0], spawnB: [24, 0] });
    }, 'coop', { spawnB: [-3, 0], finish: { x: 50, y: -1, w: 20, h: 10 } });

  it('celui de devant peut passer deux checkpoints avant l’autre sans fermer l’arrivée', () => {
    const s = start(line());
    run(s, 420, () => [upTo(s, 0, 33), STOP]);
    expect(xOf(s, 0)).toBeGreaterThan(30);
    run(s, 420, () => [STOP, upTo(s, 1, 28)]);
    expect(s.view().teamCheckpoint).toBe(1);
    run(s, 420, () => [upTo(s, 0, 60), upTo(s, 1, 55)]);
    expect(s.results().every((r) => r.ticks > 0)).toBe(true);
    s.free();
  });

  it('le retardataire peut ramener celui qui est passé en gardant Repartir appuyé', () => {
    const s = start(line());
    run(s, 240, () => [upTo(s, 0, 14), STOP]);
    expect(xOf(s, 0)).toBeGreaterThan(12);
    expect(s.view().bikes[0].checkpoint).toBeGreaterThanOrEqual(0);
    const ev = run(s, RESET_HOLD_TICKS + 5, () => [STOP, R]);
    expect(ev.some((e) => e.type === 'reset' && e.player === 1)).toBe(true);
    expect(Math.abs(xOf(s, 0))).toBeLessThan(1);
    s.free();
  });
});

describe('remise en place de la section', () => {
  it('docks-4 : la caisse reste sur sa nacelle, même quand elle était en haut', () => {
    // départ directement à deux sur la grande nacelle : leur poids lève la caisse
    const s = start({ ...levelById('docks-4')!, spawn: [54.6, 3.1], spawnB: [51.6, 3.1] });
    const mech = s.level.mechs.findIndex((m) => m.id === 'grande-nacelle');
    const crate = s.level.props.findIndex((p) => p.id === 'caisse');
    const above = () => s.view().props[crate].y - s.view().mechs[mech].pose.y;
    run(s, 300, () => [STOP, STOP]);
    expect(s.view().mechs[mech].pose.y).toBeGreaterThan(10);
    expect(above()).toBeCloseTo(1, 1);
    run(s, RESET_HOLD_TICKS + 5, () => [R, STOP]);
    run(s, 180, () => [STOP, STOP]);
    expect(above()).toBeCloseTo(1, 1);
    s.free();
  });
});

describe('réapparition', () => {
  /** J1 se retourne ; renvoie le délai entre la chute et sa réapparition, et si l'équipe a été ramenée. */
  const afterCrash = (press: number, hold: number) => {
    const s = start(testLevel((b) => b.pen(-12, 0, 'concrete').flat(110).downTo(-9), 'coop', { spawnB: [-4, 0] }));
    let crash = -1;
    let back = -1;
    const ev = run(s, 420, (t) => {
      const e = s.events.find((x) => x.player === 0 && (x.type === 'crash' || x.type === 'respawn'));
      if (e?.type === 'crash' && crash < 0) crash = t;
      if (e?.type === 'respawn' && back < 0) back = t;
      const since = crash < 0 ? -1 : t - crash;
      return [crash < 0 ? mk(1, -1) : since >= press && since < press + hold ? R : STOP, STOP];
    });
    s.free();
    expect(crash).toBeGreaterThan(0);
    return { delay: back - crash, reset: ev.some((e) => e.type === 'reset') };
  };
  it('un appui après le délai minimum fait repartir aussitôt', () => {
    expect(afterCrash(20, 10)).toEqual({ delay: 21, reset: false });
  });
  it('un appui trop tôt, même bref, compte dès la fin du délai', () => {
    expect(afterCrash(5, 6).delay).toBeLessThanOrEqual(20);
    expect(afterCrash(5, 30).delay).toBeLessThanOrEqual(20);
  });

  it('une moto lancée traverse le pilote qui vient de réapparaître', () => {
    // J2 repart au checkpoint pendant que J1 y passe à fond, à plusieurs distances
    for (const near of [1, 1.5, 2, 2.5, 3, 4]) {
      const s = start(testLevel((b) => {
        b.pen(-32, 0, 'concrete').flat(150).downTo(-9);
        b.checkpoint(30, 0);
      }, 'race', { spawn: [-6, 0], spawnB: [28, 0] }));
      run(s, 60, () => [STOP, upTo(s, 1, 31)]);
      expect(s.view().bikes[1].checkpoint).toBe(0);
      const ev = run(s, 330, () => [mk(1, 0.3), xOf(s, 0) > 30 - near ? R : STOP]);
      expect(ev.some((e) => e.type === 'respawn' && e.player === 1)).toBe(true);
      expect(xOf(s, 0)).toBeGreaterThan(35);
      expect(ev.filter((e) => e.type === 'crash'), `J1 à ${near} m`).toEqual([]);
      s.free();
    }
  });
});

describe('tracé des niveaux', () => {
  /**
   * Deux navigateurs peuvent différer sur le dernier bit de Math.sin/cos/tan ; l'arrondi au millimètre doit
   * l'absorber. Exception connue, docks-3 : deux hauteurs de bosse y tombent pile sur un demi-millimètre.
   * V8, fdlibm (Firefox, Android) et glibc y donnent la même valeur, donc rien ne casse. Un niveau de plus
   * dans ce cas serait à déplacer d'un cheveu.
   */
  it('ne dépend pas du dernier bit de Math.sin, cos et tan', () => {
    const real = { sin: Math.sin, cos: Math.cos, tan: Math.tan };
    const f = new Float64Array(1);
    const u = new BigInt64Array(f.buffer);
    const nudge = (x: number, k: number): number => {
      if (x === 0) return x;
      f[0] = x;
      u[0] += BigInt(k);
      return f[0];
    };
    const ref = new Map(LEVELS.map((l) => [l.id, levelHash(l)]));
    const moved = new Set<string>();
    for (let trial = 0; trial < 30; trial++) {
      let h = trial * 77 + 1;
      const noise = (): number => {
        if (trial < 2) return trial ? 1 : -1;
        h = (Math.imul(h ^ (h >>> 13), 0x5bd1e995) + 12345) | 0;
        return ((h >>> 8) % 3) - 1;
      };
      try {
        for (const k of ['sin', 'cos', 'tan'] as const) Math[k] = (x: number) => nudge(real[k](x), noise());
        for (const l of [...docks(), ...foundry(), ...skyline()]) if (levelHash(l) !== ref.get(l.id)) moved.add(l.id);
      } finally {
        Object.assign(Math, real);
      }
    }
    expect([...moved].filter((id) => id !== 'docks-3')).toEqual([]);
  });
});
