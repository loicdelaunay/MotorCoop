/**
 * Preuves du bot encore valables : celles dont l'empreinte est celle du niveau actuel.
 * Les tests du serveur s'appuient sur elles, quel que soit le niveau, pour ne pas casser à chaque
 * retouche de piste.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { autopilot } from '../src/client/dev/server-autopilot';
import { levelHash } from '../src/shared/api';
import { encodeTrack } from '../src/shared/input';
import { LEVELS } from '../src/shared/levels';
import type { BikeId } from '../src/shared/types';

export interface ProofRun {
  level: string;
  hash: string;
  bikes: BikeId[];
  ticks: number;
  tracks: string[];
}
interface ProofFile {
  hash: string;
  runs: Record<string, { ticks: number; tracks: string[] }>;
}

export const proofRuns: ProofRun[] = (existsSync('tests/proofs') ? readdirSync('tests/proofs') : [])
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => {
    const level = f.replace('.json', '');
    const { hash, runs } = JSON.parse(readFileSync(`tests/proofs/${f}`, 'utf8')) as ProofFile;
    const def = LEVELS.find((l) => l.id === level);
    if (!def || levelHash(def) !== hash) return [];
    return Object.entries(runs).map(([bike, r]) => ({ level, hash, bikes: r.tracks.map(() => bike as BikeId), ticks: r.ticks, tracks: r.tracks }));
  });

/** Une partie en solo valable : une preuve du bot, ou à défaut une partie du pilote automatique. */
export async function soloProof(): Promise<ProofRun> {
  const p = proofRuns.find((r) => r.tracks.length === 1);
  if (p) return p;
  const run = await autopilot();
  if (!run) throw new Error('Aucune preuve à jour dans tests/proofs : relance « npm run solve » sur une course.');
  return { level: run.level, hash: levelHash(LEVELS.find((l) => l.id === run.level)!), bikes: ['puce'], ticks: run.ticks, tracks: [encodeTrack(run.track)] };
}
