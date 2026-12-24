import { effect, signal } from '@preact/signals';
import { defaultLook, sanitizeLook, type PlayerLook } from '@shared/cosmetics';
import type { LevelProgress, Progress } from '@shared/progress';
import type { LevelDef } from '@shared/types';
import { medalFor } from '@shared/progress';

/** Stockage local. Tout est validé à la lecture : une donnée abîmée redonne la valeur par défaut. */
function read<T>(key: string, clean: (v: unknown) => T): T {
  try {
    return clean(JSON.parse(localStorage.getItem(key) ?? 'null'));
  } catch {
    return clean(null);
  }
}
function persist<T>(key: string, s: { value: T }): void {
  effect(() => {
    const v = JSON.stringify(s.value);
    try {
      localStorage.setItem(key, v);
    } catch {
      /* navigation privée ou quota plein : on joue sans sauvegarde */
    }
  });
}

export interface Settings {
  master: number;
  music: number;
  sfx: number;
  quality: 'auto' | 'low' | 'medium' | 'high';
  /** secousses d'écran et flashs */
  shake: boolean;
  vibration: boolean;
  /** délai d'entrée réseau en ticks, 0 = automatique */
  touchSize: number;
  /** touches clavier par joueur (KeyboardEvent.code) */
  keys: [KeyMap, KeyMap];
}
export interface KeyMap {
  throttle: string;
  brake: string;
  back: string;
  forward: string;
  respawn: string;
  horn: string;
}
export const DEFAULT_KEYS: [KeyMap, KeyMap] = [
  { throttle: 'ArrowUp', brake: 'ArrowDown', back: 'ArrowLeft', forward: 'ArrowRight', respawn: 'Enter', horn: 'ShiftRight' },
  { throttle: 'KeyW', brake: 'KeyS', back: 'KeyA', forward: 'KeyD', respawn: 'KeyR', horn: 'KeyF' },
];
const n01 = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);
const cleanKeys = (v: unknown, d: KeyMap): KeyMap => {
  const o = (v ?? {}) as Record<string, unknown>;
  const out = { ...d };
  for (const k of Object.keys(d) as (keyof KeyMap)[]) if (typeof o[k] === 'string') out[k] = o[k] as string;
  return out;
};
const cleanSettings = (v: unknown): Settings => {
  const o = (v ?? {}) as Partial<Settings>;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return {
    master: n01(o.master, 0.8),
    music: n01(o.music, 0.6),
    sfx: n01(o.sfx, 0.9),
    quality: ['auto', 'low', 'medium', 'high'].includes(o.quality as string) ? (o.quality as Settings['quality']) : 'auto',
    shake: typeof o.shake === 'boolean' ? o.shake : !reduced,
    vibration: typeof o.vibration === 'boolean' ? o.vibration : true,
    touchSize: typeof o.touchSize === 'number' && o.touchSize >= 0.7 && o.touchSize <= 1.5 ? o.touchSize : 1,
    keys: [cleanKeys(o.keys?.[0], DEFAULT_KEYS[0]), cleanKeys(o.keys?.[1], DEFAULT_KEYS[1])],
  };
};
const cleanProgress = (v: unknown): Progress => {
  const out: Progress = {};
  if (v && typeof v === 'object')
    for (const [k, e] of Object.entries(v as Record<string, Partial<LevelProgress>>))
      if (/^[a-z]+-\d+$/.test(k) && e && typeof e.best === 'number' && Number.isFinite(e.best))
        out[k] = {
          best: e.best,
          done: e.done === true,
          medal: e.medal === 'gold' || e.medal === 'silver' || e.medal === 'bronze' ? e.medal : null,
        };
  return out;
};

export const settings = signal<Settings>(read('mc.settings', cleanSettings));
/** Deux profils : joueur principal, et second joueur du mode même écran. */
export const looks = signal<[PlayerLook, PlayerLook]>(
  read('mc.looks', (v) => {
    const a = Array.isArray(v) ? v : [];
    return [a[0] ? sanitizeLook(a[0], 0) : defaultLook(0), a[1] ? sanitizeLook(a[1], 1) : defaultLook(1)];
  }),
);
export const progress = signal<Progress>(read('mc.progress', cleanProgress));

persist('mc.settings', settings);
persist('mc.looks', looks);
persist('mc.progress', progress);

export function setLook(slot: 0 | 1, look: PlayerLook): void {
  const next: [PlayerLook, PlayerLook] = [looks.value[0], looks.value[1]];
  next[slot] = look;
  looks.value = next;
}
const RANK = { gold: 3, silver: 2, bronze: 1 } as const;
/** Enregistre un résultat ; renvoie ce qui s'est amélioré. */
export function recordResult(level: LevelDef, ticks: number): { newBest: boolean; medal: LevelProgress['medal']; newMedal: boolean } {
  const old = progress.value[level.id];
  const medal = medalFor(level, ticks);
  const newBest = ticks >= 0 && (!old || old.best < 0 || ticks < old.best);
  const newMedal = medal !== null && (!old?.medal || RANK[medal] > RANK[old.medal]);
  if (ticks >= 0)
    progress.value = {
      ...progress.value,
      [level.id]: { best: newBest ? ticks : old!.best, medal: newMedal ? medal : (old?.medal ?? null), done: true },
    };
  return { newBest, medal, newMedal };
}
