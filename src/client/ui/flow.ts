import { batch, computed, effect, signal } from '@preact/signals';
import type { GhostData } from '@shared/api';
import { BIKE_IDS } from '@shared/bikes';
import type { InputBits } from '@shared/input';
import {
  ACCESSORIES,
  DECALS,
  EXHAUSTS,
  HELMETS,
  UNLOCKS,
  WHEELS,
  type FaceSet,
  type PlayerLook,
} from '@shared/cosmetics';
import { LEVELS, levelById } from '@shared/levels';
import { counts, isUnlocked, levelOpen } from '@shared/progress';
import { TICK_RATE, type LevelDef, type Medal, type PlayerResult } from '@shared/types';
import type { GameSession } from '../game/session';
import { lang, t } from '../i18n';
import { looks, progress, recordResult, setLook, syncProgress } from '../store';
import { hush } from './focus';
import { fullscreenOnPhone } from './fullscreen';
import { toast, toastText } from './kit';
import { backTo, go, route, setGuard, swap } from './nav';
import { forgetScores, ScoreError, submit } from './api';
import { loadBest, saveBest } from './records';
import { closeRoom, installRoom, room, roomGuest, roomLeaveLevel, roomRestart } from './roomflow';
import { audio, loadFaces, loadGame } from './modules';
import { keptTicks, winnerOf } from './verdict';

/** Le fil du jeu : qui joue, quel niveau, quelle partie en cours, quel résultat. Les écrans ne font que lire. */
export type Mode = 'solo' | 'local' | 'net';
export const mode = signal<Mode>('solo');

export const counters = computed(() => counts(progress.value, LEVELS));

const firstUseful = (): string => {
  const open = LEVELS.filter((l) => playable(l) && levelOpen(LEVELS, l.id, progress.value));
  return (open.find((l) => !progress.value[l.id]?.done) ?? open[open.length - 1] ?? LEVELS[0]).id;
};
/** En solo, seules les courses se jouent. */
export const playable = (l: LevelDef): boolean => mode.value !== 'solo' || l.kind === 'race';

export const selectedId = signal(LEVELS[0].id);
export const selected = computed<LevelDef>(() => levelById(selectedId.value) ?? LEVELS[0]);
/** Fantôme choisi au classement ; null = le meilleur temps du joueur, s'il existe. `off` = aucun. */
export const rival = signal<GhostData | 'off' | null>(null);
export const ghostFor = (l: LevelDef): GhostData | null =>
  mode.value !== 'solo' || l.kind !== 'race' || rival.value === 'off' ? null : (rival.value ?? loadBest(l));

export function select(id: string): void {
  if (id === selectedId.value) return;
  batch(() => {
    selectedId.value = id;
    rival.value = null;
  });
}

/** Victoires de la soirée, courses et finals confondus. Remis à zéro quand on change d'adversaire. */
export const duel = signal<[number, number]>([0, 0]);

export function chooseMode(m: Mode): void {
  if (m !== 'net') closeRoom();
  batch(() => {
    if (m !== mode.value) duel.value = [0, 0];
    mode.value = m;
    rival.value = null;
    // un invité verra de toute façon la sélection de l'hôte
    selectedId.value = firstUseful();
  });
  go(m === 'net' ? 'lobby' : 'map');
}

// ───────────────────────── partie ─────────────────────────

export interface Match {
  id: number;
  session: GameSession;
  mode: Mode;
  ghost: GhostData | null;
}
export const match = signal<Match | null>(null);
export const preparing = signal(false);
let serial = 0;

export async function startLevel(level: LevelDef, how: 'push' | 'replace' = 'push'): Promise<void> {
  if (preparing.value) return;
  preparing.value = true;
  fullscreenOnPhone();
  const m = mode.value;
  const who: (0 | 1)[] = m === 'solo' ? [0] : [0, 1];
  const mine = who.map((i) => looks.value[i]);
  try {
    const [game, faces] = await Promise.all([loadGame(), loadFaces(mine)]);
    const session = game.createLocalSession({ level, looks: mine, faces, input: game.liveInput });
    openMatch(session, m, ghostFor(level), how);
  } catch (e) {
    console.error(e);
    toast(t('play.fail'), true);
  } finally {
    preparing.value = false;
  }
}

/** En réseau, la session appartient au salon. Sinon elle vit jusqu'à ce que l'écran de jeu l'ait lâchée. */
function retire(m: Match | null): void {
  if (m && m.mode !== 'net') setTimeout(() => m.session.dispose(), 0);
}

/** Ouvre l'écran de jeu sur une session prête (locale, ou donnée par le salon). */
export function openMatch(session: GameSession, m: Mode, ghost: GhostData | null, how: 'push' | 'replace'): void {
  bank(match.peek());
  retire(match.peek());
  batch(() => {
    if (session.level.id !== selectedId.value) select(session.level.id);
    match.value = { id: ++serial, session, mode: m, ghost };
    outcome.value = null;
  });
  // en jeu, « Retour » du navigateur ramène à la carte : la partie remplace les résultats précédents
  if (route.value === 'play') return;
  if (how === 'replace' || route.value === 'results') swap('play');
  else go('play');
}

export function restart(): void {
  const m = match.value;
  if (!m) return;
  if (m.mode === 'net') return roomRestart();
  void startLevel(m.session.level, 'replace');
}
/** Rejouer depuis les résultats : même niveau, même fantôme (ou le record qu'on vient de poser). */
export function restartFrom(o: Outcome): void {
  select(o.level.id);
  void startLevel(o.level, 'replace');
}
export function quitMatch(): void {
  backTo('map');
}

// ───────────────────────── résultat ─────────────────────────

export type SendState = 'none' | 'sending' | { rank: number } | 'failed' | 'outdated' | 'long';
export interface Outcome {
  level: LevelDef;
  mode: Mode;
  looks: PlayerLook[];
  faces: (FaceSet | null)[];
  results: PlayerResult[];
  /** temps retenu pour la médaille et le record : le mien, ou celui de l'équipe */
  ticks: number;
  medal: Medal;
  newBest: boolean;
  /** meilleur temps d'avant, -1 si c'est le premier */
  before: number;
  /** null : seul, ou épreuve d'équipe pure */
  winner: 0 | 1 | 'tie' | null;
  unlocked: UnlockedItem[];
}
export const outcome = signal<Outcome | null>(null);
export const sending = signal<SendState>('none');

export interface UnlockedItem {
  slot: 'wheels' | 'helmet' | 'exhaust' | 'decal' | 'accessory' | 'bike';
  id: string;
}
const ITEMS: UnlockedItem[] = [
  ...BIKE_IDS.map((id) => ({ slot: 'bike' as const, id })),
  ...WHEELS.map((id) => ({ slot: 'wheels' as const, id })),
  ...EXHAUSTS.map((id) => ({ slot: 'exhaust' as const, id })),
  ...DECALS.map((id) => ({ slot: 'decal' as const, id })),
  ...HELMETS.map((id) => ({ slot: 'helmet' as const, id })),
  ...ACCESSORIES.map((id) => ({ slot: 'accessory' as const, id })),
];
export const ruleOf = (i: UnlockedItem) => (UNLOCKS[i.slot] as Record<string, (typeof UNLOCKS)['bike']['puce']>)[i.id];
const owned = () => new Set(ITEMS.filter((i) => isUnlocked(ruleOf(i), counters.peek())).map((i) => `${i.slot}/${i.id}`));

interface Raw {
  results: PlayerResult[];
  tracks: InputBits[][];
}
const readOut = (m: Match): Raw => ({ results: m.session.results(), tracks: m.session.tracks() });

/** Enregistre tout ce que cette partie a décidé : record, médaille, point du duel, fantôme. */
function settle(m: Match, r: Raw): Outcome {
  const { level, looks: who, faces, local } = m.session;
  const ticks = keptTicks(level.kind, local, r.results);
  syncProgress();
  const before = progress.value[level.id]?.best ?? -1;
  const had = owned();
  const rec = recordResult(level, ticks);
  const now = owned();
  const winner = winnerOf(level.kind, r.results);
  if (winner === 0 || winner === 1) {
    const next: [number, number] = [...duel.value];
    next[winner]++;
    duel.value = next;
  }
  if (m.mode === 'solo' && ticks >= 0) saveBest(level, who[0], r.tracks[0], ticks);
  return {
    level,
    mode: m.mode,
    looks: [...who],
    faces: [...faces],
    results: r.results,
    ticks,
    medal: rec.medal,
    newBest: rec.newBest,
    before,
    winner,
    unlocked: ITEMS.filter((i) => now.has(`${i.slot}/${i.id}`) && !had.has(`${i.slot}/${i.id}`)),
  };
}

export function finishMatch(r: Raw): void {
  const m = match.value;
  if (!m) return;
  const { level, local, looks: who, ended } = m.session;
  // l'autre a rechargé sa page ou perdu la connexion : une partie interrompue n'est pas une partie ratée
  if (ended && keptTicks(level.kind, local, r.results) < 0) {
    toast(t(ended === 'peer-left' ? 'play.mateQuit' : 'play.cut', { name: who[1 - local[0]].name }));
    return backTo('map');
  }
  const o = settle(m, r);
  outcome.value = o;
  void send(o, r.tracks);
  swap('results');
}

/**
 * Partie quittée ou relancée avant son écran de résultats : une arrivée reste acquise, sinon il suffirait
 * au perdant de partir pendant le délai d'arrivée pour effacer la course de l'autre.
 */
function bank(m: Match | null): void {
  if (!m) return;
  const r = readOut(m);
  if (r.results.some((x) => x.ticks >= 0)) void send(settle(m, r), r.tracks);
}

/** Le coéquipier est parti : si mon temps compte déjà, on montre le résultat, sinon retour à la carte. */
function mateGone(): void {
  const m = match.peek();
  const r = m && readOut(m);
  if (m && r && keptTicks(m.session.level.kind, m.session.local, r.results) >= 0) finishMatch(r);
  else backTo('map');
}

/** Solo sur les courses, à deux ailleurs. En réseau, seul l'hôte envoie : une équipe = une ligne. */
async function send(o: Outcome, tracks: InputBits[][]): Promise<void> {
  const { level, mode: m } = o;
  // ni une réponse tardive, ni une partie quittée ne doivent s'afficher sous un autre résultat
  const show = (s: SendState) => {
    if (outcome.peek() === o) sending.value = s;
  };
  const counts = o.ticks >= 0 && (level.kind === 'race' ? m === 'solo' : m === 'local' || (m === 'net' && !roomGuest.peek()));
  // le serveur refuse les parties trop longues à rejouer : autant le dire que d'annoncer une panne
  const long = counts && tracks[0].length > (level.kind === 'race' ? 10 : 30) * 60 * TICK_RATE;
  show(long ? 'long' : counts ? 'sending' : 'none');
  if (!counts || long) return;
  try {
    const { rank } = await submit(level, o.looks, tracks);
    show({ rank });
    forgetScores(level);
  } catch (e) {
    show(e instanceof ScoreError && e.code === 'outdated' ? 'outdated' : 'failed');
  }
}

/** Prochain niveau jouable après celui-ci, ou null en fin de campagne. */
export function nextLevel(l: LevelDef): LevelDef | null {
  const i = LEVELS.indexOf(l);
  return LEVELS.slice(i + 1).find((x) => playable(x) && levelOpen(LEVELS, x.id, progress.value)) ?? null;
}

// ───────────────────────── gardes de navigation ─────────────────────────

export function installFlow(): void {
  setGuard((from, to) => {
    if (from === 'play' && to !== 'play') {
      // aux résultats, le temps que la médaille tombe ; ailleurs, le temps de lâcher la touche
      hush(to === 'results' ? 900 : 300);
      const m = match.value;
      match.value = null;
      // vers les résultats, finishMatch a déjà tout enregistré
      if (to !== 'results') bank(m);
      retire(m);
      // après le changement d'écran, sinon le salon croirait que c'est l'autre qui est parti
      if (m?.mode === 'net' && to !== 'results') queueMicrotask(roomLeaveLevel);
    }
    if (to === 'play' && !match.value) return 'map';
    if (to === 'results' && !outcome.value) return 'map';
    // sans salon, la carte à deux en ligne n'a pas de sens ; mais Retour ne doit pas nous y enfermer
    if ((to === 'map' || to === 'board') && mode.value === 'net' && !room.value) return from === 'lobby' ? 'title' : 'lobby';
    return to;
  });
  audio.follow(route);
  effect(() => {
    if (toastText.value?.bad) audio.ui('error');
  });
  // tant que le pilote n'a pas choisi de nom, le sien suit la langue
  effect(() => {
    void lang.value;
    for (const i of [0, 1] as const) {
      const look = looks.peek()[i];
      const name = t('garage.defaultName', { n: i + 1 });
      if (/^(Pilote|Rider) [12]$/.test(look.name) && look.name !== name) setLook(i, { ...look, name });
    }
  });
  installRoom({
    start: (s) => openMatch(s, 'net', null, 'push'),
    selected: () => selectedId.value,
    select,
    mateGone,
  });
}
