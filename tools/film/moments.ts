/** Repérage : ce qui se passe, quand, dans les preuves du bot.  npx tsx tools/film/moments.ts <niveau> [moto] */
import { readFileSync } from 'node:fs';
import { initPhysics, Sim } from '../../src/shared/sim/sim';
import { levelById } from '../../src/shared/levels';
import { decodeTrack } from '../../src/shared/input';
import type { BikeId } from '../../src/shared/types';
await initPhysics();
const [id, only] = process.argv.slice(2);
const l = levelById(id)!;
const p = JSON.parse(readFileSync(`tests/proofs/${id}.json`, 'utf8'));
for (const [bike, r] of Object.entries(p.runs) as [BikeId, { tracks: string[] }][]) {
  if (only && bike !== only) continue;
  const tr = r.tracks.map((t) => decodeTrack(t));
  const s = new Sim(l, tr.map(() => ({ bike })));
  console.log('==', id, bike, 'ticks', tr[0].length, 'mécanismes', l.mechs.map((m) => m.kind + '@' + Math.round('x' in m ? m.x : 'path' in m ? m.path[0][0] : 'a' in m ? m.a[0] : m.from[0])).join(' '));
  const air = tr.map(() => 0);
  for (let t = 0; t < tr[0].length && !s.over; t++) {
    s.step(tr.map((k) => k[t]));
    const v = s.view();
    v.bikes.forEach((b, i) => {
      if (b.airTicks === 0 && air[i] > 34) console.log(`${s.tick} vol J${i + 1} ${air[i]} ticks jusqu'à x=${b.chassis.x.toFixed(0)} y=${b.chassis.y.toFixed(1)}`);
      air[i] = b.airTicks;
    });
    for (const e of s.events) if (['checkpoint', 'finish', 'flip', 'plateOn', 'moveStart', 'crash', 'bump'].includes(e.type)) console.log(s.tick, e.type, e.player !== undefined ? 'J' + (e.player + 1) : '', e.id ?? '', e.value?.toFixed(1) ?? '', `x=${e.x.toFixed(0)}`, '|', v.bikes.map((b) => `${b.chassis.x.toFixed(0)},${b.chassis.y.toFixed(0)}`).join(' / '));
  }
  s.free();
}
