/** Banc d'essai de conduite : accélération, cabrage, pente max, saut, rotation en l'air. */
import { initPhysics, Sim, COUNTDOWN_TICKS } from '../../src/shared/sim/sim';
import { mk } from '../../src/shared/input';
import { BIKE_IDS } from '../../src/shared/bikes';
import type { LevelDef, BikeId } from '../../src/shared/types';
await initPhysics();
const flat = (pts: number[], extra: Partial<LevelDef> = {}): LevelDef => ({
  id: 't', world: 'docks', index: 1, kind: 'race', name: { fr: '', en: '' }, hint: { fr: '', en: '' },
  spawn: [0, 0], solids: [{ pts, skin: 'concrete' }], mechs: [], props: [], checkpoints: [],
  finish: { x: 9999, y: 0, w: 1, h: 1 }, killY: -50, kills: [], decor: [], medals: { gold: 1, silver: 2, bronze: 3 },
  bounds: { x0: 0, x1: 1, y0: 0, y1: 1 }, ...extra,
});
const ground = (top: number[]) => [...top, top[top.length - 2], -20, top[0], -20];
const run = (lvl: LevelDef, bike: BikeId, f: (t: number, s: Sim) => number, n: number, log = 0) => {
  const s = new Sim(lvl, [{ bike }]);
  for (let i = 0; i < COUNTDOWN_TICKS; i++) s.step([mk(0)]);
  const out: string[] = [];
  let ev: string[] = [];
  for (let t = 0; t < n; t++) {
    s.step([f(t, s)]);
    ev.push(...s.events.filter((e) => e.type !== 'go').map((e) => `${e.type}@${t}${e.value !== undefined ? '=' + e.value.toFixed(1) : ''}`));
    if (log && t % log === 0) { const b = s.view().bikes[0]; out.push(`t${t} x${b.chassis.x.toFixed(1)} y${b.chassis.y.toFixed(2)} a${((b.chassis.a * 180) / Math.PI).toFixed(0)} v${b.speed.toFixed(1)} rid${(((b.rider.a - b.chassis.a) * 180) / Math.PI).toFixed(0)} slip${b.slip.toFixed(1)} ${b.rearGround ? 'R' : '-'}${b.frontGround ? 'F' : '-'}`); }
  }
  const b = s.view().bikes[0]; s.free();
  return { b, out, ev };
};
for (const bike of BIKE_IDS) {
  console.log('=====', bike);
  let r = run(flat(ground([-20, 0, 300, 0])), bike, () => mk(0), 60, 30); console.log('repos', r.out.join(' | '), r.ev.join(' '));
  r = run(flat(ground([-20, 0, 300, 0])), bike, () => mk(1), 150, 25); console.log('plein gaz neutre\n ', r.out.join('\n  '), r.ev.join(' '));
  r = run(flat(ground([-20, 0, 300, 0])), bike, () => mk(1, 0.6), 120, 30); console.log('plein gaz avant', r.out.map((x) => x.split(' ').slice(3, 5).join(' ')).join(' | '), r.ev.join(' '));
  r = run(flat(ground([-20, 0, 300, 0])), bike, (t) => (t < 100 ? mk(1, 0.6) : mk(0, 0, 1)), 220, 20); console.log('frein', r.out.slice(4).map((x) => x.split(' ').slice(1, 5).join(' ')).join(' | '), r.ev.join(' '));
  for (const deg of [25, 35, 42, 50, 58]) {
    const k = Math.tan((deg * Math.PI) / 180);
    r = run(flat(ground([-20, 0, 6, 0, 7, k * 0.35, 8, k * 1.1, 8 + 40 / Math.sqrt(1 + k * k), k * 1.1 + (40 * k) / Math.sqrt(1 + k * k)])), bike, (t) => mk(1, 0.9), 260);
    console.log('pente', deg, 'x', r.b.chassis.x.toFixed(1), 'v', r.b.speed.toFixed(1), r.ev.join(' '));
  }
  r = run(flat(ground([-20, 0, 20, 0, 24, 0.5, 28, 1.8, 29, 2.2, 29.01, -10, 200, -10]), { spawn: [0, 0] }), bike, (t, s) => { const v = s.view().bikes[0]; return v.chassis.x < 29 ? mk(1, 0.5) : mk(0, -1); }, 190, 10);
  console.log('saut arrière', r.out.slice(8).map((x) => x.split(' ').slice(1, 5).join(' ')).join(' | '), r.ev.join(' '));
}
