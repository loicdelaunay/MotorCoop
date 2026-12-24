/**
 * Salon à deux, vu de l'interface. Assemble le serveur de salons (Signaling), la connexion directe
 * (Direct), le lien fiable au-dessus des deux (Link) et la partie en cours (RollbackSession).
 */
import { signal, type Signal } from '@preact/signals';
import { levelHash } from '../../shared/api';
import { sanitizeLook, type FaceSet, type PlayerLook } from '../../shared/cosmetics';
import { levelById, LEVELS } from '../../shared/levels';
import { Blob as BlobKind } from '../../shared/net/frames';
import { cleanFace, parsePeerMsg, type PeerMsg } from '../../shared/net/peer';
import {
  DEFAULT_STUN,
  GRACE_MS,
  HOST_GRACE_MS,
  normalizeCode,
  versionOf,
  type PeerPresence,
  type ServerMsg,
} from '../../shared/net/protocol';
import { initPhysics } from '../../shared/sim/sim';
import type { GameSession, InputSource } from '../game/session';
import { buildOf, netConfig, NetError, socketUrl, type NetErrorType } from './config';
import { Direct, rtcAvailable } from './direct';
import { Link, type Pipe } from './link';
import { RollbackSession, warmUp, type SessionPort, type Waiting } from './rollback';
import { Signaling, type Entry, type Welcome } from './signaling';
import { forgetSeat, keepSeat, leaveSeat, seatToken } from './seat';
import './texts';

export interface RoomPlayer {
  look: PlayerLook;
  /** visage webcam, reçu quand le pilote se dit prêt ; null tant qu'il n'est pas là ou s'il n'en a pas */
  face: FaceSet | null;
  ready: boolean;
  /** false pendant une coupure ; sa place lui est gardée */
  present: boolean;
}
export interface RoomState {
  /**
   * waiting : seul dans le salon ; lobby : à deux, choix du niveau ; loading : préparation du niveau ;
   * playing : une session a été donnée à onStart ; closed : ce salon ne servira plus.
   */
  step: 'waiting' | 'lobby' | 'loading' | 'playing' | 'closed';
  code: string;
  me: 0 | 1;
  /** indice = numéro de joueur ; l'hôte est toujours le joueur 0 */
  players: [RoomPlayer | null, RoomPlayer | null];
  levelId: string | null;
  /** connecting : on cherche encore le chemin direct (4 s au plus), le salon marche déjà */
  transport: 'none' | 'connecting' | 'p2p' | 'relay';
  /** aller-retour en ms, 0 = pas encore mesuré */
  rttMs: number;
  /** liaison avec le serveur de salons ; sa perte n'interrompt pas une partie en direct */
  online: boolean;
  /** quelqu'un manque ; self = c'est notre connexion qui est coupée ; left = secondes avant abandon */
  waiting: { reason: Waiting['reason'] | 'self'; left: number } | null;
  /** dernier incident ; fatal = le salon est fermé. Effacé par la prochaine action. */
  error: { type: NetErrorType; fatal: boolean } | null;
}

const TICK_MS = 50;
const SILENT_MS = 1500;
/** Au-delà, l'un des deux n'arrivera pas à charger : on revient au choix du niveau. */
const LOAD_TIMEOUT_MS = 45_000;
/** On attend le visage du coéquipier avant de lancer, mais pas indéfiniment. */
const FACE_WAIT_MS = 4000;
/** Calculée ici parce que ce fichier importe la simulation : le nom du fichier construit change avec elle. */
const VERSION = versionOf(LEVELS, buildOf(import.meta.url));

export class Room {
  /** Crée un salon ; l'appelant devient l'hôte. Rejette avec une NetError. */
  static create(look: PlayerLook): Promise<Room> {
    return Room.enter({ t: 'create', v: VERSION }, look);
  }
  /** Rejoint un salon. Rejette avec une NetError (code inconnu, salon complet, version différente…). */
  static async join(code: string, look: PlayerLook): Promise<Room> {
    const c = normalizeCode(code);
    if (!c) throw new NetError('not-found');
    // page rechargée par mégarde : on reprend sa place au lieu de la trouver occupée par soi-même
    const token = await seatToken(c);
    return Room.enter(token ? { t: 'join', v: VERSION, code: c, token } : { t: 'join', v: VERSION, code: c }, look);
  }
  private static async enter(first: Entry, look: PlayerLook): Promise<Room> {
    const r = new Room(look);
    try {
      await r.sig.open(first);
    } catch (e) {
      // personne ne recevra ce salon : sans cela, sa minuterie tournerait jusqu'à la fermeture de la page
      r.shut(null);
      throw e;
    }
    return r;
  }

  /** tout ce que l'interface affiche */
  readonly state: Signal<RoomState>;

  private readonly sig: Signaling;
  private link: Link | null = null;
  private direct: Direct | null = null;
  private session: RollbackSession | null = null;
  private input: InputSource | null = null;
  private readonly startCallbacks: ((s: GameSession) => void)[] = [];
  private readonly timer: ReturnType<typeof setInterval>;
  private stun: string[] = [DEFAULT_STUN];
  private graceMs = GRACE_MS;
  private hostGraceMs = HOST_GRACE_MS;
  /** début de la coupure avec le serveur */
  private cutAt = 0;

  private peerId = 0;
  /** le serveur voit le coéquipier connecté : le relais fonctionne */
  private peerOn = false;
  private directDeadline = 0;
  /** serveur perdu pour de bon ; sans conséquence tant que le direct tient */
  private serverGone: NetErrorType | null = null;
  /** place du coéquipier libérée côté serveur alors qu'on joue encore ensemble en direct */
  private peerGone = false;

  private look: PlayerLook;
  private face: FaceSet | null = null;
  /** dernier visage envoyé à CE coéquipier */
  private faceSent: FaceSet | null = null;
  /**
   * On s'est dit prêt avec CE coéquipier. Un code de quatre lettres peut se deviner : avant cet accord, le
   * visage webcam ne part pas vers quelqu'un qui vient d'entrer.
   */
  private accepted = false;
  private peerFaceComing = false;

  private match = 0;
  private loading: { match: number; since: number; mine: boolean; theirs: boolean } | null = null;
  private publishedAt = 0;

  private constructor(look: PlayerLook) {
    this.look = sanitizeLook(look, 0);
    this.state = signal<RoomState>({
      step: 'waiting',
      code: '',
      me: 0,
      players: [null, null],
      levelId: null,
      transport: 'none',
      rttMs: 0,
      online: false,
      waiting: null,
      error: null,
    });
    this.sig = new Signaling(socketUrl(), {
      onWelcome: (w) => this.onWelcome(w),
      onMessage: (m) => this.onServer(m),
      onBinary: (b) => this.link?.receive('relay', b),
      onCut: () => {
        this.cutAt = performance.now();
        this.patch({ online: false });
      },
      onDead: (type) => this.loseServer(type),
    });
    this.timer = setInterval(() => this.tick(), TICK_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
  }

  get code(): string {
    return this.state.peek().code;
  }
  get me(): 0 | 1 {
    return this.state.peek().me;
  }
  private get you(): 0 | 1 {
    return this.me === 0 ? 1 : 0;
  }
  private get closed(): boolean {
    return this.state.peek().step === 'closed';
  }

  // ───────────────────────── actions de l'interface ─────────────────────────
  /** face n'est envoyé que si le pilote a choisi son visage webcam (look.face = -1), et une fois prêt. */
  setLook(look: PlayerLook, face: FaceSet | null): void {
    this.look = sanitizeLook(look, this.me);
    this.face = this.look.face < 0 && face ? cleanFace(face) : null;
    if (this.look.face < 0 && face && !this.face) console.warn('[réseau] visage refusé : image illisible ou de plus de 60 Ko');
    this.patchPlayer(this.me, { look: this.look, face: this.face });
    this.sendLook();
  }
  /** Hôte seulement. Pendant une partie terminée, prépare la suivante sans repasser par le salon. */
  selectLevel(id: string): void {
    const s = this.state.peek();
    if (this.me !== 0 || this.closed || id === s.levelId || !levelById(id)) return;
    if (s.step === 'loading' || (s.step === 'playing' && !this.session?.over)) this.leaveLevel();
    this.changeLevel(id);
    this.patch({ error: null });
    this.link?.send({ t: 'level', id } satisfies PeerMsg);
  }
  setReady(ready: boolean): void {
    if (this.closed) return;
    this.patchPlayer(this.me, { ready });
    this.patch({ error: null });
    const reveal = ready && this.peerId !== 0 && !this.accepted;
    if (reveal) this.accepted = true;
    // annoncé avant « prêt », pour que l'autre l'attende ; envoyé après, pour ne pas retarder « prêt »
    if (reveal && this.face) this.announceLook();
    this.link?.send({ t: 'ready', on: ready, level: this.state.peek().levelId } satisfies PeerMsg);
    if (reveal) this.sendFace();
    this.startIfReady();
  }
  /** Appelé à chaque début de partie, avec une session prête à jouer. */
  onStart(cb: (s: GameSession) => void): void {
    this.startCallbacks.push(cb);
    const s = this.session;
    if (s && this.state.peek().step === 'playing') queueMicrotask(() => cb(s));
  }
  /** Commandes des parties à venir et en cours. Par défaut : celles de l'écran de jeu affiché (liveInput). */
  setInput(source: InputSource | null): void {
    this.input = source;
    if (source) this.session?.setInput(source);
  }
  /** Hôte seulement : relance le niveau en cours pour les deux, sans attendre « prêt ». */
  restart(): void {
    if (this.me === 0 && this.state.peek().step === 'playing' && this.link?.active) this.launch();
  }
  /** Retour au choix du niveau, pour les deux. */
  leaveLevel(): void {
    const { step } = this.state.peek();
    if (step !== 'playing' && step !== 'loading') return;
    this.link?.send({ t: 'lobby' } satisfies PeerMsg);
    this.toLobby();
  }
  close(): void {
    if (this.closed) return;
    this.link?.send({ t: 'bye' } satisfies PeerMsg);
    this.sig.close(true);
    forgetSeat();
    this.shut(null);
  }

  // ───────────────────────── état ─────────────────────────
  private patch(p: Partial<RoomState>): void {
    const s = this.state.peek();
    if ((Object.keys(p) as (keyof RoomState)[]).some((k) => !Object.is(s[k], p[k]))) this.state.value = { ...s, ...p };
  }
  private patchPlayer(i: 0 | 1, p: Partial<RoomPlayer>): void {
    const s = this.state.peek();
    const old = s.players[i];
    if (!old || (Object.keys(p) as (keyof RoomPlayer)[]).every((k) => Object.is(old[k], p[k]))) return;
    const players: RoomState['players'] = [s.players[0], s.players[1]];
    players[i] = { ...old, ...p };
    this.state.value = { ...s, players };
  }
  private setPlayer(i: 0 | 1, p: RoomPlayer | null): void {
    const players: RoomState['players'] = [...this.state.peek().players];
    players[i] = p;
    this.patch({ players });
  }
  private setWaiting(w: RoomState['waiting']): void {
    const old = this.state.peek().waiting;
    if (old?.reason !== w?.reason || old?.left !== w?.left) this.patch({ waiting: w });
  }
  private changeLevel(id: string | null): void {
    const before = this.state.peek().levelId;
    if (before === id) return;
    this.patch({ levelId: id });
    // un accord donné pour un niveau ne vaut pas pour un autre
    if (before !== null) this.unready();
  }
  private unready(): void {
    this.patchPlayer(0, { ready: false });
    this.patchPlayer(1, { ready: false });
  }

  // ───────────────────────── serveur ─────────────────────────
  private onWelcome(w: Welcome): void {
    const first = this.code === '';
    this.stun = netConfig.stun ?? w.stun;
    this.graceMs = w.graceMs;
    this.hostGraceMs = w.hostGraceMs;
    keepSeat(w.code, w.token);
    if (first) {
      this.look = sanitizeLook(this.look, w.me);
      const players: RoomState['players'] = [null, null];
      players[w.me] = { look: this.look, face: this.face, ready: false, present: true };
      this.patch({ code: w.code, me: w.me, players });
    }
    this.patch({ online: true });
    if (w.peer) this.onPresence(w.peer);
    // sa place a été libérée pendant que notre propre connexion était coupée
    else if (this.peerId !== 0) this.losePeer('timeout');
  }
  private onServer(m: ServerMsg): void {
    if (this.closed) return;
    switch (m.t) {
      case 'peer':
        if (m.gone === undefined) this.onPresence(m);
        else if (m.id === this.peerId) this.losePeer(m.gone);
        return;
      case 'signal':
        return this.direct?.signal(m.d);
      case 'error':
        return this.loseServer(m.e);
    }
  }
  private onPresence(p: PeerPresence): void {
    this.peerOn = p.on;
    if (p.id !== this.peerId) this.meet(p.id);
  }
  /** Le direct peut survivre au serveur : on ne ferme que si plus rien ne nous relie. */
  private loseServer(type: NetErrorType): void {
    this.serverGone = type;
    this.patch({ online: false });
    if (!this.directAlive()) this.shut(type);
  }
  private losePeer(how: 'left' | 'timeout'): void {
    this.peerOn = false;
    if (how === 'timeout' && this.directAlive()) this.peerGone = true;
    else this.farewell(how === 'left' ? 'peer-left' : 'peer-lost');
  }
  private directAlive(): boolean {
    return this.link?.active === 'p2p' && this.link.silence() < SILENT_MS;
  }

  // ───────────────────────── coéquipier ─────────────────────────
  /** Un coéquipier arrive (ou revient après avoir rechargé sa page) : tout repart de zéro avec lui. */
  private meet(id: number): void {
    this.dropPeer('peer-left');
    // il a rechargé sa page pendant la préparation du niveau : cette partie-là n'aura pas lieu
    if (this.state.peek().step === 'loading') this.patch({ step: 'waiting' });
    this.peerId = id;
    const link = new Link({
      now: () => performance.now(),
      onFast: (b) => this.session?.receiveFast(b),
      onJson: (text) => {
        const m = parsePeerMsg(text, this.you);
        if (m && this.link === link) this.onPeer(m);
      },
      onBlob: (kind, bytes) => {
        if (this.link === link) this.onBlob(kind, bytes);
      },
    });
    this.link = link;
    const relay: Pipe = {
      ready: () => this.sig.up && this.peerOn,
      send: (frame) => this.sig.sendBinary(frame),
      backlog: () => this.sig.backlog(),
    };
    link.setPipe('relay', relay);

    const tryDirect = rtcAvailable() && !netConfig.forceRelay;
    this.directDeadline = performance.now() + (tryDirect ? netConfig.directTimeoutMs : 0);
    if (tryDirect) {
      const direct = new Direct(this.me === 0, this.stun, {
        signal: (d) => this.sig.send({ t: 'signal', d }),
        onFrame: (b) => link.receive('p2p', b),
        onOpen: (pipe) => {
          link.setPipe('p2p', pipe);
          this.publish(true);
        },
        onLost: () => link.setPipe('p2p', null),
      });
      this.direct = direct;
      direct.start();
    }

    link.send({ t: 'hello', v: VERSION } satisfies PeerMsg);
    this.sendLook();
    const { levelId, players } = this.state.peek();
    if (this.me === 0) link.send({ t: 'level', id: levelId } satisfies PeerMsg);
    // on a pu se dire prêt en attendant seul
    if (players[this.me]?.ready) link.send({ t: 'ready', on: true, level: this.me === 0 ? levelId : null } satisfies PeerMsg);
    this.publish(true);
  }

  private dropPeer(why: 'peer-left' | 'peer-lost'): void {
    if (this.peerId !== 0) this.unready();
    this.direct?.dispose();
    this.direct = null;
    this.link = null;
    this.peerId = 0;
    this.peerGone = false;
    this.faceSent = null;
    this.accepted = false;
    this.peerFaceComing = false;
    this.loading = null;
    this.session?.end(why);
    this.setWaiting(null);
    this.setPlayer(this.you, null);
  }
  /** Le coéquipier ne reviendra pas. L'hôte garde son salon ouvert, l'invité n'a plus rien à y faire. */
  private farewell(type: 'peer-left' | 'peer-lost'): void {
    if (this.peerId === 0) return;
    this.dropPeer(type);
    if (this.me === 1) return this.shut(type);
    this.patch({ step: 'waiting', transport: 'none', rttMs: 0, error: { type, fatal: false } });
    if (this.serverGone) this.shut(this.serverGone);
  }
  private shut(type: NetErrorType | null): void {
    if (this.closed) return;
    this.dropPeer('peer-lost');
    this.session?.dispose();
    this.session = null;
    clearInterval(this.timer);
    this.sig.close();
    leaveSeat();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    this.patch({ step: 'closed', transport: 'none', rttMs: 0, online: false, error: type ? { type, fatal: true } : null });
  }

  private sendLook(): void {
    this.announceLook();
    this.sendFace();
  }
  private announceLook(): void {
    this.link?.send({ t: 'look', look: this.look, face: this.accepted && this.face !== null } satisfies PeerMsg);
  }
  private sendFace(): void {
    if (!this.link || !this.accepted) return;
    if (this.face && this.face !== this.faceSent) this.link.sendBlob(BlobKind.Face, new TextEncoder().encode(JSON.stringify(this.face)));
    this.faceSent = this.face;
  }

  private onPeer(m: PeerMsg): void {
    const s = this.state.peek();
    const fromHost = this.you === 0;
    switch (m.t) {
      case 'hello':
        if (m.v !== VERSION) this.shut('version');
        return;
      case 'look': {
        const old = s.players[this.you];
        this.peerFaceComing = m.face && !old?.face;
        this.setPlayer(this.you, { look: m.look, face: m.face ? (old?.face ?? null) : null, ready: old?.ready ?? false, present: true });
        if (s.step === 'waiting') this.patch({ step: 'lobby', error: null });
        return;
      }
      case 'level':
        if (fromHost && (m.id === null || levelById(m.id))) this.changeLevel(m.id);
        return;
      case 'ready':
        if (m.level === null || m.level === s.levelId) this.patchPlayer(this.you, { ready: m.on });
        return this.startIfReady();
      case 'load':
        if (fromHost) void this.load(m);
        return;
      case 'loaded':
        if (this.loading?.match === m.match) {
          this.loading.theirs = true;
          this.beginIfLoaded();
        } else if (s.step === 'lobby') {
          // son « retour au salon » a croisé notre « load » : il prépare une partie abandonnée ici
          this.link?.send({ t: 'lobby' } satisfies PeerMsg);
        }
        return;
      case 'start':
        if (fromHost && this.loading?.match === m.match && this.loading.mine) this.begin();
        return;
      case 'failed':
        if (this.loading?.match === m.match) this.toLobby(m.why === 'version' ? 'version' : 'load-failed');
        return;
      case 'lobby':
        if (s.step === 'playing' || s.step === 'loading') this.toLobby();
        return;
      case 'bye':
        return this.farewell('peer-left');
      default:
        this.session?.receive(m);
    }
  }
  private onBlob(kind: BlobKind, bytes: Uint8Array): void {
    if (kind === BlobKind.State) return this.session?.receiveState(bytes);
    this.peerFaceComing = false;
    try {
      const face = cleanFace(JSON.parse(new TextDecoder().decode(bytes)));
      this.patchPlayer(this.you, { face });
      // arrivé après le départ : l'écran de jeu surveille les visages de la session
      if (this.session && this.session.looks[this.you].face < 0) this.session.faces[this.you] = face;
    } catch {
      /* visage illisible : le pilote garde son visage dessiné */
    }
  }

  // ───────────────────────── début et fin d'une partie ─────────────────────────
  private startIfReady(): void {
    const s = this.state.peek();
    const idle = s.step === 'lobby' || (s.step === 'playing' && this.session?.over === true);
    if (this.me !== 0 || !idle || !s.levelId || !s.players[0]?.ready || !s.players[1]?.ready || !this.link?.active) return;
    // sans chemin direct établi, on lui laisse sa chance jusqu'à l'échéance (tick() rappellera)
    if (this.link.active !== 'p2p' && performance.now() < this.directDeadline) return;
    this.launch();
  }
  private launch(): void {
    const s = this.state.peek();
    const level = s.levelId ? levelById(s.levelId) : undefined;
    const guest = s.players[1];
    if (!level || !guest || !this.link) return;
    const m = { t: 'load', match: this.match + 1, id: level.id, hash: levelHash(level), looks: [this.look, guest.look] } satisfies PeerMsg;
    this.link.send(m);
    void this.load(m as Extract<PeerMsg, { t: 'load' }>);
  }

  private async load(m: Extract<PeerMsg, { t: 'load' }>): Promise<void> {
    this.match = m.match;
    const job = { match: m.match, since: performance.now(), mine: false, theirs: false };
    this.loading = job;
    this.unready();
    this.patch({ step: 'loading', levelId: m.id, error: null });
    const level = levelById(m.id);
    if (!level || levelHash(level) !== m.hash) return this.failLoad(m.match, 'version');
    try {
      const [input] = await Promise.all([this.input ?? import('../game/input').then((g) => g.liveInput), initPhysics(), this.peerFace(job.since)]);
      if (this.loading !== job) return;
      const { players } = this.state.peek();
      warmUp(level, m.looks);
      const session = new RollbackSession({
        level,
        looks: m.looks,
        faces: [players[0]?.face ?? null, players[1]?.face ?? null],
        me: this.me,
        match: m.match,
        port: this.port(),
        input: this.input ?? input,
      });
      this.session?.dispose();
      this.session = session;
    } catch (e) {
      console.warn('[réseau] niveau impossible à préparer', e);
      if (this.loading === job) this.failLoad(m.match, 'internal');
      return;
    }
    job.mine = true;
    this.link?.send({ t: 'loaded', match: m.match } satisfies PeerMsg);
    this.beginIfLoaded();
  }
  private failLoad(match: number, why: 'version' | 'internal'): void {
    this.link?.send({ t: 'failed', match, why } satisfies PeerMsg);
    this.toLobby(why === 'version' ? 'version' : 'load-failed');
  }
  private async peerFace(since: number): Promise<void> {
    while (this.peerFaceComing && performance.now() - since < FACE_WAIT_MS) await new Promise((r) => setTimeout(r, TICK_MS));
  }
  private beginIfLoaded(): void {
    const l = this.loading;
    if (this.me !== 0 || !l?.mine || !l.theirs) return;
    this.link?.send({ t: 'start', match: l.match } satisfies PeerMsg);
    this.begin();
  }
  private begin(): void {
    const s = this.session;
    this.loading = null;
    if (!s) return;
    this.patch({ step: 'playing', error: null });
    this.onVisibility();
    for (const cb of this.startCallbacks) cb(s);
  }
  private toLobby(error: NetErrorType | null = null): void {
    this.loading = null;
    this.session?.dispose();
    this.session = null;
    this.setWaiting(null);
    this.unready();
    this.patch({ step: this.state.peek().players[this.you] ? 'lobby' : 'waiting', error: error ? { type: error, fatal: false } : null });
  }

  private port(): SessionPort {
    const room = this;
    return {
      sendFast: (b) => room.link?.sendFast(b),
      send: (m) => room.link?.send(m),
      sendState: (b) => room.link?.sendBlob(BlobKind.State, b),
      get kind() {
        return room.link?.active === 'p2p' ? 'p2p' : 'relay';
      },
      get rttMs() {
        return room.link?.rttMs ?? 0;
      },
      silence: () => room.link?.silence() ?? Infinity,
    };
  }

  // ───────────────────────── surveillance ─────────────────────────
  private readonly onVisibility = (): void => {
    if (typeof document !== 'undefined') this.session?.setAway(document.hidden);
  };

  private tick(): void {
    const link = this.link;
    this.sig.busy = this.state.peek().step === 'playing';
    if (link) {
      link.tick();
      this.checkPeer(link);
      this.startIfReady();
    } else if (this.code !== '') {
      // seul dans le salon : sans cet avertissement, l'hôte partagerait un code peut-être déjà mort
      this.setWaiting(this.state.peek().online ? null : { reason: 'self', left: this.left(this.me, performance.now() - this.cutAt) });
    }
    if (this.loading && performance.now() - this.loading.since > LOAD_TIMEOUT_MS) this.failLoad(this.loading.match, 'internal');
    this.publish(false);
  }
  private checkPeer(link: Link): void {
    const silence = link.silence();
    const silent = silence > SILENT_MS;
    this.patchPlayer(this.you, { present: !silent });
    if (this.serverGone && !this.directAlive()) return this.shut(this.serverGone);
    // Le serveur a déjà libéré sa place : c'est à nous de conclure. Sinon c'est à lui, qui seul sait si la place
    // est encore gardée : renoncer ici laisserait revenir quelqu'un qui croit n'être jamais parti.
    if (this.peerGone && silent) return this.farewell('peer-lost');
    const online = this.state.peek().online;
    const s = this.state.peek().step === 'playing' ? this.session : null;
    if (s && !s.over) this.setWaiting(s.waiting && { reason: s.waiting.reason === 'lost' && !online ? 'self' : s.waiting.reason, left: s.waiting.left });
    else if (silent) this.setWaiting({ reason: online ? 'lost' : 'self', left: this.left(online ? this.you : this.me, silence) });
    else this.setWaiting(null);
  }
  /** Secondes pendant lesquelles la place de ce joueur, absent depuis `ms`, est encore gardée. */
  private left(seat: 0 | 1, ms: number): number {
    const kept = seat === 0 && this.state.peek().step !== 'playing' ? this.hostGraceMs : this.graceMs;
    return Math.max(0, Math.ceil((kept - ms) / 1000));
  }
  /** Chemin et latence : deux fois par seconde suffisent, chaque changement redessine l'interface. */
  private publish(now: boolean): void {
    const t = performance.now();
    if (this.closed || (!now && t - this.publishedAt < 500)) return;
    this.publishedAt = t;
    const active = this.link?.active ?? null;
    const transport = !this.link ? 'none' : active === 'p2p' ? 'p2p' : t < this.directDeadline || !active ? 'connecting' : 'relay';
    const rtt = this.link?.rttMs ?? 0;
    // 0 veut dire « pas encore mesuré » : moins d'une demi-milliseconde compte pour une
    this.patch({ transport, rttMs: rtt > 0 ? Math.max(1, Math.round(rtt)) : 0 });
  }
}
