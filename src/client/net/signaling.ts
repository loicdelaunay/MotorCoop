/** Connexion au serveur de salons : ouverture, reprise automatique après une coupure, battement de cœur. */
import { parseServerMsg, type ClientMsg, type ServerMsg } from '../../shared/net/protocol';
import { NetError, type NetErrorType } from './config';

export type Welcome = Extract<ServerMsg, { t: 'room' }>;
/** première demande : créer un salon ou en rejoindre un */
export type Entry = Extract<ClientMsg, { t: 'create' | 'join' }>;
export interface SignalingEvents {
  onMessage(m: ServerMsg): void;
  onBinary(b: Uint8Array): void;
  /** connexion au serveur coupée : une reprise est en cours */
  onCut(): void;
  /** place obtenue, ou retrouvée après une coupure ; appelé avant tout autre message */
  onWelcome(w: Welcome): void;
  /** plus aucun espoir de reprise */
  onDead(type: NetErrorType): void;
}

const OPEN_TIMEOUT_MS = 8000;
const PING_MS = 3000;
/** un ping sans réponse pendant ce temps : le Wi-Fi a changé sans que le navigateur le dise */
const PONG_TIMEOUT_MS = 6000;

export class Signaling {
  private ws: WebSocket | null = null;
  private version = '';
  private welcome: Welcome | null = null;
  private closed = false;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pingTimer: ReturnType<typeof setInterval>;
  private pingSentAt = 0;
  private lostAt = 0;
  /** partie en cours ou joueur actif : tient le salon ouvert côté serveur */
  busy = false;

  constructor(
    private readonly url: string,
    private readonly on: SignalingEvents,
  ) {
    this.pingTimer = setInterval(() => this.heartbeat(), PING_MS);
  }

  get up(): boolean {
    return this.welcome !== null && this.ws?.readyState === WebSocket.OPEN;
  }

  /** Première connexion : rejette avec une NetError si le salon ne peut pas être créé ou rejoint. */
  open(first: Entry): Promise<void> {
    this.version = first.v;
    return new Promise((resolve, reject) => {
      this.connect(first, resolve, (type) => {
        this.close();
        reject(new NetError(type));
      });
    });
  }

  private connect(first: ClientMsg, done: () => void, fail: (type: NetErrorType) => void): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      return fail('offline');
    }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    this.pingSentAt = 0;
    let settled = false;
    /** cette connexion-ci a obtenu sa place : elle seule peut la perdre */
    let seated = false;
    const settle = (f: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      f();
    };
    const timer = setTimeout(() => {
      settle(() => fail('offline'));
      ws.close();
    }, OPEN_TIMEOUT_MS);
    ws.onopen = () => ws.send(JSON.stringify(first));
    ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      if (this.ws !== ws) return;
      if (typeof e.data !== 'string') return this.on.onBinary(new Uint8Array(e.data));
      const m = parseServerMsg(e.data);
      if (!m) return;
      if (m.t === 'pong') {
        this.pingSentAt = 0;
        return;
      }
      if (m.t === 'room') {
        seated = true;
        this.welcome = m;
        this.on.onWelcome(m);
        return settle(done);
      }
      if (m.t === 'error' && !settled) return settle(() => fail(m.e));
      this.on.onMessage(m);
      // après une erreur le serveur ferme : inutile de tenter une reprise
      if (m.t === 'error') this.close();
    };
    ws.onclose = () => {
      clearTimeout(timer);
      if (this.ws !== ws) return;
      this.ws = null;
      if (!settled) return settle(() => fail('offline'));
      // un essai de reprise manqué a déjà lancé le suivant : ce n'est pas une nouvelle coupure
      if (!seated || this.closed) return;
      this.on.onCut();
      this.lostAt = Date.now();
      this.attempt = 0;
      this.retry();
    };
  }

  private retry(): void {
    const w = this.welcome;
    if (this.closed || !w) return;
    // la place n'est gardée qu'un temps ; on insiste un peu plus au cas où les horloges diffèrent
    const kept = w.me === 0 && !this.busy ? w.hostGraceMs : w.graceMs;
    if (Date.now() - this.lostAt > kept + 5000) {
      this.close();
      return this.on.onDead('offline');
    }
    const wait = Math.min(4000, 250 * 2 ** this.attempt++);
    this.retryTimer = setTimeout(() => {
      this.connect(
        { t: 'resume', v: this.version, code: w.code, token: w.token },
        () => undefined,
        (e) => {
          if (e === 'offline' || e === 'busy' || e === 'rate') return this.retry();
          this.close();
          this.on.onDead(e === 'not-found' ? 'closed' : e);
        },
      );
    }, wait);
  }

  private heartbeat(): void {
    const ws = this.ws;
    if (!this.up || !ws) return;
    const now = Date.now();
    if (this.pingSentAt > 0 && now - this.pingSentAt > PONG_TIMEOUT_MS) {
      // onclose peut mettre une minute à venir sur une connexion morte : on la remplace tout de suite
      ws.close();
      ws.onclose?.(new Event('close') as CloseEvent);
      return;
    }
    if (this.pingSentAt === 0) this.pingSentAt = now;
    this.send({ t: 'ping', busy: this.busy });
  }

  send(m: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
  sendBinary(b: Uint8Array<ArrayBuffer>): boolean {
    if (!this.up) return false;
    this.ws!.send(b);
    return true;
  }
  backlog(): number {
    return this.ws?.bufferedAmount ?? 0;
  }

  /** leave : libère la place tout de suite, le coéquipier est prévenu sans attendre. */
  close(leave = false): void {
    if (this.closed) return;
    if (leave) this.send({ t: 'leave' });
    this.closed = true;
    clearInterval(this.pingTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
