import type { ApiError, GhostData, ScoreAccepted, ScoreEntry, ScoreList, ScoreMode, ScoreSubmit } from '@shared/api';
import { levelHash } from '@shared/api';
import { encodeTrack, type InputBits } from '@shared/input';
import type { PlayerLook } from '@shared/cosmetics';
import type { LevelDef } from '@shared/types';
import { asset } from '../assets';

/** Le classement est un plus : aucune de ces fonctions ne doit bloquer ni casser le jeu. */
const TIMEOUT = 8000;
/** À l'envoi, le serveur rejoue toute la partie avant de répondre : il peut y avoir la queue. */
const SUBMIT_TIMEOUT = 120_000;
/** File pleine ou trop d'envois : on patiente au plus ce délai, une seule fois. */
const MAX_WAIT = 30;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const post = init?.method === 'POST';
  const ask = () => fetch(asset(path), { ...init, signal: AbortSignal.timeout(post ? SUBMIT_TIMEOUT : TIMEOUT) });
  let r = await ask();
  const wait = Number(r.headers.get('retry-after') ?? NaN);
  if (post && (r.status === 503 || r.status === 429) && wait <= MAX_WAIT) {
    await new Promise((done) => setTimeout(done, wait * 1000));
    r = await ask();
  }
  const type = r.headers.get('content-type') ?? '';
  if (!type.includes('json')) throw new ScoreError('server');
  const body = (await r.json()) as T | ApiError;
  if (!r.ok) throw new ScoreError((body as ApiError).error ?? 'server');
  return body as T;
}
export class ScoreError extends Error {
  constructor(readonly code: ApiError['error']) {
    super(`classement : ${code}`);
  }
}

const cache = new Map<string, Promise<ScoreEntry[]>>();
const key = (level: LevelDef, mode: ScoreMode) => `${level.id}/${mode}`;

/** Les courses se classent en solo, l'entraide et les finals à deux. */
export const boardMode = (level: LevelDef): ScoreMode => (level.kind === 'race' ? 'solo' : 'duo');

export function scores(level: LevelDef): Promise<ScoreEntry[]> {
  const mode = boardMode(level);
  const k = key(level, mode);
  let p = cache.get(k);
  if (!p) {
    p = call<ScoreList>(`api/scores?level=${encodeURIComponent(level.id)}&mode=${mode}`).then((l) => (Array.isArray(l.entries) ? l.entries : []));
    cache.set(k, p);
    // un échec ne doit pas rester en mémoire : on pourra réessayer
    p.catch(() => cache.delete(k));
    // la liste vit : on la redemande au bout d'une minute
    setTimeout(() => cache.delete(k), 60_000);
  }
  return p;
}
export const forgetScores = (level: LevelDef): void => void cache.delete(key(level, boardMode(level)));

export const ghost = (id: string): Promise<GhostData> => call<GhostData>(`api/ghost/${encodeURIComponent(id)}`);

export function submit(level: LevelDef, looks: PlayerLook[], tracks: InputBits[][]): Promise<ScoreAccepted> {
  const body: ScoreSubmit = {
    level: level.id,
    hash: levelHash(level),
    names: looks.map((l) => l.name),
    bikes: looks.map((l) => l.bike),
    tracks: tracks.map(encodeTrack),
  };
  return call<ScoreAccepted>('api/scores', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
