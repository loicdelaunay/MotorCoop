/**
 * Classement en équipe. Les vrais niveaux à deux sont longs et bougent souvent : on en fabrique deux,
 * plats et courts, et on rejoue dans le processus du test au lieu du worker (qui ne verrait pas le
 * remplacement).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { LevelDef, LevelKind } from '../src/shared/types';

vi.mock('../src/shared/levels', async () => {
  const { testLevel } = await import('./helpers');
  const make = (id: string, kind: LevelKind): LevelDef =>
    testLevel((b) => b.pen(-12, 0, 'concrete').flat(90).downTo(-9), kind, { id, spawnB: [-3, 0], finish: { x: 25, y: -3, w: 6, h: 12 } });
  const LEVELS = [make('docks-3', 'coop'), make('docks-4', 'mixed')];
  return { LEVELS, levelById: (id: string) => LEVELS.find((l) => l.id === id) };
});

const { createApp } = await import('../src/server/app');
const { loadConfig } = await import('../src/server/config');
const { replay } = await import('../src/server/replay');
const { Verifier } = await import('../src/server/verifier');
const { levelHash } = await import('../src/shared/api');
const { decodeTrack, encodeTrack, mk } = await import('../src/shared/input');
const { LEVELS } = await import('../src/shared/levels');
const { initPhysics, Sim } = await import('../src/shared/sim/sim');

const dataDir = mkdtempSync(join(tmpdir(), 'motorcoop-duo-'));
class InProcess extends Verifier {
  override verify(job: { level: string; bikes: ('puce' | 'mistral' | 'mule')[]; tracks: string[] }) {
    return replay({ ...job, budgetMs: 20_000 });
  }
}
const app = await createApp({ ...loadConfig({}), dataDir }, { verifier: new InProcess() });
let base = '';
beforeAll(async () => {
  await initPhysics();
  await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/moto-coop/api`;
});
afterAll(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Joue pour de vrai : chacun part à son heure, puis roule doucement jusqu'à l'arrivée. */
function play(level: LevelDef, starts: number[]) {
  const sim = new Sim(level, starts.map(() => ({ bike: 'mule' as const })));
  const tracks: number[][] = starts.map(() => []);
  for (let t = 0; t < 1500 && !sim.over; t++) {
    const bits = starts.map((s) => (t < 180 + s ? mk(0) : mk(0.7, 0.3)));
    bits.forEach((b, i) => tracks[i].push(b));
    sim.step(bits);
  }
  const results = sim.results();
  sim.free();
  return { results, tracks: tracks.map(encodeTrack) };
}
const send = async (level: LevelDef, tracks: string[], names = ['Ana', 'Bob']) => {
  const body = JSON.stringify({ level: level.id, hash: levelHash(level), names: names.slice(0, tracks.length), bikes: tracks.map(() => 'mule'), tracks });
  const r = await fetch(`${base}/scores`, { method: 'POST', body });
  return { status: r.status, json: await r.json() };
};

it('classe une équipe au temps du dernier arrivé', async () => {
  for (const level of LEVELS) {
    const { results, tracks } = play(level, [0, 90]);
    const last = Math.max(...results.map((r) => r.ticks));
    expect(Math.min(...results.map((r) => r.ticks))).toBeGreaterThan(0);
    expect(last).toBeGreaterThan(results[0].ticks); // le second est parti plus tard
    expect(await send(level, tracks), level.id).toEqual({ status: 200, json: { id: expect.any(String), rank: 1, ticks: last, faults: 0 } });

    const list = await (await fetch(`${base}/scores?level=${level.id}&mode=duo`)).json();
    expect(list.entries).toMatchObject([{ names: ['Ana', 'Bob'], bikes: ['mule', 'mule'], ticks: last }]);
    expect((await (await fetch(`${base}/ghost/${list.entries[0].id}`)).json()).tracks).toHaveLength(2);
  }
});

it('refuse une équipe incomplète', async () => {
  const { tracks } = play(LEVELS[0], [0, 90]);
  expect(await send(LEVELS[0], [tracks[0]])).toEqual({ status: 400, json: { error: 'invalid' } });
  // le second ne démarre jamais : arriver seul ne suffit pas
  expect(await send(LEVELS[0], [tracks[0], encodeTrack(new Array(900).fill(mk(0)))])).toEqual({ status: 422, json: { error: 'not-finished' } });
});

it('classe aussi deux amis qui prennent leur temps', async () => {
  // douze minutes sur le quai, frein serré à moitié (à fond, il ferait reculer), avant de se décider
  const wait = 12 * 3600;
  const tracks = play(LEVELS[0], [0, 90]).tracks.map((t) => encodeTrack([...new Array(180 + wait).fill(mk(0, 0, 0.4)), ...decodeTrack(t).slice(180)]));
  const r = await send(LEVELS[0], tracks, ['Léa', 'Tom']);
  expect(r).toMatchObject({ status: 200, json: { rank: 2 } });
  expect(r.json.ticks).toBeGreaterThan(wait);
}, 60_000);
