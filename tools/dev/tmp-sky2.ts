import { readFileSync, writeFileSync } from 'node:fs';
import { initPhysics } from '../../src/shared/sim/sim';
import { LEVELS } from '../../src/shared/levels';
import { encodeTrack } from '../../src/shared/input';
import { levelHash } from '../../src/shared/api';
import { raceGoal, replay } from '../lib/solver';
import { solve } from './foundry-solver';
await initPhysics();
const l = LEVELS.find((x) => x.id === 'skyline-2')!;
const beam = Number(process.argv[2]);
const s = solve(l, [{ bike: 'puce' }], [raceGoal()], { beam, hold: Number(process.argv[3] ?? 9) } as never);
console.log(beam, process.argv[3], s.ok ? (s.ticks / 60).toFixed(2) : `échec x=${s.best.x.toFixed(1)}`);
if (s.ok) { const r = replay(l, [{ bike: 'puce' }], s.tracks); if (r.sim.results()[0].ticks === s.ticks) { const f = 'tests/proofs/skyline-2.json'; const p = JSON.parse(readFileSync(f, 'utf8')); if (p.hash === levelHash(l)) { p.runs.puce = { ticks: s.ticks, tracks: s.tracks.map((t) => encodeTrack(t)) }; writeFileSync(f, JSON.stringify(p) + '\n'); console.log('preuve enregistrée'); } } }
