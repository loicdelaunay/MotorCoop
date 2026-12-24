import { NEUTRAL, type InputBits } from '../../shared/input';
import { Sim } from '../../shared/sim/sim';
import type { FaceSet, PlayerLook } from '../../shared/cosmetics';
import type { LevelDef, PlayerResult, SimEvent, WorldView } from '../../shared/types';
import { FixedStepper } from './stepper';

/** Appelé une fois par tick et par joueur local. */
export type InputSource = (player: number) => InputBits;

export interface GameSession {
  readonly level: LevelDef;
  readonly looks: PlayerLook[];
  readonly faces: (FaceSet | null)[];
  /** joueurs contrôlés sur cet appareil */
  readonly local: number[];
  readonly prev: WorldView;
  readonly cur: WorldView;
  readonly alpha: number;
  /** avance selon le temps réel ; lit les entrées locales via le callback fourni à la création */
  update(dtMs: number): void;
  drainEvents(): SimEvent[];
  /** pistes d'entrées confirmées, pour le classement */
  tracks(): InputBits[][];
  results(): PlayerResult[];
  readonly over: boolean;
  readonly net: null | { kind: 'p2p' | 'relay'; rttMs: number; rollback: number; stalled: boolean };
  /** réseau : pourquoi la partie est arrêtée, et les secondes restantes avant l'abandon */
  readonly waiting?: null | { reason: 'start' | 'lost' | 'away'; left: number };
  /** réseau : l'autre est parti avant la fin ; la partie s'arrête là, sans vainqueur ni défaite */
  readonly ended?: null | 'peer-left' | 'peer-lost';
  dispose(): void;
}

export interface LocalSessionOptions {
  level: LevelDef;
  looks: PlayerLook[];
  faces: (FaceSet | null)[];
  input: InputSource;
}

/**
 * Partie jouée entièrement sur cet appareil : solo, ou deux joueurs sur le même écran.
 * `await initPhysics()` doit avoir eu lieu avant l'appel.
 */
export function createLocalSession(o: LocalSessionOptions): GameSession {
  return new LocalSession(o);
}

class LocalSession implements GameSession {
  readonly level: LevelDef;
  readonly looks: PlayerLook[];
  readonly faces: (FaceSet | null)[];
  readonly local: number[];
  readonly net = null;
  prev: WorldView;
  cur: WorldView;
  over = false;

  private readonly sim: Sim;
  private readonly input: InputSource;
  private readonly stepper = new FixedStepper();
  private readonly record: InputBits[][];
  private readonly bits: InputBits[];
  private pending: SimEvent[] = [];
  private final: PlayerResult[] | null = null;

  constructor(o: LocalSessionOptions) {
    this.level = o.level;
    this.looks = o.looks;
    this.faces = o.faces;
    this.input = o.input;
    this.local = o.looks.map((_, i) => i);
    this.record = o.looks.map(() => []);
    this.bits = o.looks.map(() => NEUTRAL);
    this.sim = new Sim(o.level, o.looks.map((l) => ({ bike: l.bike })));
    this.prev = this.cur = this.sim.view();
  }

  get alpha(): number {
    return this.stepper.alpha;
  }

  update(dtMs: number): void {
    if (this.final) return;
    const n = this.stepper.advance(dtMs);
    for (let k = 0; k < n; k++) {
      for (const i of this.local) {
        this.bits[i] = this.input(i);
        // Après « over », les motos finissent leur freinage à l'écran mais la piste est close :
        // le serveur rejoue exactement jusqu'à l'arrivée.
        if (!this.over) this.record[i].push(this.bits[i]);
      }
      this.sim.step(this.bits);
      if (this.sim.events.length > 0) this.pending.push(...this.sim.events);
      this.over = this.sim.over;
      // Seuls les deux derniers ticks servent à l'interpolation : inutile de photographier les autres.
      if (k >= n - 2) {
        this.prev = this.cur;
        this.cur = this.sim.view();
      }
    }
  }

  drainEvents(): SimEvent[] {
    const e = this.pending;
    if (e.length > 0) this.pending = [];
    return e;
  }
  tracks(): InputBits[][] {
    return this.record.map((t) => t.slice());
  }
  results(): PlayerResult[] {
    return this.final ?? this.sim.results();
  }
  /** Les résultats restent lisibles après coup : l'écran de fin peut survivre à la simulation. */
  dispose(): void {
    if (this.final) return;
    this.final = this.sim.results();
    this.sim.free();
  }
}
