/**
 * Vérifie avec le bot que les niveaux sont faisables et enregistre une preuve rejouable.
 *   npx tsx tools/solve.ts docks-1 [--bike puce] [--beam 24]
 * Chaque niveau à deux fournit son plan de coopération dans tools/plans.ts.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { initPhysics } from '../src/shared/sim/sim';
import { LEVELS } from '../src/shared/levels';
import { BIKE_IDS } from '../src/shared/bikes';
import { encodeTrack } from '../src/shared/input';
import { levelHash } from '../src/shared/api';
import type { BikeId } from '../src/shared/types';
import { raceGoal, solve } from './lib/solver';
import { PLANS } from './plans';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
const ids = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
await initPhysics();
mkdirSync('tests/proofs', { recursive: true });
let bad = 0;
for (const l of LEVELS.filter((x) => !ids.length || ids.includes(x.id))) {
  const beam = Number(opt('beam') ?? 24);
  const duo = l.kind !== 'race';
  const bikes = opt('bike') ? [opt('bike') as BikeId] : duo ? (['mistral'] as BikeId[]) : BIKE_IDS;
  for (const bike of bikes) {
    const setups = duo ? [{ bike }, { bike }] : [{ bike }];
    const goals = duo ? PLANS[l.id] : [raceGoal()];
    if (!goals) {
      console.log(`${l.id} : aucun plan dans tools/plans.ts`);
      bad++;
      continue;
    }
    const t0 = performance.now();
    const s = solve(l, setups, goals, { beam, log: (m) => console.log(`   ${m}`) });
    console.log(`${l.id} ${bike} : ${s.ok ? `${(s.ticks / 60).toFixed(2)} s` : `ÉCHEC à x=${s.best.x.toFixed(1)} y=${s.best.y.toFixed(1)}`} (calcul ${((performance.now() - t0) / 1000).toFixed(0)} s)`);
    if (!s.ok) bad++;
    else {
      const f = `tests/proofs/${l.id}.json`;
      const old = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
      const hash = levelHash(l);
      const runs = old?.hash === hash ? old.runs : {};
      runs[bike] = { ticks: s.ticks, tracks: s.tracks.map((t) => encodeTrack(t)) };
      writeFileSync(f, JSON.stringify({ hash, runs }) + '\n');
    }
  }
}
process.exit(bad ? 1 : 0);
