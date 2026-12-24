import type { LevelDef, Medal } from './types';
import { TICK_RATE } from './types';
import type { Unlock } from './cosmetics';

export function medalFor(level: Pick<LevelDef, 'medals'>, ticks: number): Medal {
  if (ticks < 0) return null;
  const s = ticks / TICK_RATE;
  return s <= level.medals.gold ? 'gold' : s <= level.medals.silver ? 'silver' : s <= level.medals.bronze ? 'bronze' : null;
}
export interface LevelProgress {
  /** meilleur temps en ticks (solo pour les courses, équipe pour coop et mixte) */
  best: number;
  medal: Medal;
  done: boolean;
}
export type Progress = Record<string, LevelProgress>;

export function counts(p: Progress, levels: Pick<LevelDef, 'id' | 'kind'>[]) {
  let medals = 0;
  let gold = 0;
  let coop = 0;
  for (const l of levels) {
    const e = p[l.id];
    if (!e) continue;
    if (e.medal) medals++;
    if (e.medal === 'gold') gold++;
    if (e.done && l.kind !== 'race') coop++;
  }
  return { medals, gold, coop };
}
export function isUnlocked(u: Unlock, c: { medals: number; gold: number; coop: number }): boolean {
  return u.type === 'free' || (u.type === 'medals' ? c.medals : u.type === 'gold' ? c.gold : c.coop) >= u.n;
}
/**
 * Un niveau s'ouvre quand le précédent du monde est terminé. En solo, les niveaux à deux ne bloquent
 * jamais : on compare seulement aux courses. Le monde suivant s'ouvre avec les deux courses du monde.
 */
export function levelOpen(levels: Pick<LevelDef, 'id' | 'world' | 'index' | 'kind'>[], id: string, p: Progress): boolean {
  const k = levels.findIndex((l) => l.id === id);
  if (k < 0) return false;
  for (let i = k - 1; i >= 0; i--) if (levels[i].kind === 'race') return p[levels[i].id]?.done === true;
  return true;
}
/** 75 → « 1.25 » s ; 4000 → « 1:06.66 » */
export function formatTicks(ticks: number): string {
  if (ticks < 0) return '-';
  const cs = Math.floor((ticks * 100) / TICK_RATE);
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = String(cs % 100).padStart(2, '0');
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}.${c}` : `${s}.${c}`;
}
