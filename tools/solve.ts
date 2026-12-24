/**
 * Prouve avec le bot que les niveaux sont faisables, et entretient les preuves de tests/proofs.
 *   npm run solve docks-1                      prouve un niveau ou plusieurs (sans nom : tous)
 *   npm run solve docks-1 -- --bike puce       une seule moto (défaut : les trois en course, mistral et puce à deux)
 *   npm run solve docks-1 -- --beam 40         cherche plus large dès le départ (défaut : 14)
 *   npm run solve -- --check                   rejoue les preuves et dit lesquelles ne tiennent plus
 *   npm run solve -- --resign                  signe de nouveau celles qui se rejouent au tick près après une retouche
 * Une recherche interrompue ou bloquée reprend au dernier but atteint, même si le niveau a été retouché entre-temps.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { levelHash } from '../src/shared/api';
import { BIKE_IDS } from '../src/shared/bikes';
import { decodeTrack, encodeTrack } from '../src/shared/input';
import { LEVELS } from '../src/shared/levels';
import { initPhysics } from '../src/shared/sim/sim';
import type { BikeId, LevelDef } from '../src/shared/types';
import { raceGoal, replay, solve, type Progress } from './lib/solver';
import { PLANS } from './plans';

interface Run {
  ticks: number;
  /** une piste par joueur, au format encodeTrack */
  tracks: string[];
}
interface Proof {
  /** empreinte du niveau prouvé */
  hash: string;
  runs: Partial<Record<BikeId, Run>>;
}
const seconds = (ticks: number) => `${(ticks / 60).toFixed(2)} s`;
const proofFile = (l: LevelDef) => `tests/proofs/${l.id}.json`;
const readProof = (l: LevelDef): Proof | null => (existsSync(proofFile(l)) ? JSON.parse(readFileSync(proofFile(l), 'utf8')) : null);
const writeProof = (l: LevelDef, runs: Proof['runs']) => writeFileSync(proofFile(l), `${JSON.stringify({ hash: levelHash(l), runs })}\n`);
const runsOf = (p: Proof | null) => Object.entries(p?.runs ?? {}) as [BikeId, Run][];
/** Motos à prouver : les trois en course ; à deux, la moto équilibrée et la moins puissante, qui peine le plus. */
const bikesFor = (l: LevelDef): BikeId[] => (l.kind === 'race' ? BIKE_IDS : ['mistral', 'puce']);

/** Rejoue une partie sur le niveau actuel ; null si elle finit au même tick, sinon ce qui a changé. */
function whatBroke(l: LevelDef, bike: BikeId, run: Run): string | null {
  const { sim, events } = replay(l, run.tracks.map(() => ({ bike })), run.tracks.map((t) => decodeTrack(t)));
  const ticks = sim.results().map((r) => r.ticks);
  sim.free();
  if (ticks.every((t) => t > 0) && Math.max(...ticks) === run.ticks) return null;
  const fall = events.find((e) => e.type === 'crash');
  if (fall) return `chute de J${fall.player! + 1} à x=${fall.x.toFixed(1)}`;
  return ticks.every((t) => t > 0) ? `arrive en ${seconds(Math.max(...ticks))}` : 'n’arrive plus';
}

/** Vérifie les preuves d'un niveau ; avec `resign`, met l'empreinte à jour si toutes les parties sont identiques. */
function check(l: LevelDef, resign: boolean): boolean {
  const proof = readProof(l);
  const report = (what: string, verdict: string) => console.log(`${l.id.padEnd(10)} ${what.padEnd(18)} ${verdict}`);
  let ok = true;
  for (const [bike, run] of runsOf(proof)) {
    const broke = whatBroke(l, bike, run);
    report(`${bike.padEnd(8)}${seconds(run.ticks).padStart(9)}`, broke ? `NE TIENT PLUS : ${broke}` : 'tient');
    if (broke) ok = false;
  }
  const missing = bikesFor(l).filter((b) => !proof?.runs[b]);
  if (missing.length) report(missing.join(', '), 'PREUVE MANQUANTE');
  if (!proof || !ok) return false;
  if (proof.hash !== levelHash(l)) {
    if (resign) writeProof(l, proof.runs);
    report('empreinte', resign ? 'mise à jour, rejeu identique' : `PÉRIMÉE mais rejeu identique : npm run solve ${l.id} -- --resign`);
    ok = resign;
  }
  return ok && !missing.length;
}

/** Cherche une partie avec cette moto, la vérifie, et l'ajoute à la preuve du niveau. */
function prove(l: LevelDef, bike: BikeId, beam?: number): boolean {
  const setups = l.kind === 'race' ? [{ bike }] : [{ bike }, { bike }];
  const goals = l.kind === 'race' ? [raceGoal()] : PLANS[l.id];
  if (!goals) {
    console.log(`${l.id} : aucun plan dans tools/plans.ts, or le bot a besoin de savoir qui fait quoi`);
    return false;
  }
  console.log(`${l.id} ${bike}`);
  const saved = join(tmpdir(), 'motorcoop-solve', `${l.id}-${bike}.json`);
  const s = solve(l, setups, goals, {
    beam,
    pilot: l.kind !== 'race',
    resume: existsSync(saved) ? (JSON.parse(readFileSync(saved, 'utf8')) as Progress) : undefined,
    onGoal: (p) => {
      mkdirSync(join(tmpdir(), 'motorcoop-solve'), { recursive: true });
      writeFileSync(saved, JSON.stringify(p));
    },
    log: (m) => console.log(`   ${m}`),
  });
  if (!s.ok) {
    console.log(`${l.id} ${bike} : ÉCHEC au but « ${s.phase} », bloqué vers x=${s.best.x.toFixed(1)} y=${s.best.y.toFixed(1)}`);
    if (existsSync(saved)) console.log(`   la prochaine recherche reprendra à ce but ; pour repartir de zéro, supprime ${saved}`);
    return false;
  }
  rmSync(saved, { force: true });
  const run: Run = { ticks: s.ticks, tracks: s.tracks.map((t) => encodeTrack(t)) };
  // la recherche saute d'un état à l'autre : seul un rejeu d'une traite, depuis le départ, fait foi
  const broke = whatBroke(l, bike, run);
  if (broke) {
    console.log(`${l.id} ${bike} : preuve refusée, le rejeu diffère (${broke})`);
    return false;
  }
  // les autres motos déjà prouvées restent si elles tiennent toujours sur le niveau d'aujourd'hui
  const others = runsOf(readProof(l)).filter(([b, r]) => b !== bike && !whatBroke(l, b, r));
  writeProof(l, { ...Object.fromEntries(others), [bike]: run });
  console.log(`${l.id} ${bike} : prouvé en ${seconds(s.ticks)}`);
  return true;
}

const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};
const flags = { bike: { type: 'string' }, beam: { type: 'string' }, check: { type: 'boolean' }, resign: { type: 'boolean' } } as const;
// npm garde pour lui les options écrites sans « -- » : sans ce garde-fou, « --check » lancerait des heures de calcul
const swallowed = Object.keys(flags).filter((k) => process.env[`npm_config_${k}`] !== undefined);
if (swallowed.length) fail(`npm a gardé ${swallowed.map((k) => `--${k}`).join(' et ')} pour lui : écris « npm run solve <niveau> -- --${swallowed[0]} … ».`);

const { values: opt, positionals: ids } = parseArgs({ options: flags, allowPositionals: true });
const unknown = ids.filter((id) => !LEVELS.some((l) => l.id === id));
if (unknown.length) fail(`Niveau inconnu : ${unknown.join(', ')}. Niveaux : ${LEVELS.map((l) => l.id).join(', ')}.`);
if (opt.bike && !BIKE_IDS.includes(opt.bike as BikeId)) fail(`Moto inconnue : ${opt.bike}. Motos : ${BIKE_IDS.join(', ')}.`);
if (opt.beam && !(Number(opt.beam) >= 1)) fail('--beam attend un nombre, par exemple 40.');

await initPhysics();
let ok = true;
for (const l of LEVELS.filter((x) => !ids.length || ids.includes(x.id))) {
  if (opt.check || opt.resign) ok = check(l, !!opt.resign) && ok;
  else for (const bike of opt.bike ? [opt.bike as BikeId] : bikesFor(l)) ok = prove(l, bike, opt.beam ? Number(opt.beam) : undefined) && ok;
}
process.exit(ok ? 0 : 1);
