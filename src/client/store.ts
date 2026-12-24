import { effect, signal, type Signal } from '@preact/signals';
import { defaultLook, sanitizeLook, type PlayerLook } from '../shared/cosmetics';
import { medalFor, type LevelProgress, type Progress } from '../shared/progress';
import type { LevelDef } from '../shared/types';

/** Stockage local. Tout est validé à la lecture : une donnée abîmée redonne la valeur par défaut. */
function read<T>(key: string, clean: (v: unknown) => T): T {
  try {
    return clean(JSON.parse(localStorage.getItem(key) ?? 'null'));
  } catch {
    return clean(null);
  }
}
/**
 * Signal gardé sur l'appareil. Le jeu peut être ouvert dans deux onglets (un lien d'invitation en ouvre un second) :
 * on suit ce que l'autre écrit, sinon la prochaine sauvegarde d'ici effacerait la sienne.
 */
function stored<T extends object>(key: string, clean: (v: unknown) => T, follow = () => true): Signal<T> {
  const s = signal(read(key, clean));
  /** valeur lue telle quelle : la réécrire ferait se répondre sans fin deux onglets de versions différentes */
  let fresh: T | null = s.peek();
  effect(() => {
    const v = s.value;
    if (v === fresh) return;
    fresh = null;
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* navigation privée ou quota plein : on joue sans sauvegarde */
    }
  });
  if (typeof window !== 'undefined')
    window.addEventListener('storage', (e) => {
      // sans clé, c'est tout le stockage qui vient d'être vidé
      if ((e.key === key || e.key === null) && follow()) s.value = fresh = read(key, clean);
    });
  return s;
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
  /** version des touches d'origine, voir moveHorn */
  keysRev: number;
}
export interface KeyMap {
  throttle: string;
  brake: string;
  back: string;
  forward: string;
  respawn: string;
  horn: string;
}
/** Pas de Maj : cinq appuis de suite ouvrent les « touches rémanentes » de Windows, qui prennent le clavier au jeu. */
export const DEFAULT_KEYS: [KeyMap, KeyMap] = [
  { throttle: 'ArrowUp', brake: 'ArrowDown', back: 'ArrowLeft', forward: 'ArrowRight', respawn: 'Enter', horn: 'Backspace' },
  { throttle: 'KeyW', brake: 'KeyS', back: 'KeyA', forward: 'KeyD', respawn: 'KeyR', horn: 'KeyF' },
];
const n01 = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);
const cleanKeys = (v: unknown, d: KeyMap): KeyMap => {
  const o = (v ?? {}) as Record<string, unknown>;
  const out = { ...d };
  for (const k of Object.keys(d) as (keyof KeyMap)[]) if (typeof o[k] === 'string') out[k] = o[k] as string;
  return out;
};
const KEYS_REV = 2;
/** Le klaxon du joueur 1 était sur Maj droite. On le déplace une seule fois : qui la remet exprès la garde. */
function moveHorn(keys: [KeyMap, KeyMap]): [KeyMap, KeyMap] {
  const horn = DEFAULT_KEYS[0].horn;
  if (keys[0].horn === 'ShiftRight' && !keys.some((m) => Object.values(m).includes(horn))) keys[0].horn = horn;
  return keys;
}
const cleanSettings = (v: unknown): Settings => {
  const o = (v ?? {}) as Partial<Settings>;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const keys: [KeyMap, KeyMap] = [cleanKeys(o.keys?.[0], DEFAULT_KEYS[0]), cleanKeys(o.keys?.[1], DEFAULT_KEYS[1])];
  return {
    master: n01(o.master, 0.8),
    music: n01(o.music, 0.6),
    sfx: n01(o.sfx, 0.9),
    quality: ['auto', 'low', 'medium', 'high'].includes(o.quality as string) ? (o.quality as Settings['quality']) : 'auto',
    shake: typeof o.shake === 'boolean' ? o.shake : !reduced,
    vibration: typeof o.vibration === 'boolean' ? o.vibration : true,
    touchSize: typeof o.touchSize === 'number' && o.touchSize >= 0.7 && o.touchSize <= 1.5 ? o.touchSize : 1,
    keys: o.keysRev === KEYS_REV ? keys : moveHorn(keys),
    keysRev: KEYS_REV,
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

export const settings = stored('mc.settings', cleanSettings);
/** Vrai dans un salon : deux onglets du même navigateur peuvent s'y faire face, chacun garde alors son pilote. */
export const inRoom = signal(false);
/** Deux profils : joueur principal, et second joueur du mode même écran. */
export const looks = stored(
  'mc.looks',
  (v): [PlayerLook, PlayerLook] => {
    const a = Array.isArray(v) ? v : [];
    return [a[0] ? sanitizeLook(a[0], 0) : defaultLook(0), a[1] ? sanitizeLook(a[1], 1) : defaultLook(1)];
  },
  () => !inRoom.peek(),
);
export const progress = stored('mc.progress', cleanProgress);

export function setLook(slot: 0 | 1, look: PlayerLook): void {
  const next: [PlayerLook, PlayerLook] = [looks.value[0], looks.value[1]];
  next[slot] = look;
  looks.value = next;
}
const RANK = { gold: 3, silver: 2, bronze: 1 } as const;
const rank = (m: LevelProgress['medal']): number => (m ? RANK[m] : 0);
/**
 * Reprend ce qu'un autre onglet a gagné, niveau par niveau. À appeler avant d'enregistrer : un onglet endormi
 * n'a pas forcément reçu l'évènement « storage ». Rien d'autre ne fusionne, pour que l'effacement reste possible.
 */
export function syncProgress(): void {
  const all = { ...progress.peek() };
  for (const [id, there] of Object.entries(read('mc.progress', cleanProgress))) {
    const here = all[id];
    all[id] = here
      ? {
          best: here.best < 0 || (there.best >= 0 && there.best < here.best) ? there.best : here.best,
          medal: rank(there.medal) > rank(here.medal) ? there.medal : here.medal,
          done: here.done || there.done,
        }
      : there;
  }
  progress.value = all;
}
/** Enregistre un résultat ; renvoie ce qui s'est amélioré. */
export function recordResult(level: LevelDef, ticks: number): { newBest: boolean; medal: LevelProgress['medal']; newMedal: boolean } {
  syncProgress();
  const old = progress.value[level.id];
  const medal = medalFor(level, ticks);
  const newBest = ticks >= 0 && (!old || old.best < 0 || ticks < old.best);
  const newMedal = rank(medal) > rank(old?.medal ?? null);
  if (ticks >= 0)
    progress.value = {
      ...progress.value,
      [level.id]: { best: newBest ? ticks : old!.best, medal: newMedal ? medal : (old?.medal ?? null), done: true },
    };
  return { newBest, medal, newMedal };
}
