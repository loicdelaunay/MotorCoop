/**
 * Tri des évènements entre la simulation affichée (qui devine les entrées du coéquipier et peut se
 * tromper) et la simulation confirmée (toujours juste, mais quelques ticks plus tard).
 *
 * - Ce qui compte (chute, checkpoint, arrivée, remise en place, fin) ne sort que de la simulation
 *   confirmée : jamais annulé, jamais en double.
 * - Le reste (réceptions, chocs, klaxon, mécanismes…) sort tout de suite pour que le son colle au geste.
 *   Quand un retour en arrière rejoue ces ticks, l'évènement retrouvé est reconnu et ne ressort pas.
 */
import type { SimEvent } from '../../shared/types';

/** Après correction, une réception peut tomber quelques ticks plus tôt ou plus tard : c'est la même. */
const SAME_TICKS = 8;

interface Seen {
  key: string;
  tick: number;
  /** retrouvé dans la dernière simulation de ce tick */
  matched: boolean;
  /** retrouvé dans la simulation confirmée : il ne peut plus désigner un autre évènement */
  settled: boolean;
}

export class EventGate {
  private queue: SimEvent[] = [];
  private seen: Seen[] = [];

  constructor(private readonly me: number) {}

  private isImmediate(e: SimEvent): boolean {
    switch (e.type) {
      case 'crash':
      case 'checkpoint':
      case 'finish':
      case 'reset':
      case 'over':
        return false;
      case 'respawn':
        // la nôtre répond à un appui sur une touche ; celle du coéquipier dépend d'une entrée devinée
        return e.player === this.me;
      default:
        return true;
    }
  }
  /** L'évènement déjà sorti le plus proche qui peut être le même. */
  private find(key: string, tick: number, usable: (s: Seen) => boolean): Seen | null {
    let best: Seen | null = null;
    for (const s of this.seen)
      if (s.key === key && usable(s) && Math.abs(s.tick - tick) <= SAME_TICKS && (!best || Math.abs(s.tick - tick) < Math.abs(best.tick - tick))) best = s;
    return best;
  }
  private tell(e: SimEvent, key: string, settled: boolean): void {
    this.seen.push({ key, tick: e.tick, matched: true, settled });
    if (this.seen.length > 256) this.seen.shift();
    this.queue.push(e);
  }

  /** Les ticks suivant `from` vont être rejoués. */
  replayFrom(from: number): void {
    this.seen = this.seen.filter((s) => s.tick > from - SAME_TICKS * 2);
    for (const s of this.seen) if (s.tick > from) s.matched = false;
  }
  /** Évènements d'un tick de la simulation affichée. */
  predicted(events: SimEvent[]): void {
    for (const e of events) {
      if (!this.isImmediate(e)) continue;
      const key = keyOf(e);
      const known = this.find(key, e.tick, (s) => !s.matched && !s.settled);
      if (known) {
        known.matched = true;
        known.tick = e.tick;
      } else this.tell(e, key, false);
    }
  }
  /** Évènements d'un tick de la simulation confirmée. */
  confirmed(events: SimEvent[]): void {
    for (const e of events) {
      if (!this.isImmediate(e)) {
        this.queue.push(e);
        continue;
      }
      // sorti en son temps, sauf si la devinette l'avait manqué (klaxon du coéquipier, par exemple)
      const key = keyOf(e);
      const known = this.find(key, e.tick, (s) => !s.settled);
      if (known) {
        known.settled = known.matched = true;
        known.tick = e.tick;
      } else this.tell(e, key, true);
    }
  }
  drain(): SimEvent[] {
    const q = this.queue;
    if (q.length > 0) this.queue = [];
    return q;
  }
}

/** La valeur distingue deux émotes, pas deux chocs : la vitesse d'impact change après correction. */
const keyOf = (e: SimEvent): string => `${e.type}|${e.player ?? ''}|${e.id ?? ''}|${e.type === 'emote' || e.type === 'count' ? e.value : ''}`;
