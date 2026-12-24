import { initPhysics, Sim, COUNTDOWN_TICKS } from '../../src/shared/sim/sim';
import { Builder } from '../../src/shared/levels/builder';
import { mk } from '../../src/shared/input';
await initPhysics();
const b = new Builder(); b.pen(-6, 0, 'concrete').flat(24).kicker(6, 25, 40).line(20, 20 * 0.466).downTo(-9);
const l = b.build({ id: 't', world: 'docks', index: 1, kind: 'race', name: { fr: '', en: '' }, hint: { fr: '', en: '' }, spawn: [0, 0], finish: { x: 500, y: -20, w: 6, h: 60 }, killY: -8, medals: { gold: 1, silver: 2, bronze: 3 } });
const s = new Sim(l, [{ bike: 'mistral' }]) as any; for (let i = 0; i < COUNTDOWN_TICKS; i++) s.step([mk(0)]);
const h = s.bikes[0];
const px = () => { let p = 0; const o: any = {}; for (const k of ['chassis', 'axleR', 'axleF', 'wheelR', 'wheelF', 'rider']) { const b = s.body(h[k]); const v = b.linvel(); p += b.mass() * v.x; o[k] = `${v.x.toFixed(1)},${v.y.toFixed(1)}`; } return { p: p.toFixed(0), ...o }; };
for (let t = 0; t < 145; t++) { s.step([mk(1, 0.2)]);
  if (t >= 122) { const c = s.view().bikes[0]; const q = px(); const con: string[] = [];
    for (const [n, col] of [['R', h.colWheelR], ['F', h.colWheelF]] as const) { const C = s.world.getCollider(col); s.world.contactPairsWith(C, (o: any) => s.world.contactPair(C, o, (m: any, fl: boolean) => { const nn = m.normal(); for (let k = 0; k < m.numContacts(); k++) con.push(`${n}(${(fl ? nn.x : -nn.x).toFixed(2)},${(fl ? nn.y : -nn.y).toFixed(2)}) d${m.contactDist(k).toFixed(3)} i${m.contactImpulse(k).toFixed(0)} t${m.contactTangentImpulse(k).toFixed(0)}`); })); }
    console.log(t, 'x', c.chassis.x.toFixed(2), 'px', q.p, 'ch', q.chassis, 'wR', q.wheelR, 'wF', q.wheelF, 'spinR', c.rearSpin.toFixed(0), 'spinF', (-s.body(h.wheelF).angvel()).toFixed(0), con.join(' | ')); } }
