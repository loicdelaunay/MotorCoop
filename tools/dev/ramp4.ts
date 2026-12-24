import { initPhysics, Sim, COUNTDOWN_TICKS } from '../../src/shared/sim/sim';
import { Builder } from '../../src/shared/levels/builder';
import { mk } from '../../src/shared/input';
await initPhysics();
const lv = (n: number) => { const b = new Builder(); b.pen(-6, 0, 'concrete').flat(24).kicker(6, 25, n).line(20, 20 * 0.466).downTo(-9); return b.build({ id: 't', world: 'docks', index: 1, kind: 'race', name: { fr: '', en: '' }, hint: { fr: '', en: '' }, spawn: [0, 0], finish: { x: 500, y: -20, w: 6, h: 60 }, killY: -8, medals: { gold: 1, silver: 2, bronze: 3 } }); };
for (const n of [12, 40]) for (const f of [30, 60, 120, 240]) for (const sub of [1, 2]) for (const it of [4, 8]) {
  const s = new Sim(lv(n), [{ bike: 'mistral' }]) as any; const ip = s.world.integrationParameters; ip.contact_natural_frequency = f; s.world.numSolverIterations = it; 
  if (sub === 2) { s.world.timestep = 1 / 120; const st = s.world.step.bind(s.world); s.world.step = () => { st(); st(); }; }
  for (let i = 0; i < COUNTDOWN_TICKS; i++) s.step([mk(0)]);
  const h = s.bikes[0]; const sink = () => s.body(h.wheelR).translation().y - 0.335;
  const s0 = sink(); let v18 = 0, v24 = 0, s1 = 0, ms = performance.now();
  for (let t = 0; t < 220; t++) { s.step([mk(1, 0.2)]); const c = s.view().bikes[0]; const v = Math.hypot(c.vx, c.vy); if (c.chassis.x < 17) { v18 = v; s1 = sink(); } if (c.chassis.x < 24) v24 = v; }
  ms = (performance.now() - ms) / 220;
  console.log(`facettes ${n} freq ${f} sous-pas ${sub} iter ${it} | enfoncement arrêt ${(s0 * 1000).toFixed(1)}mm lancé ${(s1 * 1000).toFixed(1)}mm | v avant ${v18.toFixed(1)} haut ${v24.toFixed(1)} | ${ms.toFixed(2)}ms`);
}
