import type { BikeId } from '@shared/types';
import type { ExhaustId } from '@shared/cosmetics';
import { Rng } from './dsp';
import { EngineCore } from './engine.worklet.js';
import { engineProfile, GEARBOX } from './profiles';
import { SHOTS, type ShotId } from './shots';
import { renderSong, SONG_RATE, type SongId } from './songs';
import { LOOPS, type LoopId } from './textures';

/** Tout ce que l'atelier sonore sait fabriquer. La clé décrit entièrement le son. */
export type AssetKey =
  | `shot/${ShotId}/${number}`
  | `loop/${LoopId}`
  | `song/${SongId}`
  | `rev/${BikeId}/${ExhaustId}`
  | `engine/${BikeId}/${ExhaustId}`;

export const assetRate = (key: AssetKey, sr: number): number => (key.startsWith('song/') ? SONG_RATE : sr);

const seedOf = (key: string): number => {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** Régimes échantillonnés pour le moteur de secours, en part du rupteur. */
export const ZONES = [0.17, 0.3, 0.46, 0.68, 1] as const;
const ZONE_SECONDS = 1.2;

/**
 * Boucles de moteur à régimes fixes, pour les pages sans AudioWorklet.
 * Rend d'abord toutes les zones gaz fermés, puis toutes les zones gaz ouverts.
 */
function engineZones(sr: number, bike: BikeId, exhaust: ExhaustId): Float32Array[] {
  const p = engineProfile(bike, exhaust);
  const out: Float32Array[] = [];
  for (const load of [0, 1])
    for (const z of ZONES) {
      const rpm = Math.max(p.idle, p.limit * z * (z === 1 ? 0.97 : 1));
      const core = new EngineCore(sr, p, 7);
      core.rpm = rpm;
      core.set(rpm, load);
      const n = Math.floor(ZONE_SECONDS * sr);
      const m = Math.floor(0.12 * sr);
      const warm = new Float32Array(Math.floor(0.3 * sr));
      core.render(warm, warm.length);
      const long = new Float32Array(n + m);
      core.render(long, long.length);
      const a = long.slice(0, n);
      for (let i = 0; i < m; i++) {
        const x = (i / m) * (Math.PI / 2);
        a[i] = a[i] * Math.sin(x) + long[n + i] * Math.cos(x);
      }
      out.push(a);
    }
  return out;
}

/** Deux coups de gaz à l'arrêt, pour essayer une moto au garage. */
function revClip(sr: number, bike: BikeId, exhaust: ExhaustId): Float32Array[] {
  const p = engineProfile(bike, exhaust);
  const { up, down } = GEARBOX[bike];
  const core = new EngineCore(sr, p, 3);
  const n = Math.floor(2.6 * sr);
  const out = new Float32Array(n);
  const block = new Float32Array(256);
  let rpm: number = p.idle;
  for (let i = 0; i + 256 <= n; i += 256) {
    const t = i / sr;
    const gas = (t > 0.12 && t < 0.38) || (t > 0.72 && t < 1.25) ? 1 : 0;
    const target = p.idle + (p.limit * 1.01 - p.idle) * gas;
    rpm = target + (rpm - target) * Math.exp(-256 / sr / (gas ? up * 1.7 : down));
    core.set(rpm, gas);
    core.render(block, 256);
    const edge = Math.min(1, t / 0.05, (n / sr - t) / 0.5);
    for (let k = 0; k < 256; k++) out[i + k] = block[k] * edge;
  }
  return [out];
}

/** Calcule un son. Pur : même clé et même fréquence, mêmes échantillons. */
export function renderAsset(key: AssetKey, sr: number): Float32Array[] {
  const [kind, id, extra] = key.split('/');
  switch (kind) {
    case 'shot':
      return [SHOTS[id as ShotId].make(sr, new Rng(seedOf(key)), Number(extra)).data];
    case 'loop':
      return [LOOPS[id as LoopId].make(sr, new Rng(seedOf(key))).data];
    case 'song':
      return renderSong(id as SongId);
    case 'rev':
      return revClip(sr, id as BikeId, extra as ExhaustId);
    default:
      return engineZones(sr, id as BikeId, extra as ExhaustId);
  }
}
