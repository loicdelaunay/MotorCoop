/**
 * Qui tient quoi ? Fonctions pures : le module d'entrée leur donne les appareils présents, elles
 * répondent avec une « place » (indice dans la liste des joueurs locaux, 0 ou 1).
 */

export interface KeySchemes {
  /** place qui pilote avec le schéma 1 (flèches) puis avec le schéma 2 (WASD) */
  0: number;
  1: number;
}

/**
 * Répartit les manettes. Une manette garde sa place tant qu'elle reste branchée : en rallumer une
 * seconde en pleine course ne doit pas échanger les joueurs.
 */
export function assignPads(prev: ReadonlyMap<number, number>, indices: readonly number[], slots: number): Map<number, number> {
  const next = new Map<number, number>();
  const sorted = [...indices].sort((a, b) => a - b);
  if (slots < 2) {
    for (const i of sorted) next.set(i, 0);
    return next;
  }
  for (const i of sorted) if (prev.has(i)) next.set(i, prev.get(i)!);
  const fresh = sorted.filter((i) => !next.has(i));
  // Une seule manette : elle va au joueur 2, le clavier reste au joueur 1 qui a ouvert la partie.
  // Deux manettes découvertes ensemble : l'ordre de branchement fait foi.
  if (next.size === 0 && fresh.length === 1) return next.set(fresh[0], 1);
  for (const i of fresh) {
    const load = [0, 0];
    for (const s of next.values()) load[s]++;
    next.set(i, load[0] <= load[1] ? 0 : 1);
  }
  return next;
}

/**
 * Répartit les deux schémas de touches. Seul : les deux pilotent la même moto. À deux : un schéma
 * chacun, sauf quand un seul des deux se sert vraiment d'une manette ; le clavier entier revient alors
 * à l'autre. Une manette branchée mais jamais touchée ne prive personne de ses touches.
 */
export function assignKeys(slots: number, pads: ReadonlyMap<number, number>, used: ReadonlySet<number>): KeySchemes {
  if (slots < 2) return { 0: 0, 1: 0 };
  const onPad = [false, false];
  for (const [i, s] of pads) if (used.has(i)) onPad[s] = true;
  if (onPad[0] !== onPad[1]) {
    const keyboardOwner = onPad[0] ? 1 : 0;
    return { 0: keyboardOwner, 1: keyboardOwner };
  }
  return { 0: 0, 1: 1 };
}

/** Rampe du penché tout-ou-rien (clavier, croix, tactile) : un appui bref dose, un appui tenu va à fond. */
export class LeanRamp {
  value = 0;
  step(target: number): number {
    if (target === 0) {
      const v = Math.abs(this.value) - 0.34;
      this.value = v > 0 ? Math.sign(this.value) * v : 0;
    } else if (this.value * target <= 0) {
      this.value = target * 0.3; // départ franc : la moto doit répondre dès le premier tick
    } else {
      this.value = target * Math.min(1, Math.abs(this.value) + 0.1);
    }
    return this.value;
  }
  reset(): void {
    this.value = 0;
  }
}

/** Émote : assez de ticks pour traverser la prédiction réseau, assez peu pour ne pas se répéter. */
const PULSE_TICKS = 4;
export class EmotePulse {
  private code = 0;
  private left = 0;
  push(code: number): void {
    this.code = code;
    this.left = PULSE_TICKS;
  }
  /** valeur du tick ; le klaxon tenu passe après une émote en cours */
  next(horn: boolean): number {
    if (this.left > 0) {
      this.left--;
      return this.code;
    }
    return horn ? 1 : 0;
  }
  reset(): void {
    this.left = 0;
  }
}

/** Zone morte radiale avec remise à l'échelle : pas de saut en sortie de zone, butée atteinte avant le bord. */
export function deadzone(v: number, dead = 0.18, full = 0.94): number {
  const a = Math.abs(v);
  if (!(a > dead)) return 0;
  return Math.sign(v) * Math.min(1, (a - dead) / (full - dead));
}
