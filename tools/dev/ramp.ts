import { initPhysics, Sim, COUNTDOWN_TICKS } from '../../src/shared/sim/sim';
import { Builder } from '../../src/shared/levels/builder';
import { mk } from '../../src/shared/input';
await initPhysics();
const b = new Builder(); b.pen(-6, 0, 'concrete').flat(24).kicker(6, 25).line(20, 20 * 0.466).downTo(-9);
const l = b.build({ id: 't', world: 'docks', index: 1, kind: 'race', name: { fr: '', en: '' }, hint: { fr: '', en: '' }, spawn: [0, 0], finish: { x: 500, y: -20, w: 6, h: 60 }, killY: -8, medals: { gold: 1, silver: 2, bronze: 3 } });
const s = new Sim(l, [{ bike: 'mistral' }]); for (let i = 0; i < COUNTDOWN_TICKS; i++) s.step([mk(0)]);
for (let t = 0; t < 210; t++) { s.step([mk(1, 0.2)]); const c = s.view().bikes[0]; const w: any = (s as any); const h = w.bikes[0];
  const j = (a: number) => { const ax = w.body(a).translation(), ch = c.chassis; const dx = ax.x - ch.x, dy = ax.y - ch.y; const co = Math.cos(ch.a), si = Math.sin(ch.a); return (-dx * si + dy * co + 0.27).toFixed(3); };
  if (t % 6 === 0 && t > 60) console.log(t, 'x', c.chassis.x.toFixed(1), 'v', c.speed.toFixed(2), 'spin', (c.rearSpin * 0.335).toFixed(1), 'slip', c.slip.toFixed(1), 'a', (c.chassis.a * 57.3).toFixed(0), 'suspR', j(h.axleR), 'suspF', j(h.axleF), c.rearGround ? 'R' : '-', c.frontGround ? 'F' : '-'); }
