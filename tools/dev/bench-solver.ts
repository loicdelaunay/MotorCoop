import { initPhysics } from '../../src/shared/sim/sim';
import { Builder } from '../../src/shared/levels/builder';
import { solve, raceGoal, replay } from '../lib/solver';
import { BIKE_IDS } from '../../src/shared/bikes';
await initPhysics();
const L = (f: (b: Builder) => number) => { const b = new Builder(); const end = f(b); return b.build({ id: 't', world: 'docks', index: 1, kind: 'race', name: { fr: '', en: '' }, hint: { fr: '', en: '' }, spawn: [0, 0], finish: { x: end, y: -20, w: 6, h: 60 }, killY: -8, medals: { gold: 1, silver: 2, bronze: 3 } }); };
const only = process.argv[2]; const tests: [string, (b: Builder) => number][] = [
  ...[0.5, 0.8, 1.1, 1.4, 1.8].map((h) => [`marche ${h}`, (b: Builder) => { b.pen(-6, 0, 'concrete').flat(18).step(h).flat(14).downTo(-6); return 22; }] as [string, (b: Builder) => number]),
  ...[6, 9, 12, 15].map((g) => [`trou ${g} (tremplin 25°)`, (b: Builder) => { b.pen(-6, 0, 'concrete').flat(24).kicker(6, 25).downTo(-9); b.pen(24 + g, 1, 'concrete').flat(20).downTo(-9); return 24 + g + 14; }] as [string, (b: Builder) => number]),
  ...[45, 55, 65].map((d) => [`mur courbe ${d}°`, (b: Builder) => { b.pen(-6, 0, 'concrete').flat(22).kicker(5, d).flat(12).downTo(-9); return 26; }] as [string, (b: Builder) => number]),
  ['bosses', (b) => { b.pen(-6, 0, 'dirt').flat(14).bumps(6, 2.6, 0.6).flat(14).downTo(-9); return 32; }],
  ['tonneaux', (b) => { b.pen(-6, 0, 'concrete').flat(46).downTo(-9); for (let i = 0; i < 4; i++) b.disc(10 + i * 4, 0.3, 0.6 + i * 0.12, 'spool'); return 34; }],
];
for (const [name, f] of tests.filter((t) => !only || t[0].startsWith(only))) {
  const out: string[] = [];
  for (const bike of BIKE_IDS) {
    const l = L(f); const t0 = performance.now();
    const s = solve(l, [{ bike }], [{ ...raceGoal(), maxTicks: 60 * 6 }], { beam: 14 });
    const r = s.ok ? replay(l, [{ bike }], s.tracks) : null;
    out.push(`${bike}: ${s.ok ? (s.ticks / 60).toFixed(1) + 's' + (r!.sim.results()[0].ticks === s.ticks ? '' : ' REJEU DIFFÉRENT') : `non (x=${s.best.x.toFixed(1)})`} [${((performance.now() - t0) / 1000).toFixed(0)}s]`);
    r?.sim.free();
  }
  console.log(name.padEnd(26), out.join('   '));
}
