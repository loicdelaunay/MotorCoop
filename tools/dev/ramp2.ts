import { initPhysics, Sim, COUNTDOWN_TICKS } from '../../src/shared/sim/sim';
import { Builder } from '../../src/shared/levels/builder';
import { mk } from '../../src/shared/input';
await initPhysics();
const meta = { id: 't', world: 'docks' as const, index: 1, kind: 'race' as const, name: { fr: '', en: '' }, hint: { fr: '', en: '' }, spawn: [0, 0] as [number, number], finish: { x: 500, y: -20, w: 6, h: 60 }, killY: -8, medals: { gold: 1, silver: 2, bronze: 3 } };
const make = (mode: string) => { const b = new Builder(); const p = b.pen(-6, 0, 'concrete').flat(24).kicker(6, 25, mode === 'fin' ? 40 : 0).line(20, 20 * 0.466); if (mode === 'quads') { for (let i = 1; i < p.pts.length; i++) { const [x0, y0] = p.pts[i - 1], [x1, y1] = p.pts[i]; b.poly([[x0, y0], [x1, y1], [x1, y1 - 3], [x0, y0 - 3]], 'concrete'); } } else p.downTo(-9); return b.build(meta); };
for (const mode of ['trimesh', 'quads', 'fin']) { const s = new Sim(make(mode), [{ bike: 'mistral' }]); for (let i = 0; i < COUNTDOWN_TICKS; i++) s.step([mk(0)]); const o = []; for (let t = 0; t < 200; t++) { s.step([mk(1, 0.2)]); const c = s.view().bikes[0]; if (t >= 118 && t < 150 && t % 2 === 0) o.push(`${c.chassis.x.toFixed(1)}:${Math.hypot(c.vx, c.vy).toFixed(1)}${c.rearGround ? 'R' : '-'}${c.frontGround ? 'F' : '-'}/${(c.front.a % 6.28).toFixed(1)}`); } console.log(mode, o.join(' ')); }
