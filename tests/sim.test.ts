import { beforeAll, describe, expect, it } from 'vitest';
import { COUNTDOWN_TICKS, initPhysics, Sim } from '../src/shared/sim/sim';
import { decodeInput, decodeTrack, encodeInput, encodeTrack, mk } from '../src/shared/input';
import { datan2, dcos, dsin } from '../src/shared/detmath';
import type { LevelDef, SimEvent } from '../src/shared/types';
import { testLevel } from './helpers';

beforeAll(() => initPhysics());

const flat = (b: Parameters<Parameters<typeof testLevel>[0]>[0], from = -12, len = 90) => b.pen(from, 0, 'concrete').flat(len).downTo(-9);
const start = (l: LevelDef, n: 1 | 2 = 1) => {
  const s = new Sim(l, n === 1 ? [{ bike: 'mistral' }] : [{ bike: 'mistral' }, { bike: 'mule' }]);
  for (let i = 0; i < COUNTDOWN_TICKS; i++) s.step([mk(0), mk(0)]);
  return s;
};
const run = (s: Sim, ticks: number, f: (t: number) => number[]) => {
  const ev: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    s.step(f(t));
    ev.push(...s.events);
  }
  return ev;
};

describe('maths et entrées', () => {
  it('trigonométrie maison précise', () => {
    for (let a = -9; a < 9; a += 0.037) {
      expect(dsin(a)).toBeCloseTo(Math.sin(a), 7);
      expect(dcos(a)).toBeCloseTo(Math.cos(a), 7);
      expect(datan2(Math.sin(a), Math.cos(a))).toBeCloseTo(Math.atan2(Math.sin(a), Math.cos(a)), 9);
    }
  });
  it('compression des entrées sans perte', () => {
    const i = { throttle: 1, brake: 0, lean: -1, respawn: true, emote: 5 };
    expect(decodeInput(encodeInput(i))).toEqual(i);
    const track = Array.from({ length: 4000 }, (_, k) => mk((k >> 6) % 2, ((k >> 4) % 3) - 1));
    expect(Array.from(decodeTrack(encodeTrack(track)))).toEqual(track);
    expect(encodeTrack(track).length).toBeLessThan(1600);
  });
  it('refuse un replay corrompu ou trop long', () => {
    expect(() => decodeTrack('____')).toThrow();
    expect(() => decodeTrack(encodeTrack(new Array(500).fill(1)), 100)).toThrow();
  });
});

describe('déterminisme', () => {
  it('un retour arrière permanent donne exactement le même résultat', () => {
    const l = testLevel((b) => {
      b.pen(-12, 0, 'concrete').flat(30).kicker(5, 22).flat(3).landing(6, 20).flat(6).bumps(6, 2.4, 0.4).flat(30).downTo(-9);
      b.mover({ path: [[8, 0.4], [12, 0.4]], shape: [-1, -0.2, 1, -0.2, 1, 0, -1, 0], skin: 'steel', speed: 1, drive: { type: 'cycle' } });
      b.seesaw({ x: 60, y: 0.6, len: 6 });
      b.pendulum({ x: 14, y: 6, len: 3.5, r: 0.5, amp: 0.6, period: 2.5 });
      b.balance({ a: [70, 0.1], b: [74, 0.1], w: 3, travel: 1 });
      for (let k = 0; k < 6; k++) b.prop({ kind: k % 2 ? 'crate' : 'barrel', x: 40 + k * 2, y: 1.5, w: 0.9, mass: 25 });
    });
    const input = (f: number, k: number) => mk(((f >> 5) + k) % 5 ? 1 : 0, (((f / 37) | 0) + k) % 3 - 1, 0, f % 211 === 0);
    const a = new Sim(l, [{ bike: 'puce' }, { bike: 'mule' }]);
    const b = new Sim(l, [{ bike: 'puce' }, { bike: 'mule' }]);
    let crashes = 0;
    for (let f = 0; f < 1500; f++) {
      a.step([input(f, 0), input(f, 1)]);
      crashes += a.events.filter((e) => e.type === 'crash').length;
      const st = b.save();
      if (f % 4 === 0) {
        for (let k = 0; k < 4; k++) b.step([input(f + 99 + k, 0), input(f + 7 + k, 1)]);
        b.load(st);
      }
      b.step([input(f, 0), input(f, 1)]);
      if (a.hash() !== b.hash()) throw new Error(`divergence au tick ${f}`);
    }
    expect(crashes).toBeGreaterThan(0); // la chute et le ragdoll sont couverts aussi
    a.free();
    b.free();
  });
});

describe('conduite', () => {
  it('un tremplin conserve l’essentiel de la vitesse', () => {
    const s = start(testLevel((b) => b.pen(-6, 0, 'concrete').flat(24).kicker(6, 25).line(20, 9.3).downTo(-9)));
    let before = 0;
    let top = 0;
    run(s, 260, () => {
      const c = s.view().bikes[0];
      const v = Math.hypot(c.vx, c.vy);
      if (c.chassis.x < 17) before = v;
      if (c.chassis.x < 24) top = v;
      return [mk(1, 0.2)];
    });
    expect(before).toBeGreaterThan(12);
    expect(top).toBeGreaterThan(before * 0.8);
    s.free();
  });
  it('freiner à l’arrêt fait reculer doucement', () => {
    const s = start(testLevel((b) => flat(b)));
    run(s, 120, () => [mk(0, 0, 1)]);
    const x = s.view().bikes[0].chassis.x;
    expect(x).toBeLessThan(-0.8);
    expect(x).toBeGreaterThan(-8);
    s.free();
  });
  it('se retourner fait chuter puis réapparaître', () => {
    const s = start(testLevel((b) => flat(b)));
    const ev = run(s, 260, (t) => [t < 120 ? mk(1, -1) : mk(0)]);
    expect(ev.some((e) => e.type === 'crash')).toBe(true);
    expect(ev.some((e) => e.type === 'respawn')).toBe(true);
    expect(s.view().bikes[0].status).toBe('riding');
    expect(s.view().bikes[0].faults).toBe(1);
    s.free();
  });
});

describe('mécanismes à deux', () => {
  it('la plaque active un pont tant que la moto est dessus', () => {
    const l = testLevel((b) => {
      flat(b);
      b.plate({ x: 0, y: 0, w: 2.4, signal: 's' });
      b.mover({ path: [[10, 0], [10, 3]], shape: [-1, -0.2, 1, -0.2, 1, 0, -1, 0], skin: 'steel', speed: 2, drive: { type: 'signal', signal: 's' } });
    });
    const s = start(l);
    run(s, 120, () => [mk(0)]);
    expect(s.view().signals.s).toBe(1);
    expect(s.view().mechs[1].value).toBeCloseTo(1, 5);
    run(s, 200, () => [mk(0.8, 0.3)]);
    expect(s.view().signals.s).toBe(0);
    expect(s.view().mechs[1].value).toBeLessThan(0.1);
    s.free();
  });
  it('la dynamo se charge en accélérant sur les rouleaux, roue avant calée', () => {
    const l = testLevel((b) => {
      // fosse : rouleaux sous la roue arrière, cale devant la roue avant
      b.pen(-12, 0, 'concrete').flat(10.8).downTo(-9);
      b.pen(-1.2, -0.5, 'concrete').flat(1.2).downTo(-9);
      b.pen(0, 0, 'concrete').flat(1.12).line(0.12, 0.42).flat(0.3).line(0.5, -0.42).flat(40).downTo(-9);
      b.dyno({ x: -0.62, y: 0, signal: 'd' });
    });
    const s = start(l);
    run(s, 40, () => [mk(0)]);
    expect(s.view().signals.d).toBe(0);
    run(s, 170, () => [mk(1, 0.6)]);
    const v = s.view();
    expect(v.signals.d).toBeGreaterThan(0.95);
    expect(v.bikes[0].status).toBe('riding');
    expect(Math.abs(v.bikes[0].chassis.x)).toBeLessThan(0.6);
    run(s, 240, () => [mk(0)]);
    expect(s.view().signals.d).toBeLessThan(0.1);
    s.free();
  });
  it('la nacelle descend sous la moto et l’autre monte', () => {
    const l = testLevel((b) => {
      b.pen(-12, 0, 'concrete').flat(10).downTo(-9);
      b.balance({ a: [0, 0], b: [6, 0], w: 3.4, travel: 1.5 });
    });
    const s = start(l);
    run(s, 200, () => [mk(0)]);
    const m = s.view().mechs[0];
    expect(m.pose.y).toBeLessThan(-1.4);
    expect(m.pose2!.y).toBeGreaterThan(1.4);
    expect(s.view().bikes[0].status).toBe('riding');
    s.free();
  });
  it('un bloc lourd résiste à une moto et cède à deux', () => {
    const make = () =>
      testLevel(
        (b) => {
          flat(b);
          b.prop({ kind: 'block', x: 5.2, y: 0.71, w: 1.4, mass: 165, friction: 1.0, skin: 'steel' });
        },
        'coop',
        { spawn: [2, 0], spawnB: [-1.2, 0] },
      );
    const push = (n: 1 | 2) => {
      const s = start(make(), 2);
      run(s, 60, () => [mk(0.5, 0.5), mk(0)]);
      const x0 = s.view().props[0].x;
      run(s, 300, () => [mk(1, 0.8), n === 2 ? mk(1, 0.8) : mk(0, 0, 1)]);
      const d = s.view().props[0].x - x0;
      s.free();
      return d;
    };
    const one = push(1);
    const two = push(2);
    console.log('poussée seul', one.toFixed(2), 'à deux', two.toFixed(2));
    expect(two).toBeGreaterThan(3);
    expect(two).toBeGreaterThan(one * 4);
  });
  it('le checkpoint d’équipe attend les deux joueurs', () => {
    const l = testLevel((b) => { flat(b); b.checkpoint(12, 0, { spawn: [12, 0], spawnB: [9, 0] }); }, 'coop');
    const s = start(l, 2);
    run(s, 170, () => [mk(0.8, 0.3), mk(0, 0, 0.4)]);
    expect(s.view().bikes[0].checkpoint).toBe(0);
    expect(s.view().teamCheckpoint).toBe(-1);
    run(s, 260, () => [mk(0, 0, 0.4), mk(0.8, 0.3)]);
    expect(s.view().teamCheckpoint).toBe(0);
    s.free();
  });
  it('les motos se poussent mais ne se bloquent pas au départ', () => {
    const s = start(testLevel((b) => flat(b), 'race'), 2);
    expect(s.view().bikes[0].solid).toBe(false);
    run(s, 60, () => [mk(1, 0.3), mk(0, 0, 1)]);
    expect(s.view().bikes[0].solid).toBe(true);
    const ev = run(s, 300, () => [mk(0, 0, 0.6), mk(1, 0.4)]);
    expect(ev.some((e) => e.type === 'bump')).toBe(true);
    s.free();
  });
});
