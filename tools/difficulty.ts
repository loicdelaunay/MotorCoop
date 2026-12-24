/**
 * Mesure la difficulté d'un niveau : un joueur moyen simulé (tools/lib/pilot.ts) le joue plusieurs fois, et on compte
 * ses chutes section par section. C'est un indicateur pour comparer des sections entre elles, pas une vérité.
 *   npm run difficulty docks-1 -- [--bike mistral] [--runs 10]
 * En course, il réapparaît au checkpoint comme un joueur. À deux, il suit le plan du bot (tools/plans.ts) étape par
 * étape : celui qui doit agir conduit, l'autre tient son rôle, et une chute fait reprendre l'étape. Se déclarer coincé
 * compte comme une chute.
 */
import { parseArgs } from 'node:util';
import { BIKE_IDS } from '../src/shared/bikes';
import { decodeInput, mk } from '../src/shared/input';
import { LEVELS } from '../src/shared/levels';
import { COUNTDOWN_TICKS, initPhysics, Sim, type SimState } from '../src/shared/sim/sim';
import type { BikeId, LevelDef } from '../src/shared/types';
import { Pilot, random } from './lib/pilot';
import { inputs, raceGoal, reached, type Goal } from './lib/solver';
import { PLANS } from './plans';

/** Au-delà, on considère qu'un joueur a quitté la partie. */
const GIVE_UP_TICKS = 60 * 60 * 6;
/** Ce que coûte une chute à deux : tomber, réapparaître, se remettre en place. */
const RESTART_TICKS = 150;

interface Game {
  finished: boolean;
  /** étape où la partie s'est arrêtée, si elle n'est pas finie */
  blocked: string;
  /** où il tombe, par section : une abscisse en course, une étape du plan à deux */
  falls: string[][];
  ticks: number[];
}

function play(l: LevelDef, goals: Goal[], bike: BikeId, seed: number): Game {
  const race = l.kind === 'race';
  const n = race ? 1 : 2;
  const rnd = random(seed * 7919 + 13);
  const sim = new Sim(l, Array.from({ length: n }, () => ({ bike })));
  // un départ plus ou moins vif : les machines n'en sont pas au même point d'une partie à l'autre
  const idle = COUNTDOWN_TICKS + Math.floor(rnd() * 20);
  for (let t = 0; t < idle; t++) sim.step(Array(n).fill(mk(0)));
  const pilots = Array.from({ length: n }, (_, i) => new Pilot(l, i, rnd));
  const falls: string[][] = Array.from({ length: l.checkpoints.length + 1 }, () => []);
  const ticks = falls.map(() => 0);
  /** état au début de chaque étape */
  const starts: SimState[] = [];
  let v = sim.view();
  /** échecs à chaque étape */
  const failed = goals.map(() => 0);
  let k = 0;
  /** ticks passés sur l'étape */
  let spent = 0;
  for (let t = 0; t < GIVE_UP_TICKS && k < goals.length && !sim.over; t++) {
    const g = goals[k];
    starts[k] ??= sim.save();
    const section = v.teamCheckpoint + 1;
    const pilot = pilots[g.player];
    const input = pilot.act(v, g);
    sim.step(inputs(g, v, input, n));
    ticks[section]++;
    spent++;
    const crash = sim.events.find((e) => e.type === 'crash');
    const place = race ? `x=${Math.round(v.bikes[0].chassis.x)}` : `« ${g.name} »`;
    v = sim.view();
    if (crash) pilots[crash.player!].crashed();
    // la durée prévue par le plan vaut pour le bot : une personne a droit au double
    const late = !race && spent > 2 * (g.maxTicks ?? GIVE_UP_TICKS);
    if (crash || late || decodeInput(input).respawn) {
      falls[section].push(place);
      if (race) continue;
      // attente sans fin, ou trois échecs : une moto est mal garée depuis une étape d'avant ; on reprend de là, puis
      // de plus loin encore si ça recommence
      failed[k]++;
      if (late || failed[k] % 3 === 0) k = Math.max(0, k - Math.ceil(failed[k] / 3));
      starts.length = k + 1;
      sim.load(starts[k]);
      v = sim.view();
      spent = 0;
      ticks[section] += RESTART_TICKS;
      t += RESTART_TICKS;
    } else if (reached(g, v)) {
      k++;
      spent = 0;
    }
    if (v.teamCheckpoint + 1 > section) pilots.forEach((q) => q.sectionDone());
  }
  sim.free();
  return { finished: k >= goals.length, blocked: goals[k]?.name ?? '', falls, ticks };
}

const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

function report(l: LevelDef, bike: BikeId, games: Game[]): void {
  const finished = games.filter((g) => g.finished);
  const time = finished.length ? `, ${mean(finished.map((g) => sum(g.ticks) / 60)).toFixed(0)} s en moyenne` : '';
  console.log(`${l.id} ${bike} : ${finished.length}/${games.length} arrivent${time}, ${mean(games.map((g) => sum(g.falls.map((f) => f.length)))).toFixed(1)} chutes par partie`);
  for (let k = 0; k <= l.checkpoints.length; k++) {
    const name = `${k ? `CP${k - 1}` : 'départ'} → ${k < l.checkpoints.length ? `CP${k}` : 'arrivée'}`;
    const falls = games.map((g) => g.falls[k]);
    const places = new Map<string, number>();
    for (const x of falls.flat()) places.set(x, (places.get(x) ?? 0) + 1);
    const where = [...places].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([x, c]) => `${x} ${c} fois`);
    console.log(`   ${name.padEnd(16)} ${mean(falls.map((f) => f.length)).toFixed(1).padStart(5)} chutes ${mean(games.map((g) => g.ticks[k] / 60)).toFixed(0).padStart(4)} s   par partie : ${falls.map((f) => f.length).join(' ')}${where.length ? `   surtout ${where.join(', ')}` : ''}`);
  }
  const blocked = games.filter((g) => !g.finished).map((g) => g.blocked);
  if (blocked.length) console.log(`   abandons : ${[...new Set(blocked)].map((b) => `« ${b} » (${blocked.filter((x) => x === b).length})`).join(', ')}`);
}

const { values: opt, positionals: ids } = parseArgs({ options: { bike: { type: 'string', default: 'mistral' }, runs: { type: 'string', default: '10' } }, allowPositionals: true });
const levels = LEVELS.filter((l) => ids.includes(l.id));
if (!levels.length || !BIKE_IDS.includes(opt.bike as BikeId) || !(Number(opt.runs) >= 1)) {
  console.error(`Usage : npm run difficulty <niveau…> -- [--bike ${BIKE_IDS.join('|')}] [--runs 10]\nNiveaux : ${LEVELS.map((l) => l.id).join(', ')}`);
  process.exit(2);
}
await initPhysics();
for (const l of levels) {
  const goals = l.kind === 'race' ? [raceGoal()] : PLANS[l.id];
  if (!goals) console.log(`${l.id} : aucun plan dans tools/plans.ts, or le pilote a besoin de savoir qui fait quoi`);
  else report(l, opt.bike as BikeId, Array.from({ length: Number(opt.runs) }, (_, s) => play(l, goals, opt.bike as BikeId, s + 1)));
}
