import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { levelHash } from '../src/shared/api';
import { decodeTrack, mk } from '../src/shared/input';
import { LEVELS } from '../src/shared/levels';
import { COUNTDOWN_TICKS, initPhysics, Sim } from '../src/shared/sim/sim';
import type { BikeId, LevelDef } from '../src/shared/types';

beforeAll(() => initPhysics());

it('campagne complète : 3 mondes de 4 niveaux', () => {
  expect(LEVELS.map((l) => l.id)).toEqual(['docks', 'foundry', 'skyline'].flatMap((w) => [1, 2, 3, 4].map((i) => `${w}-${i}`)));
  expect(LEVELS.map((l) => l.kind)).toEqual(Array(3).fill(['race', 'race', 'coop', 'mixed']).flat());
});

describe.each(LEVELS.map((l) => [l.id, l] as const))('%s', (id, l) => {
  const file = new URL(`./proofs/${id}.json`, import.meta.url);

  it('le bot sait le finir, et la preuve se rejoue au tick près', () => {
    expect(existsSync(file), `preuve manquante : npm run solve ${id}`).toBe(true);
    const proof = JSON.parse(readFileSync(file, 'utf8')) as { hash: string; runs: Record<string, { ticks: number; tracks: string[] }> };
    expect(proof.hash, `niveau modifié depuis la preuve : npm run solve ${id}`).toBe(levelHash(l));
    const bikes = Object.keys(proof.runs) as BikeId[];
    // une course doit être faisable avec les trois motos
    if (l.kind === 'race') expect(bikes.sort()).toEqual(['mistral', 'mule', 'puce']);
    else expect(bikes.length).toBeGreaterThan(0);
    for (const bike of bikes) {
      const run = proof.runs[bike];
      const tracks = run.tracks.map((t) => decodeTrack(t));
      const s = new Sim(l, tracks.map(() => ({ bike })));
      for (let t = 0; t < tracks[0].length && !s.over; t++) s.step(tracks.map((k) => k[t]));
      const r = s.results();
      s.free();
      expect(r.every((p) => p.ticks > 0), `${bike} n'arrive plus`).toBe(true);
      expect(Math.max(...r.map((p) => p.ticks))).toBe(run.ticks);
    }
    const ref = (proof.runs.mistral ?? proof.runs[bikes[0]]).ticks / 60;
    expect(l.medals.gold).toBeGreaterThan(ref);
    expect(l.medals.silver).toBeGreaterThan(l.medals.gold);
    expect(l.medals.bronze).toBeGreaterThan(l.medals.silver);
  });

  it('on réapparaît debout et sur place à chaque checkpoint, quel que soit le joueur et la moto', () => {
    const spots: [string, [number, number]][] = [['départ', l.spawn]];
    if (l.spawnB) spots.push(['départ J2', l.spawnB]);
    l.checkpoints.forEach((c, i) => {
      spots.push([`checkpoint ${i}`, c.spawn ?? [c.x, c.y]]);
      if (l.kind !== 'race') {
        expect(c.spawnB, `checkpoint ${i} sans place pour le second joueur`).toBeDefined();
        const a = c.spawn ?? [c.x, c.y];
        expect(Math.abs(a[0] - c.spawnB![0]), `checkpoint ${i} : places trop proches`).toBeGreaterThanOrEqual(2.4);
      }
      if (c.spawnB) spots.push([`checkpoint ${i} J2`, c.spawnB]);
    });
    for (const [name, at] of spots) {
      const here: LevelDef = { ...l, spawn: at };
      for (const bike of ['puce', 'mule'] as const) {
        const s = new Sim(here, [{ bike }]);
        for (let t = 0; t < COUNTDOWN_TICKS + 90; t++) s.step([mk(0)]);
        const b = s.view().bikes[0];
        s.free();
        expect(b.status, `${name} (${bike}) : ${JSON.stringify(at)}`).not.toBe('crashed');
        expect(b.faults, `${name} (${bike}) : chute`).toBe(0);
        expect(Math.hypot(b.chassis.x - at[0], b.chassis.y - 0.6 - at[1]), `${name} (${bike}) : la moto roule ou tombe`).toBeLessThan(1.2);
      }
    }
  });

  it('textes bilingues et décor rangés dans les limites', () => {
    for (const s of [l.name, l.hint, ...l.checkpoints.map((c) => c.label).filter((x) => x !== undefined)]) {
      expect(s.fr.length).toBeGreaterThan(2);
      expect(s.en.length).toBeGreaterThan(2);
    }
    expect(l.finish.x).toBeGreaterThan(l.spawn[0]);
    expect(l.finish.x + l.finish.w).toBeLessThanOrEqual(l.bounds.x1 + 0.01);
    for (const n of [...l.solids.flatMap((s) => s.pts), ...l.mechs.flatMap((m) => ('shape' in m ? m.shape : []))])
      expect(Math.abs(n * 1000 - Math.round(n * 1000)), 'coordonnée non arrondie au millimètre').toBeLessThan(1e-6);
  });
});
