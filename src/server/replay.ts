/**
 * Rejeu d'une partie envoyée par un joueur. Tourne dans le worker : c'est ici, et seulement ici,
 * que naît un temps de classement. Rien de ce que le client annonce (temps, fautes) n'est lu.
 */
import { decodeTrack, encodeTrack, NEUTRAL } from '../shared/input';
import { levelById } from '../shared/levels';
import { COUNTDOWN_TICKS, initPhysics, Sim } from '../shared/sim/sim';
import { TICK_RATE, type BikeId } from '../shared/types';

/** Dix minutes de course, compte à rebours en plus : au-delà, la partie n'est pas classée. */
export const MAX_REPLAY_TICKS = COUNTDOWN_TICKS + 10 * 60 * TICK_RATE;

export interface ReplayJob {
  level: string;
  bikes: BikeId[];
  tracks: string[];
  /** temps de calcul accordé, en millisecondes */
  budgetMs: number;
}
export type ReplayResult =
  | {
      ok: true;
      /** temps du dernier arrivé, en ticks depuis le GO */
      ticks: number;
      /** fautes cumulées de l'équipe */
      faults: number;
      /** pistes réencodées et coupées à la fin de la course : c'est ce qui sert de fantôme */
      tracks: string[];
    }
  | { ok: false; reason: 'invalid' | 'not-finished' | 'budget' };

export async function replay(job: ReplayJob): Promise<ReplayResult> {
  const level = levelById(job.level);
  if (!level || job.bikes.length === 0 || job.bikes.length !== job.tracks.length) return { ok: false, reason: 'invalid' };
  let inputs: Uint32Array[];
  try {
    inputs = job.tracks.map((t) => decodeTrack(t, MAX_REPLAY_TICKS));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  await initPhysics();
  const deadline = performance.now() + job.budgetMs;
  const length = Math.max(...inputs.map((t) => t.length));
  const sim = new Sim(level, job.bikes.map((bike) => ({ bike })));
  try {
    for (let t = 0; t < length && !sim.over; t++) {
      // lire l'horloge à chaque tick coûterait plus cher que nécessaire
      if (t % 64 === 0 && performance.now() > deadline) return { ok: false, reason: 'budget' };
      sim.step(inputs.map((track) => track[t] ?? NEUTRAL));
    }
    const results = sim.results();
    if (results.some((r) => r.ticks < 0)) return { ok: false, reason: 'not-finished' };
    const played = sim.tick;
    return {
      ok: true,
      ticks: Math.max(...results.map((r) => r.ticks)),
      faults: results.reduce((n, r) => n + r.faults, 0),
      tracks: inputs.map((track) => encodeTrack(track.subarray(0, played))),
    };
  } finally {
    sim.free();
  }
}
