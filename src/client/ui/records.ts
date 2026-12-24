import type { GhostData } from '@shared/api';
import { levelHash } from '@shared/api';
import { decodeTrack, encodeTrack, type InputBits } from '@shared/input';
import type { PlayerLook } from '@shared/cosmetics';
import { BIKE_IDS } from '@shared/bikes';
import type { LevelDef } from '@shared/types';

/** Meilleure course solo par niveau, gardée sous forme de piste d'entrées : c'est elle qu'on affronte par défaut. */
const KEY = 'mc.ghost.';

export function loadBest(level: LevelDef): GhostData | null {
  try {
    const o = JSON.parse(localStorage.getItem(KEY + level.id) ?? 'null') as { hash: string; ghost: GhostData } | null;
    // un niveau retouché depuis rendrait la rediffusion absurde
    if (!o || o.hash !== levelHash(level) || !BIKE_IDS.includes(o.ghost.bikes[0]) || !Number.isFinite(o.ghost.ticks)) return null;
    decodeTrack(o.ghost.tracks[0]);
    return o.ghost;
  } catch {
    return null;
  }
}
export function saveBest(level: LevelDef, look: PlayerLook, track: InputBits[], ticks: number): void {
  const old = loadBest(level);
  if (old && old.ticks <= ticks) return;
  const ghost: GhostData = { id: 'local', names: [look.name], bikes: [look.bike], tracks: [encodeTrack(track)], ticks };
  try {
    localStorage.setItem(KEY + level.id, JSON.stringify({ hash: levelHash(level), ghost }));
  } catch {
    /* quota plein : on perd seulement le fantôme */
  }
}
export function eraseBests(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(KEY)) localStorage.removeItem(k);
  } catch {
    /* stockage indisponible */
  }
}
