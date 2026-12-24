import { initPhysics, Sim, COUNTDOWN_TICKS } from '../../src/shared/sim/sim';
import { Builder } from '../../src/shared/levels/builder';
import { mk } from '../../src/shared/input';
await initPhysics();
const g = 6; const b = new Builder(); b.pen(-6, 0, 'concrete').flat(24).kicker(6, 25).downTo(-9); b.pen(24 + g, 1, 'concrete').flat(30).downTo(-9);
const l = b.build({ id: 't', world: 'docks', index: 1, kind: 'race', name: { fr: '', en: '' }, hint: { fr: '', en: '' }, spawn: [0, 0], finish: { x: 50, y: -20, w: 6, h: 60 }, killY: -8, medals: { gold: 1, silver: 2, bronze: 3 } });
console.log(l.solids[1].pts.slice(0, 8), l.solids[0].pts.slice(-6));
for (const lean of [0, 0.5, -0.5]) {
  const s = new Sim(l, [{ bike: 'mistral' }]); for (let i = 0; i < COUNTDOWN_TICKS; i++) s.step([mk(0)]);
  for (let t = 0; t < 260; t++) { const v = s.view().bikes[0]; s.step([v.chassis.x < 24 ? mk(1, 0.2) : mk(0.3, lean)]); const c = s.view().bikes[0]; if (c.chassis.x > 22 && t % 4 === 0 && c.chassis.x < 40) console.log(lean, t, c.chassis.x.toFixed(1), c.chassis.y.toFixed(2), (c.chassis.a * 57.3).toFixed(0), 'v', c.speed.toFixed(1), c.rearGround, c.frontGround, c.status); for (const e of s.events) if (e.type !== 'go') console.log('   ', e.type, e.value); }
}
