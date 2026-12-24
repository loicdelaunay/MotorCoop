import { signal } from '@preact/signals';
import { COUNTDOWN_TICKS, graceTicks, RESET_HOLD_TICKS } from '../../../shared/sim/sim';
import { TICK_RATE, type LevelDef, type SimEvent, type WorldView } from '../../../shared/types';
import type { GhostRunner } from '../ghost';
import { Course } from './course';
import { duelOn, noticeFor, type NoticeSpec } from './notices';
import { sectionTips } from './tips';

export type Lane = 'center' | 'left' | 'right';
export interface Notice extends NoticeSpec {
  id: number;
  lane: Lane;
  /** horloge d'affichage (ms) à laquelle l'annonce s'efface */
  until: number;
}
export interface RiderHud {
  /** 1 ou 2 ; 0 quand la place n'a pas de sens (solo, entraide) */
  place: number;
  /** mètres, positif = devant l'autre */
  gap: number;
  faults: number;
  /** ticks de course à l'arrivée, -1 sinon */
  finish: number;
}
/** Consigne de section : celle qu'écrit le niveau, ou un texte du jeu. */
export type Tip = { label: { fr: string; en: string } } | { key: string };

/** Le compte à rebours reste affiché un court instant sur « Go ! ». */
const GO_TICKS = 48;
/** Le nom du niveau et son conseil restent lisibles jusqu'aux premiers mètres. */
const INTRO_TICKS = COUNTDOWN_TICKS + 3 * TICK_RATE;
const HELP_TICKS = COUNTDOWN_TICKS + 6 * TICK_RATE;
/** Un appui bref fait réapparaître : la barre de maintien n'apparaît qu'ensuite. */
const HOLD_SHOWN = 14;
/** Écarts recalculés dix fois par seconde : des mètres qui défilent à 60 Hz sont illisibles. */
const GAP_EVERY = 6;
/** Une consigne se lit en roulant : large. */
const TIP_TICKS = 7 * TICK_RATE;
/** Au-delà, l'équipe cherche : une aide de plus, puis une autre après le même délai. */
const STUCK_TICKS = 40 * TICK_RATE;

/** Entraide : l'un est passé, l'autre est reparti derrière. Au-delà de ce délai et de cet écart, on leur dit comment se rejoindre. */
const STRANDED_TICKS = 8 * TICK_RATE;
const STRANDED_GAP = 8;

/**
 * État du HUD, dérivé des vues de la simulation. Les valeurs discrètes sont des signaux (Preact ne
 * redessine que ce qui change) ; ce qui bouge à chaque image est lu par des « peintres » qui écrivent
 * directement dans le DOM.
 */
export class HudModel {
  /** 3, 2, 1, puis 0 = GO, -1 = rien */
  readonly count = signal(-1);
  readonly intro = signal(true);
  readonly help = signal(true);
  readonly riders = signal<RiderHud[]>([]);
  readonly notices = signal<Notice[]>([]);
  /** secondes avant la fin forcée de la course, -1 sinon */
  readonly left = signal(-1);
  /**
   * Écran partagé : le pilote le plus à gauche dans le niveau a la moitié gauche. true = joueur 2 à gauche.
   * Garde sa valeur quand les vues se rejoignent, pour que les infos ne changent pas de côté sans raison.
   */
  readonly swapped = signal(false);
  /** remise en place de la section, 0..1 par joueur */
  readonly hold = signal<number[]>([]);
  /** entraide : quoi faire dans la section où l'on entre, ou où l'on piétine */
  readonly tip = signal<Tip | null>(null);

  /** avancement 0..1 du chiffre affiché : son animation suit la simulation, pas l'horloge du navigateur */
  countPhase = 0;
  /** ticks affichés par le chrono */
  ticks = 0;
  /** 0..1 pour chaque joueur, puis le fantôme s'il existe */
  progress: number[] = [];
  ghostProgress = -1;
  readonly painters = new Set<() => void>();
  readonly course: Course;

  private clock = 0;
  private seq = 0;
  private gapTick = -GAP_EVERY;
  private faults: number[] = [];
  private section = -1;
  private sectionTick = COUNTDOWN_TICKS;
  private tipsTold = 0;
  private tipEnd = 0;
  /** joueur resté derrière après une chute, -1 sinon ; depuis quel tick et quel checkpoint d'équipe */
  private behind = -1;
  private behindTick = 0;
  private behindCp = -1;
  private readonly coop: boolean;

  constructor(
    readonly level: LevelDef,
    readonly names: string[],
    readonly local: number[],
    private readonly ghost: GhostRunner | null,
    private readonly respawnHeld: (player: number) => number,
  ) {
    this.course = new Course(level);
    this.coop = level.kind !== 'race' && names.length > 1;
  }

  update(cur: WorldView, events: SimEvent[], dtMs: number): void {
    this.clock += dtMs;
    const n = cur.bikes.length;
    const c = cur.countdown;
    this.count.value = c > 0 ? Math.ceil(c / TICK_RATE) : cur.tick <= COUNTDOWN_TICKS + GO_TICKS ? 0 : -1;
    this.countPhase = c > 0 ? 1 - (((c - 1) % TICK_RATE) + 1) / TICK_RATE : Math.min(1, (cur.tick - COUNTDOWN_TICKS) / GO_TICKS);
    this.intro.value = cur.tick < INTRO_TICKS;
    this.help.value = cur.tick < HELP_TICKS;

    // chrono : s'arrête avec le dernier arrivé, ou avec la course
    let last = -1;
    let done = 0;
    let first = Infinity;
    for (const b of cur.bikes)
      if (b.finishTick >= 0) {
        done++;
        last = Math.max(last, b.finishTick);
        first = Math.min(first, b.finishTick);
      }
    const race = Math.max(0, cur.tick - COUNTDOWN_TICKS);
    if (done === n) this.ticks = last;
    else if (!cur.over) this.ticks = race;
    const waiting = done > 0 && done < n && !cur.over && this.level.kind !== 'coop';
    this.left.value = waiting ? Math.max(0, Math.ceil((graceTicks(this.level.kind) - (race - first)) / TICK_RATE)) : -1;

    this.progress = cur.bikes.map((b) => this.course.at(b));
    this.ghostProgress = this.ghost ? this.course.at(this.ghost.at(cur.tick)) : -1;

    this.updateRiders(cur);
    this.updateHold(cur);
    this.updateTip(cur, events, done > 0);
    this.updateNotices(cur, events);
    for (const p of this.painters) p();
  }

  private updateRiders(cur: WorldView): void {
    const old = this.riders.peek();
    const stale = cur.tick - this.gapTick >= GAP_EVERY || cur.tick < this.gapTick;
    const changed = cur.bikes.some((b, i) => b.faults !== old[i]?.faults || b.finishTick !== old[i]?.finish);
    if (!stale && !changed) return;
    this.gapTick = cur.tick;
    const ranked = !this.coop || duelOn(this.level.kind, cur.teamCheckpoint, this.level.checkpoints.length);
    const next = cur.bikes.map((b, i): RiderHud => {
      const other = cur.bikes[1 - i];
      let place = 0;
      let gap = 0;
      if (other) {
        gap = Math.round((this.progress[i] - this.progress[1 - i]) * this.course.length);
        // place figée par l'ordre d'arrivée, puis par la distance ; à égalité on garde la précédente
        if (ranked) {
          const lead = this.progress[i] - this.progress[1 - i];
          if (b.finishTick >= 0 && other.finishTick >= 0) place = b.finishTick === other.finishTick ? i + 1 : b.finishTick < other.finishTick ? 1 : 2;
          else if (b.finishTick >= 0 || other.finishTick >= 0) place = b.finishTick >= 0 ? 1 : 2;
          else if (Math.abs(lead) * this.course.length < 0.4) place = old[i]?.place || i + 1;
          else place = lead > 0 ? 1 : 2;
        }
      }
      return { place, gap, faults: b.faults, finish: b.finishTick };
    });
    if (JSON.stringify(next) !== JSON.stringify(old)) this.riders.value = next;
  }

  private updateHold(cur: WorldView): void {
    if (!this.coop) return;
    // dans le sprint d'un final, la remise en place est coupée (voir Sim.canReset) : pas de jauge trompeuse
    const sprint = duelOn(this.level.kind, cur.teamCheckpoint, this.level.checkpoints.length);
    const next = cur.bikes.map((_, i) => {
      const h = !sprint && this.local.includes(i) && cur.countdown === 0 ? this.respawnHeld(i) : 0;
      return h > HOLD_SHOWN && h <= RESET_HOLD_TICKS ? (h - HOLD_SHOWN) / (RESET_HOLD_TICKS - HOLD_SHOWN) : 0;
    });
    const old = this.hold.peek();
    if (next.some((h, i) => h !== (old[i] ?? 0))) this.hold.value = next;
  }

  private updateTip(cur: WorldView, events: SimEvent[], arriving: boolean): void {
    if (!this.coop) return;
    const say = (tip: Tip | null) => {
      this.tip.value = tip;
      this.tipEnd = cur.tick + TIP_TICKS;
    };
    const sprint = () => duelOn(this.level.kind, this.section, this.level.checkpoints.length);
    if (cur.teamCheckpoint !== this.section) {
      this.section = cur.teamCheckpoint;
      this.sectionTick = cur.tick;
      this.tipsTold = 0;
      const label = this.level.checkpoints[this.section]?.label;
      return say(sprint() ? { key: 'hud.tip.sprint' } : label ? { label } : null);
    }
    if (this.tip.peek() && (cur.tick >= this.tipEnd || arriving)) this.tip.value = null;
    // une section remise en place : on laisse le temps de réessayer
    if (events.some((e) => e.type === 'reset')) this.sectionTick = cur.tick;
    // dans le sprint d'un final, plus rien à résoudre et plus de remise en place
    if (arriving || cur.tick - this.sectionTick < STUCK_TICKS || sprint()) return;
    const tips = sectionTips(this.level, this.section);
    say({ key: tips[this.tipsTold++ % tips.length] });
    this.sectionTick = cur.tick;
  }

  private updateNotices(cur: WorldView, events: SimEvent[]): void {
    const fresh: NoticeSpec[] = [];
    cur.bikes.forEach((b, i) => {
      // compté sur la vue : couvre la chute comme le retour volontaire au checkpoint
      if (this.local.includes(i) && b.faults > (this.faults[i] ?? 0)) fresh.push({ key: 'hud.faultMade', tone: 'danger', player: i, ms: 1000 });
      this.faults[i] = b.faults;
    });
    const ctx = {
      kind: this.level.kind,
      names: this.names,
      local: this.local,
      teamCheckpoint: cur.teamCheckpoint,
      checkpoints: this.level.checkpoints.length,
      ghost: this.ghost,
      countdownTicks: COUNTDOWN_TICKS,
    };
    for (const e of events) {
      const s = noticeFor(e, ctx);
      if (s) fresh.push(s);
      if (e.type === 'over')
        cur.bikes.forEach((b, i) => {
          if (b.finishTick < 0 && this.local.includes(i)) fresh.push({ key: 'hud.timeUp', tone: 'danger', player: i, ms: 4000 });
        });
    }
    const old = this.notices.peek();
    const stuck = this.stranded(cur, events);
    const advice = (x: NoticeSpec) => x.key === 'hud.goBack' || x.key === 'hud.callBack';
    // le conseil disparaît dès qu'il ne sert plus, sans attendre la fin de sa durée
    const alive = old.filter((x) => x.until > this.clock && (stuck || !advice(x)));
    if (stuck && !alive.some(advice)) {
      const i = this.behind;
      if (this.local.includes(1 - i)) fresh.push({ key: 'hud.goBack', vars: { name: this.names[i] }, tone: 'team', player: 1 - i, ms: 5000 });
      if (this.local.includes(i)) fresh.push({ key: 'hud.callBack', vars: { name: this.names[1 - i] }, tone: 'team', player: i, ms: 5000 });
    }
    if (fresh.length === 0 && alive.length === old.length) return;
    for (const s of fresh) alive.push({ ...s, id: ++this.seq, lane: this.laneOf(s.player), until: this.clock + s.ms });
    // deux annonces au plus par emplacement : la plus ancienne cède la place
    this.notices.value = alive.filter((x, k) => alive.slice(k + 1).filter((y) => y.lane === x.lane).length < 2);
  }
  /**
   * Certains passages ne s'ouvrent plus depuis l'autre côté (grande nacelle de docks-4, monte-charge de foundry-4,
   * rideaux de foundry-3) : si l'un y tombe quand l'autre est passé, il faut repartir ensemble, et rien d'autre ne le dit.
   */
  private stranded(cur: WorldView, events: SimEvent[]): boolean {
    if (!this.coop) return false;
    const gap = (i: number) => (this.progress[1 - i] - this.progress[i]) * this.course.length;
    const reset = events.some((e) => e.type === 'reset');
    const back = events.find((e) => e.type === 'respawn')?.player;
    if (this.behind < 0 && back !== undefined && gap(back) > STRANDED_GAP) {
      this.behind = back;
      this.behindTick = cur.tick;
      this.behindCp = cur.teamCheckpoint;
    }
    if (this.behind < 0) return false;
    const sprint = duelOn(this.level.kind, cur.teamCheckpoint, this.level.checkpoints.length);
    const done = cur.bikes.some((b) => b.finishTick >= 0);
    if (reset || sprint || done || cur.teamCheckpoint !== this.behindCp || gap(this.behind) < STRANDED_GAP) this.behind = -1;
    return this.behind >= 0 && cur.tick - this.behindTick >= STRANDED_TICKS;
  }
  private laneOf(player: number | undefined): Lane {
    if (player === undefined || this.local.length < 2) return 'center';
    return (player === 0) !== this.swapped.peek() ? 'left' : 'right';
  }
}
