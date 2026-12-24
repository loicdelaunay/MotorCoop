import type { BikeId, LevelDef } from './types';

/** À augmenter à chaque changement de la simulation : invalide fantômes et classements incompatibles. */
export const SIM_VERSION = 1;

/** Empreinte courte du contenu jouable d'un niveau : un chrono n'est valable que pour cette version exacte. */
export function levelHash(l: LevelDef): string {
  const s = JSON.stringify([SIM_VERSION, l.kind, l.spawn, l.spawnB, l.solids, l.mechs, l.props, l.checkpoints, l.finish, l.killY, l.kills]);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export type ScoreMode = 'solo' | 'duo';
export interface ScoreEntry {
  id: string;
  names: string[];
  bikes: BikeId[];
  /** solo : temps du pilote ; duo : temps du dernier arrivé de l'équipe */
  ticks: number;
  faults: number;
  /** ISO 8601 */
  at: string;
}
/** GET api/scores?level=docks-1&mode=solo → ScoreList (50 meilleurs) */
export interface ScoreList {
  level: string;
  hash: string;
  mode: ScoreMode;
  entries: ScoreEntry[];
}
/** POST api/scores : le serveur rejoue les entrées et calcule lui-même le temps. */
export interface ScoreSubmit {
  level: string;
  hash: string;
  names: string[];
  bikes: BikeId[];
  /** encodeTrack() de chaque joueur, depuis le tick 0 (compte à rebours compris) */
  tracks: string[];
}
export interface ScoreAccepted {
  id: string;
  rank: number;
  ticks: number;
  faults: number;
}
/** GET api/ghost/:id → rejouable dans une Sim */
export interface GhostData {
  id: string;
  names: string[];
  bikes: BikeId[];
  tracks: string[];
  ticks: number;
}
export interface ApiError {
  error: 'invalid' | 'outdated' | 'not-finished' | 'rate-limited' | 'not-found' | 'server';
}
