/**
 * Partie en réseau par retour en arrière (« rollback »).
 *
 * Deux simulations :
 *  - `truth` n'avance qu'avec des entrées connues des deux côtés. C'est la sauvegarde du dernier état
 *    confirmé, toujours prête : résultats, empreintes et évènements importants viennent d'elle.
 *  - `live` prend le relais à l'écran quand l'entrée du coéquipier n'est pas encore arrivée : elle la
 *    devine, et si la devinette était fausse, repart de `truth` et rejoue les ticks qui les séparent.
 * Tant que les entrées arrivent à temps (réseau local, bonne fibre), `truth` est affichée directement et
 * `live` dort : jouer en réseau ne coûte alors pas plus cher que jouer seul.
 */
import type { FaceSet, PlayerLook } from '../../shared/cosmetics';
import { NEUTRAL, type InputBits } from '../../shared/input';
import { decodeInputs, decodeState, encodeInputs, encodeState, MAX_PACKET_INPUTS, type InputPacket, type StatePacket } from '../../shared/net/packets';
import type { SessionMsg } from '../../shared/net/peer';
import { Sim } from '../../shared/sim/sim';
import { TICK_RATE, type LevelDef, type PlayerResult, type SimEvent, type WorldView } from '../../shared/types';
import type { GameSession, InputSource } from '../game/session';
import { EventGate } from './events';
import { Smoother } from './smoothing';

/** Ce dont la session a besoin pour parler au coéquipier. Fourni par Room, simulé dans les tests. */
export interface SessionPort {
  /** peut se perdre, arriver en double ou dans le désordre */
  sendFast(b: Uint8Array): void;
  /** fiable et ordonné */
  send(m: SessionMsg): void;
  sendState(b: Uint8Array): void;
  readonly kind: 'p2p' | 'relay';
  readonly rttMs: number;
  /** ms depuis la dernière trame reçue du coéquipier, quelle qu'elle soit */
  silence(): number;
}

export interface RollbackOptions {
  level: LevelDef;
  looks: PlayerLook[];
  faces: (FaceSet | null)[];
  me: 0 | 1;
  /** numéro de la partie, identique des deux côtés */
  match: number;
  port: SessionPort;
  input?: InputSource;
  /** horloge en ms (tests) */
  now?: () => number;
}

export interface NetStats {
  ticks: number;
  /** retours en arrière effectués, ticks rejoués au total et au pire */
  rollbacks: number;
  replayed: number;
  deepest: number;
  /** ms passées à attendre les entrées du coéquipier */
  stalledMs: number;
  desyncs: number;
  /** délai d'entrée actuel, en ticks */
  delay: number;
  /** avance estimée sur le coéquipier, en ticks */
  ahead: number;
  /** durée de update() en ms : moyenne glissante et maximum */
  cpuMs: number;
  cpuMaxMs: number;
}

/** Pourquoi la partie est suspendue ; left = secondes avant abandon. */
export interface Waiting {
  /** start : son écran charge encore ; lost : plus de nouvelles ; away : il a quitté l'onglet */
  reason: 'start' | 'lost' | 'away';
  left: number;
}

const STEP_MS = 1000 / TICK_RATE;
/** Ticks joués sans connaître l'entrée du coéquipier : au-delà les corrections deviendraient visibles. */
export const MAX_PREDICT = 10;
/** Après un gros ralentissement, on abandonne le retard au lieu de l'empiler. */
const MAX_CATCH_UP = 6;
const HASH_EVERY = 60;
const RING = 64;
/** Réapparition et émote : un appui, pas un état. Les deviner déclencherait des actions fantômes. */
const ONE_SHOT = (1 << 13) | (7 << 14);
const EMOTE = 7 << 14;
/** Une attente plus courte se remarque à peine : pas la peine d'afficher un message. */
const NOTICE_MS = 800;
const SILENT_MS = 1500;
const LOST_MS = 20_000;
const AWAY_MS = 120_000;
const RESYNC_GAP_MS = 1000;
/** Un état de l'hôte plus vieux que ça ne vient pas d'un réseau lent : le rattraper figerait l'écran. */
const MAX_REPLAY = 10 * TICK_RATE;

let warm = false;
/**
 * Le navigateur compile le moteur physique à son premier usage : ~100 ms qui, sinon, tomberaient sur la
 * première image du compte à rebours et feraient trébucher le départ des deux joueurs.
 */
export function warmUp(level: LevelDef, looks: PlayerLook[]): void {
  if (warm) return;
  warm = true;
  const s = new Sim(level, looks.map((l) => ({ bike: l.bike })));
  for (let i = 0; i < 4; i++) {
    s.step([NEUTRAL, NEUTRAL]);
    s.load(s.save());
    s.view();
    s.hash();
  }
  s.free();
}

export class RollbackSession implements GameSession {
  readonly level: LevelDef;
  readonly looks: PlayerLook[];
  readonly faces: (FaceSet | null)[];
  readonly local: number[];
  readonly match: number;
  prev: WorldView;
  cur: WorldView;
  /** null : la partie se déroule normalement (ou s'est terminée normalement) */
  ended: 'peer-left' | 'peer-lost' | null = null;
  waiting: Waiting | null = null;
  readonly stats: NetStats = {
    ticks: 0,
    rollbacks: 0,
    replayed: 0,
    deepest: 0,
    stalledMs: 0,
    desyncs: 0,
    delay: 2,
    ahead: 0,
    cpuMs: 0,
    cpuMaxMs: 0,
  };

  private readonly me: 0 | 1;
  private readonly port: SessionPort;
  private readonly now: () => number;
  private input: InputSource | null;
  private readonly live: Sim;
  private readonly truth: Sim;
  /** true : rien n'est deviné, l'écran montre `truth` */
  private merged = true;
  private readonly varCount: number;
  private readonly gate: EventGate;
  private readonly smoother = new Smoother();
  private final: PlayerResult[] | null = null;

  /** entrées par tick ; l'indice 0 ne sert pas (le premier pas de la simulation est le tick 1) */
  private readonly mine: InputBits[] = [NEUTRAL];
  private readonly theirs: InputBits[] = [NEUTRAL];
  /** entrée du coéquipier réellement utilisée par `live`, par tick modulo RING */
  private readonly used = new Uint32Array(RING);
  private readonly pair: [InputBits, InputBits] = [NEUTRAL, NEUTRAL];
  /** appui bref reçu alors que le délai d'entrée venait de raccourcir : à placer au tick suivant */
  private sticky = 0;
  private delay = 2;
  private delayWish = { delay: 2, since: 0 };

  private acc = 0;
  private lastUpdate = 0;
  private lastSent = 0;
  private stalled = false;
  private stallSince = 0;
  private depth = { ticks: 0, at: 0 };

  private upSent = false;
  private peerUp = false;
  private peerAway = false;
  private startAt: number | null = null;

  private peerAck = 0;
  private lead = 0;
  private peerLead = 0;
  private heard = false;

  private readonly hashes = new Map<number, number>();
  private lastHash = { tick: 0, hash: 0 };
  private resync = 0;
  private resyncAt = -Infinity;
  private pendingState: StatePacket | null = null;
  /** dernier tick dont les évènements confirmés sont sortis */
  private toldTick = 0;
  /** tick de fin de partie ; les pistes s'arrêtent là, comme en solo */
  private overTick = 0;
  /** partie finie et coéquipier parti : `live` continue seule pour que les motos finissent de freiner */
  private adrift = false;
  /** `truth` vient d'un état envoyé par l'hôte : il peut contenir n'importe quoi */
  private foreign = false;
  /** la simulation ne peut plus avancer : on garde la dernière image et les résultats */
  private broken = false;

  /** `await initPhysics()` doit avoir eu lieu avant. */
  constructor(o: RollbackOptions) {
    this.level = o.level;
    this.looks = o.looks;
    this.faces = o.faces;
    this.me = o.me;
    this.local = [o.me];
    this.match = o.match;
    this.port = o.port;
    this.input = o.input ?? null;
    this.now = o.now ?? (() => performance.now());
    const setups = o.looks.map((l) => ({ bike: l.bike }));
    this.live = new Sim(o.level, setups);
    this.truth = new Sim(o.level, setups);
    this.varCount = this.truth.save().vars.length;
    this.gate = new EventGate(o.me);
    this.prev = this.cur = this.live.view();
  }

  /** L'écran de jeu crée ses contrôles après avoir reçu la session : il les branche ici. */
  setInput(source: InputSource | null): void {
    this.input = source;
  }

  get alpha(): number {
    return Math.min(1, this.acc / STEP_MS);
  }
  get over(): boolean {
    return this.overTick > 0 || this.ended !== null;
  }
  get net(): { kind: 'p2p' | 'relay'; rttMs: number; rollback: number; stalled: boolean } {
    return {
      kind: this.port.kind,
      rttMs: Math.round(this.port.rttMs),
      rollback: this.now() - this.depth.at < 1000 ? this.depth.ticks : 0,
      stalled: this.stalled,
    };
  }

  // ───────────────────────── boucle ─────────────────────────
  update(dtMs: number): void {
    if (this.final || this.ended || this.broken) return;
    try {
      this.run(dtMs);
    } catch (e) {
      // un état falsifié peut passer tous les contrôles puis faire échouer le moteur physique à chaque pas ;
      // sans lui, une erreur ici est un vrai défaut, à laisser voir
      if (!this.foreign) throw e;
      this.halt(e);
    }
  }
  /** L'état reçu de l'hôte est inutilisable et le nôtre a divergé : il n'y a plus de partie commune. */
  private halt(why: unknown): void {
    console.warn('[réseau] état de l’hôte refusé', why);
    this.broken = true;
    this.end('peer-lost');
  }

  private run(dtMs: number): void {
    const begin = performance.now();
    const now = this.now();
    if (!this.upSent) {
      this.upSent = true;
      this.stallSince = now;
      this.port.send({ t: 'up', match: this.match });
      this.agreeOnStart();
    }
    if (this.startAt === null || now < this.startAt) {
      this.watch(now, 'start');
      return;
    }
    if (this.lastUpdate === 0) this.adaptDelay(now, true);
    this.lastUpdate = now;

    this.adaptDelay(now, false);
    this.reconcile();
    // aimant sur 60 Hz (voir FixedStepper) : sans lui on alternerait 0 et 2 ticks par image
    const dt = Math.abs(dtMs - STEP_MS) < 0.9 ? STEP_MS : Math.max(0, dtMs);
    this.acc += dt * this.pace();
    let steps = 0;
    let blocked = false;
    while (this.acc >= STEP_MS - 1e-6) {
      if (!this.canAdvance()) {
        blocked = true;
        this.acc = STEP_MS;
        break;
      }
      if (steps === MAX_CATCH_UP) {
        this.acc = 0;
        break;
      }
      this.advance();
      this.acc = Math.max(0, this.acc - STEP_MS);
      steps++;
    }
    this.reconcile();

    if (blocked) {
      if (!this.stalled) this.stallSince = now;
      else this.stats.stalledMs += dtMs;
      this.stalled = true;
      this.watch(now, 'lost');
    } else {
      this.stalled = false;
      this.waiting = null;
    }
    // à l'arrêt, on continue de parler : c'est peut-être notre dernier paquet qui s'est perdu
    if (steps > 0 || now - this.lastSent > 30) this.transmit(now);

    const ms = performance.now() - begin;
    this.stats.cpuMs += (ms - this.stats.cpuMs) * 0.05;
    this.stats.cpuMaxMs = Math.max(this.stats.cpuMaxMs, ms);
  }

  /** tick à l'écran */
  private get shown(): number {
    return this.merged ? this.truth.tick : this.live.tick;
  }
  private canAdvance(): boolean {
    return this.adrift || this.shown + 1 - this.known <= MAX_PREDICT || this.overTick > 0;
  }
  /** dernier tick dont on connaît l'entrée du coéquipier */
  private get known(): number {
    return this.theirs.length - 1;
  }

  /** Un tick de plus à l'écran. */
  private advance(): void {
    const t = this.shown + 1;
    this.sample(t + this.delay);
    if (this.merged && t <= this.known) this.confirmTick(t, true);
    else {
      if (this.merged) {
        this.live.load(this.truth.save());
        this.merged = false;
      }
      this.guess(t);
    }
    this.stats.ticks++;
    this.smoother.decay();
    this.prev = this.cur;
    this.cur = this.smoother.apply((this.merged ? this.truth : this.live).view());
  }
  /** Un pas de `live`, avec l'entrée du coéquipier devinée si besoin. */
  private guess(t: number): void {
    const theirs = this.theirInput(t);
    this.used[t % RING] = theirs;
    this.live.step(this.inputs(t, theirs));
    this.gate.predicted(this.live.events);
  }

  private inputs(t: number, theirs: InputBits): [InputBits, InputBits] {
    this.pair[this.me] = this.mine[t] ?? NEUTRAL;
    this.pair[1 - this.me] = theirs;
    return this.pair;
  }
  /** Entrée connue, sinon la dernière connue sans ses appuis brefs. */
  private theirInput(t: number): InputBits {
    return t < this.theirs.length ? this.theirs[t] : this.theirs[this.known] & ~ONE_SHOT;
  }

  /** Lit les commandes locales et les programme pour le tick `at` (maintenant + délai). */
  private sample(at: number): void {
    const raw = this.input ? this.input(this.me) : NEUTRAL;
    const bits = Number.isInteger(raw) && raw >= 0 && raw < 1 << 17 ? raw : NEUTRAL;
    if (this.mine.length > at) {
      // le délai vient de raccourcir : ce tick a déjà son entrée, on ne garde que les appuis brefs
      this.sticky = (this.sticky & ~(bits & EMOTE ? EMOTE : 0)) | (bits & ONE_SHOT);
      return;
    }
    const last = this.mine[this.mine.length - 1] & ~ONE_SHOT;
    while (this.mine.length < at) this.mine.push(last);
    const emote = bits & EMOTE || this.sticky & EMOTE;
    this.mine.push((bits & ~EMOTE) | emote | (this.sticky & (1 << 13)));
    this.sticky = 0;
  }

  // ───────────────────────── confirmation et retour en arrière ─────────────────────────
  private reconcile(): void {
    if (this.adrift) return;
    if (this.pendingState && this.pendingState.tick <= this.known) this.adopt(this.pendingState);
    if (this.merged) return;
    const from = this.truth.tick;
    const shown = this.live.tick;
    // après l'arrivée, plus personne n'attend : si l'écart devient trop grand, on se sépare
    if (shown - from >= RING) {
      this.adrift = true;
      return;
    }
    const to = Math.min(shown, this.known);
    let wrong = false;
    for (let t = from + 1; t <= to; t++) if (this.used[t % RING] !== this.theirs[t]) wrong = true;
    this.confirm(to);
    if (wrong) this.redisplay(shown);
    // tout ce qui était deviné est confirmé : les deux simulations sont identiques
    else if (to === shown) this.merged = true;
  }

  private confirm(to: number): void {
    for (let t = this.truth.tick + 1; t <= to; t++) this.confirmTick(t, false);
  }
  /** onScreen : ce tick n'a jamais été montré, ses évènements immédiats sortent maintenant. */
  private confirmTick(t: number, onScreen: boolean): void {
    this.truth.step(this.inputs(t, this.theirs[t]));
    if (onScreen) this.gate.predicted(this.truth.events);
    if (t > this.toldTick) {
      this.toldTick = t;
      this.gate.confirmed(this.truth.events);
    }
    if (this.truth.over && this.overTick === 0) this.overTick = t;
    if (t % HASH_EVERY === 0) {
      this.lastHash = { tick: t, hash: this.truth.hash() };
      this.hashes.set(t, this.lastHash.hash);
      this.hashes.delete(t - HASH_EVERY * 8);
    }
  }

  /** Repart de l'état confirmé et rejoue jusqu'au tick affiché ; l'écart visible est ensuite lissé. */
  private redisplay(shown: number): void {
    const from = this.truth.tick;
    const to = Math.max(shown, from);
    this.gate.replayFrom(from);
    this.merged = from === to;
    if (!this.merged) {
      this.live.load(this.truth.save());
      for (let t = from + 1; t <= to; t++) this.guess(t);
    }
    const fresh = (this.merged ? this.truth : this.live).view();
    const jumped = this.smoother.absorb(this.cur, fresh);
    this.cur = this.smoother.apply(fresh);
    if (jumped) this.prev = this.cur;

    const depth = to - from;
    this.stats.rollbacks++;
    this.stats.replayed += depth;
    this.stats.deepest = Math.max(this.stats.deepest, depth);
    const now = this.now();
    if (depth >= this.depth.ticks || now - this.depth.at > 500) this.depth = { ticks: depth, at: now };
  }

  // ───────────────────────── horloges ─────────────────────────
  /**
   * Chacun mesure de combien il devance ce qu'il reçoit de l'autre ; la latence compte dans les deux
   * mesures, donc leur différence l'élimine. Celui qui est en avance ralentit de quelques pour cent.
   */
  private pace(): number {
    const ahead = this.heard ? (this.lead - this.peerLead) / 2 : 0;
    this.stats.ahead = ahead;
    if (ahead > 0.25) return 1 - Math.min(0.08, (ahead - 0.25) * 0.02);
    // en retard : une légère accélération évite au coéquipier de porter seul un gros écart
    if (ahead < -0.75) return 1 + Math.min(0.04, (-ahead - 0.75) * 0.01);
    return 1;
  }

  /** Plus la latence est forte, plus on retarde nos propres entrées, pour limiter les corrections. */
  private adaptDelay(now: number, immediate: boolean): void {
    const rtt = this.port.rttMs;
    const wish = rtt <= 0 ? 2 : rtt < 12 ? 1 : rtt < 90 ? 2 : rtt < 150 ? 3 : 4;
    if (wish !== this.delayWish.delay) this.delayWish = { delay: wish, since: now };
    if (immediate || (wish !== this.delay && now - this.delayWish.since > 2000)) {
      this.delay = wish;
      this.stats.delay = wish;
    }
  }

  private agreeOnStart(): void {
    if (this.me !== 0 || !this.upSent || !this.peerUp || this.startAt !== null) return;
    // le temps que le message arrive, avec une marge pour qu'une image longue ne décale pas le départ
    const wait = Math.min(1000, 120 + this.port.rttMs);
    this.startAt = this.now() + wait;
    this.port.send({ t: 'go', match: this.match, in: wait });
  }

  // ───────────────────────── attente du coéquipier ─────────────────────────
  private watch(now: number, usual: 'start' | 'lost'): void {
    const stuck = now - this.stallSince;
    const silence = this.port.silence();
    if (stuck < NOTICE_MS) {
      this.waiting = null;
      return;
    }
    const lost = silence > SILENT_MS;
    // « absent » seulement s'il a lui-même annoncé quitter l'onglet : un appareil qui rame n'est pas un départ
    const reason = this.peerAway && !lost ? 'away' : lost ? 'lost' : usual;
    const left = lost ? LOST_MS - silence : AWAY_MS - stuck;
    if (left <= 0) this.end('peer-lost');
    else this.waiting = { reason, left: Math.ceil(left / 1000) };
  }

  /** Fin anticipée. Après l'arrivée, le départ du coéquipier ne change plus rien. */
  end(why: 'peer-left' | 'peer-lost'): void {
    if (this.final || this.ended) return;
    if (this.overTick > 0) {
      this.adrift = true;
      return;
    }
    this.ended = why;
    this.waiting = null;
    this.stalled = false;
    // s'il se réveille maintenant, il attendrait deux minutes quelqu'un qui n'enverra plus rien
    this.port.send({ t: 'ended', match: this.match });
  }

  /** Appelé par Room quand cet onglet est masqué ou revient. */
  setAway(on: boolean): void {
    if (!this.final && !this.ended) this.port.send({ t: 'away', match: this.match, on });
  }

  // ───────────────────────── réseau ─────────────────────────
  private transmit(now: number): void {
    this.lastSent = now;
    const first = Math.min(this.peerAck + 1, this.mine.length);
    this.port.sendFast(
      encodeInputs({
        match: this.match & 255,
        resync: this.resync & 255,
        tick: this.shown,
        ack: this.known,
        lead: this.lead,
        hashTick: this.lastHash.tick,
        hash: this.lastHash.hash,
        first,
        inputs: this.mine.slice(first, first + MAX_PACKET_INPUTS),
      }),
    );
  }

  receiveFast(b: Uint8Array): void {
    if (this.final || this.ended) return;
    const p = decodeInputs(b);
    if (!p || p.match !== (this.match & 255)) return;
    if (p.ack >= this.mine.length || p.first > this.theirs.length) return;
    // ses entrées ne peuvent devancer les nôtres que de la prédiction et du délai maximum : le surplus
    // est ignoré, il sera répété tant qu'on ne l'a pas acquitté
    const limit = this.mine.length + MAX_PREDICT + 8;
    for (let i = this.theirs.length - p.first; i < p.inputs.length && this.theirs.length <= limit; i++) this.theirs.push(p.inputs[i]);
    this.peerAck = Math.max(this.peerAck, p.ack);
    if (this.lastUpdate > 0) this.measureLead(p);
    this.compare(p);
  }

  private measureLead(p: InputPacket): void {
    // position exacte entre deux ticks, sinon la mesure dépendrait de l'instant de l'image
    const here = this.shown + (this.stalled ? 0 : Math.min(3, (this.acc + this.now() - this.lastUpdate) / STEP_MS));
    const raw = Math.max(-15, Math.min(15, here - p.tick));
    this.lead = this.heard ? this.lead + (raw - this.lead) * 0.1 : raw;
    this.peerLead = p.lead;
    this.heard = true;
  }

  receive(m: SessionMsg): void {
    if (this.final || m.match !== this.match) return;
    switch (m.t) {
      case 'up':
        this.peerUp = true;
        return this.agreeOnStart();
      case 'go':
        if (this.me === 1 && this.startAt === null) this.startAt = this.now() + Math.max(0, m.in - this.port.rttMs / 2);
        return;
      case 'away':
        this.peerAway = m.on;
        return;
      case 'ended':
        this.end('peer-lost');
    }
  }

  // ───────────────────────── empreintes et resynchronisation ─────────────────────────
  private compare(p: InputPacket): void {
    if (p.hashTick === 0 || p.resync !== (this.resync & 255)) return;
    const ours = this.hashes.get(p.hashTick);
    if (ours === undefined || ours === p.hash) return;
    this.hashes.delete(p.hashTick);
    this.stats.desyncs++;
    const now = this.now();
    if (this.me !== 0 || now - this.resyncAt < RESYNC_GAP_MS) return;
    // l'hôte fait foi : il envoie son état complet et l'invité repart de là
    this.resyncAt = now;
    this.resync++;
    this.forgetHashes();
    this.port.sendState(
      encodeState({ match: this.match & 255, resync: this.resync & 255, tick: this.truth.tick, hash: this.truth.hash(), state: this.truth.save() }),
    );
  }
  private forgetHashes(): void {
    this.hashes.clear();
    this.lastHash = { tick: 0, hash: 0 };
  }

  receiveState(b: Uint8Array): void {
    if (this.final || this.ended || this.me !== 1) return;
    const p = decodeState(b);
    if (!p || p.match !== (this.match & 255) || p.state.vars.length !== this.varCount || p.tick >= this.mine.length) return;
    // s'il devance nos entrées reçues, on attend le prochain paquet : une piste ne doit pas avoir de trou
    this.pendingState = p;
  }
  /** Lève si l'état est inutilisable ; update() arrête alors la partie. */
  private adopt(p: StatePacket): void {
    const shown = this.shown;
    this.pendingState = null;
    this.foreign = true;
    // le tick de l'état est rejoué jusqu'à maintenant : un mensonge ici figerait l'onglet
    if (p.tick < this.truth.tick - MAX_REPLAY || !p.state.vars.every(Number.isFinite)) throw new Error('état périmé ou illisible');
    this.truth.load(p.state);
    if (this.truth.tick !== p.tick || this.truth.hash() !== p.hash) throw new Error('état incohérent');
    this.resync = p.resync;
    this.forgetHashes();
    this.overTick = this.truth.over ? Math.max(1, Math.min(this.overTick || p.tick, p.tick)) : 0;
    this.confirm(Math.min(shown, this.known));
    this.redisplay(shown);
  }

  // ───────────────────────── résultats ─────────────────────────
  drainEvents(): SimEvent[] {
    return this.gate.drain();
  }
  tracks(): InputBits[][] {
    const end = this.overTick || (this.final ? this.finalTick : this.truth.tick);
    const mine = this.mine.slice(1, end + 1);
    const theirs = this.theirs.slice(1, end + 1);
    return this.me === 0 ? [mine, theirs] : [theirs, mine];
  }
  results(): PlayerResult[] {
    return this.final ?? this.truth.results();
  }
  private finalTick = 0;

  /** Les résultats et les pistes restent lisibles après coup. */
  dispose(): void {
    if (this.final) return;
    this.final = this.truth.results();
    this.finalTick = this.truth.tick;
    this.input = null;
    this.waiting = null;
    for (const sim of [this.live, this.truth]) {
      try {
        sim.free();
      } catch (e) {
        // moteur interrompu en plein calcul par un état falsifié : sa mémoire est perdue, pas le reste du jeu
        if (!this.broken) throw e;
      }
    }
  }
}
