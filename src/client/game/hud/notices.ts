import type { LevelKind, SimEvent } from '../../../shared/types';
import { TICK_RATE } from '../../../shared/types';

/** plain = tout le monde, player = couleur du joueur, team = vert signal, danger = rouge minium */
export type Tone = 'plain' | 'player' | 'team' | 'danger' | 'gain' | 'loss';
export interface NoticeSpec {
  key: string;
  vars?: Record<string, string | number>;
  tone: Tone;
  /** joueur concerné : place l'annonce de son côté quand on joue à deux sur l'écran */
  player?: number;
  /** écart signé avec le fantôme, déjà mis en forme */
  delta?: string;
  /** durée d'affichage en millisecondes */
  ms: number;
}

export interface NoticeContext {
  kind: LevelKind;
  names: string[];
  /** joueurs de cet appareil */
  local: number[];
  /** dernier checkpoint validé par l'équipe */
  teamCheckpoint: number;
  /** nombre de checkpoints du niveau */
  checkpoints: number;
  /** ticks de course du fantôme à chaque checkpoint, puis à l'arrivée ; null sans fantôme */
  ghost: { splits: readonly number[]; finish: number } | null;
  countdownTicks: number;
}

export function flipSpec(turns: number): Pick<NoticeSpec, 'key' | 'vars'> {
  const n = Math.abs(turns);
  const way = turns > 0 ? 'back' : 'front';
  return n <= 3 ? { key: `hud.${way}${n}` } : { key: `hud.${way}N`, vars: { n } };
}

/** « −0.42 » si on est devant, « +1.10 » si on est derrière. */
export function formatDelta(ticks: number): string {
  const cs = Math.round((Math.abs(ticks) * 100) / TICK_RATE);
  const s = `${Math.floor(cs / 100)}.${String(cs % 100).padStart(2, '0')}`;
  return `${ticks < 0 ? '−' : ticks > 0 ? '+' : '±'}${s}`;
}

function versusGhost(ticks: number, ghost: number | undefined): Pick<NoticeSpec, 'tone' | 'delta'> | null {
  if (ghost === undefined || ghost < 0) return null;
  const d = ticks - ghost;
  return { tone: d <= 0 ? 'gain' : 'loss', delta: formatDelta(d) };
}

/** Niveau mixte : dès le dernier checkpoint d'équipe, l'entraide est finie et la course commence. */
export const duelOn = (kind: LevelKind, teamCheckpoint: number, checkpoints: number): boolean =>
  kind === 'mixed' && teamCheckpoint >= checkpoints - 1;

/** Annonce à afficher pour un évènement de la simulation, ou null. Les fautes sont comptées à part. */
export function noticeFor(e: SimEvent, c: NoticeContext): NoticeSpec | null {
  const mine = e.player !== undefined && c.local.includes(e.player);
  const mate = (p: number) => c.names[1 - p] ?? '';
  switch (e.type) {
    case 'checkpoint': {
      if (e.id === 'team')
        return duelOn(c.kind, e.value ?? 0, c.checkpoints) ? { key: 'hud.duel', tone: 'plain', ms: 2600 } : { key: 'hud.team', tone: 'team', ms: 1900 };
      if (e.player === undefined) return null;
      if (c.kind !== 'race' && c.names.length > 1) {
        // le second passage valide l'équipe dans le même tick : « En équipe ! » suffit
        if (c.teamCheckpoint >= (e.value ?? 0)) return null;
        if (mine) return { key: 'hud.waitMate', vars: { name: mate(e.player) }, tone: 'team', player: e.player, ms: 2400 };
        return { key: 'hud.joinMate', vars: { name: c.names[e.player] }, tone: 'team', ms: 2400 };
      }
      if (!mine) return null;
      const d = versusGhost(e.tick - c.countdownTicks, c.ghost?.splits[e.value ?? 0]);
      return { key: 'hud.checkpoint', tone: 'plain', player: e.player, ms: d ? 2200 : 1300, ...d };
    }
    case 'flip': {
      if (!mine || !e.value) return null;
      return { ...flipSpec(e.value), tone: 'player', player: e.player, ms: 1700 };
    }
    case 'finish': {
      if (e.player === undefined) return null;
      if (!mine) return { key: 'hud.finishedBy', vars: { name: c.names[e.player] }, tone: 'player', player: e.player, ms: 2600 };
      return { key: 'hud.finished', tone: 'plain', player: e.player, ms: 4000, ...versusGhost(e.value ?? 0, c.ghost?.finish) };
    }
    case 'reset':
      return { key: 'hud.reset', tone: 'team', ms: 1700 };
    default:
      return null;
  }
}
