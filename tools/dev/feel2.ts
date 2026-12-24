import { initPhysics, Sim, COUNTDOWN_TICKS } from '../../src/shared/sim/sim';
import { mk } from '../../src/shared/input';
import { BIKE_IDS } from '../../src/shared/bikes';
import type { LevelDef, BikeId } from '../../src/shared/types';
await initPhysics();
export const flat = (pts: number[], extra: Partial<LevelDef> = {}): LevelDef => ({
  id: 't', world: 'docks', index: 1, kind: 'race', name: { fr: '', en: '' }, hint: { fr: '', en: '' },
  spawn: [0, 0], solids: [{ pts, skin: 'concrete' }], mechs: [], props: [], checkpoints: [],
  finish: { x: 9999, y: 0, w: 1, h: 1 }, killY: -50, kills: [], decor: [], medals: { gold: 1, silver: 2, bronze: 3 },
  bounds: { x0: 0, x1: 1, y0: 0, y1: 1 }, ...extra,
});
const G = (top: number[]) => [...top, top[top.length - 2], -30, top[0], -30];
const deg = (a: number) => ((a * 180) / Math.PI).toFixed(0);
const run = (lvl: LevelDef, bike: BikeId, f: (t: number, s: Sim) => number, n: number, log: number) => {
  const s = new Sim(lvl, [{ bike }]);
  for (let i = 0; i < COUNTDOWN_TICKS; i++) s.step([mk(0)]);
  const out: string[] = [], ev: string[] = [];
  let turn = 0, pa = 0;
  for (let t = 0; t < n; t++) {
    s.step([f(t, s)]);
    const b = s.view().bikes[0]; let d = b.chassis.a - pa; if (d > 3) d -= 6.283; if (d < -3) d += 6.283; turn += d; pa = b.chassis.a;
    ev.push(...s.events.filter((e) => e.type !== 'go').map((e) => `${e.type}@${t}${e.value !== undefined ? '=' + e.value.toFixed(1) : ''}`));
    if (t % log === 0) out.push(`${b.chassis.x.toFixed(1)}/${b.chassis.y.toFixed(1)}/${deg(turn)}°/v${b.speed.toFixed(0)}`);
  }
  s.free();
  return out.join(' ') + '  ' + ev.join(' ');
};
const F = flat(G([-20, 0, 400, 0]));
for (const bike of BIKE_IDS) {
  console.log('=====', bike);
  console.log('gaz+arrière arrêt :', run(F, bike, () => mk(1, -1), 120, 10));
  console.log('gaz+arrière lancé :', run(F, bike, (t) => (t < 60 ? mk(1, 0.3) : mk(1, -1)), 180, 15));
  console.log('gaz neutre arrêt  :', run(F, bike, () => mk(1, 0), 60, 10));
  // tenir une roue arrière avec un pilote simple
  console.log('wheelie tenu      :', run(F, bike, (_t, s) => { const b = s.view().bikes[0]; const a = b.chassis.a; return a > 0.55 ? mk(0.2, 0.5) : mk(0.9, -1); }, 300, 25));
  const J = flat(G([-20, 0, 14, 0, 18, 0.8, 21, 2, 23, 3.1, 23.01, -14, 200, -14]));
  console.log('salto arrière     :', run(J, bike, (_t, s) => (s.view().bikes[0].chassis.x < 23 ? mk(1, 0.2) : mk(0.0, -1)), 200, 10));
  console.log('salto avant       :', run(J, bike, (_t, s) => (s.view().bikes[0].chassis.x < 23 ? mk(1, 0.2) : mk(0, 1)), 200, 10));
  console.log('neutre            :', run(J, bike, (_t, s) => (s.view().bikes[0].chassis.x < 23 ? mk(1, 0.2) : mk(0, 0)), 200, 10));
  // marche de 0.6 m
  for (const h of [0.4, 0.6, 0.8, 1.0]) console.log('marche', h, run(flat(G([-20, 0, 12, 0, 12.01, h, 60, h])), bike, (_t, s) => { const x = s.view().bikes[0].chassis.x; return x < 8.5 ? mk(0.7, 0.2) : x < 11.6 ? mk(1, -1) : mk(1, 0.8); }, 200, 199));
  console.log('petit bond        :', run(F, bike, (t) => (t < 40 ? mk(0.5, 0) : t < 55 ? mk(0, 1) : t < 75 ? mk(1, -1) : mk(0.4, 0.9)), 120, 5));
}
