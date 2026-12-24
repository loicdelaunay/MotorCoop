/**
 * Connexion WebRTC directe. L'hôte propose toujours, l'invité répond : pas de collision possible.
 * Les candidats « .local » (mDNS) que les navigateurs émettent à la place de l'adresse privée sont
 * transmis tels quels : c'est par eux que deux appareils du même réseau se trouvent, sans serveur STUN.
 */
import type { RtcSignal } from '../../shared/net/protocol';
import type { Pipe } from './link';

export interface DirectEvents {
  signal(d: RtcSignal): void;
  onFrame(b: Uint8Array): void;
  /** les deux canaux viennent de s'ouvrir, ou la connexion est tombée */
  onOpen(pipe: Pipe): void;
  onLost(): void;
}

/** Pauses avant de retenter le direct pendant qu'on joue par le relais. */
const RETRY_MS = [6000, 20_000, 60_000];

interface Attempt {
  g: number;
  pc: RTCPeerConnection;
  fast: RTCDataChannel;
  ctl: RTCDataChannel;
  open: boolean;
  /** candidats arrivés avant la description distante */
  early: RTCIceCandidateInit[];
  described: boolean;
}

export const rtcAvailable = (): boolean => typeof RTCPeerConnection === 'function';

export class Direct {
  private cur: Attempt | null = null;
  private g = 0;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(
    private readonly offerer: boolean,
    private readonly stun: string[],
    private readonly on: DirectEvents,
  ) {}

  get open(): boolean {
    return this.cur?.open ?? false;
  }

  /** Hôte seulement : lance une tentative. */
  start(): void {
    if (this.disposed || !this.offerer) return;
    const a = this.attempt(this.g + 1);
    if (!a) return;
    a.pc
      .createOffer()
      .then((d) => a.pc.setLocalDescription(d))
      .then(() => {
        if (this.cur === a) this.on.signal({ g: a.g, k: 'offer', sdp: a.pc.localDescription!.sdp });
      })
      .catch(() => this.fail(a));
  }

  signal(d: RtcSignal): void {
    if (this.disposed) return;
    const a = this.cur;
    if (d.k === 'ice') {
      if (!a || a.g !== d.g) return;
      const c: RTCIceCandidateInit = { candidate: d.c, sdpMid: d.mid, sdpMLineIndex: d.line };
      if (a.described) this.candidate(a, c);
      else if (a.early.length < 64) a.early.push(c);
    } else if (d.k === 'answer') {
      if (this.offerer && a?.g === d.g && !a.described) this.describe(a, { type: 'answer', sdp: d.sdp }).catch(() => this.fail(a));
    } else if (!this.offerer && d.g > this.g) this.answer(d.g, d.sdp);
  }

  private answer(g: number, sdp: string): void {
    const a = this.attempt(g);
    if (!a) return;
    this.describe(a, { type: 'offer', sdp })
      .then(() => a.pc.createAnswer())
      .then((r) => a.pc.setLocalDescription(r))
      .then(() => {
        if (this.cur === a) this.on.signal({ g, k: 'answer', sdp: a.pc.localDescription!.sdp });
      })
      .catch(() => this.fail(a));
  }

  private async describe(a: Attempt, d: RTCSessionDescriptionInit): Promise<void> {
    await a.pc.setRemoteDescription(d);
    a.described = true;
    for (const c of a.early.splice(0)) this.candidate(a, c);
  }
  /** Un candidat inutilisable (famille d'adresses inconnue, nom introuvable) n'empêche pas les autres. */
  private candidate(a: Attempt, c: RTCIceCandidateInit): void {
    a.pc.addIceCandidate(c).catch(() => undefined);
  }

  private attempt(g: number): Attempt | null {
    this.drop();
    this.g = g;
    let pc: RTCPeerConnection;
    try {
      pc = new RTCPeerConnection({ iceServers: this.stun.length > 0 ? [{ urls: this.stun }] : [] });
    } catch {
      return null; // WebRTC désactivé (extension, entreprise) : le relais suffit
    }
    // canaux « négociés » : créés des deux côtés avec le même numéro, rien à attendre du coéquipier
    const fast = pc.createDataChannel('entrees', { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
    const ctl = pc.createDataChannel('controle', { negotiated: true, id: 1, ordered: true });
    const a: Attempt = { g, pc, fast, ctl, open: false, early: [], described: false };
    this.cur = a;
    pc.onicecandidate = (e) => {
      const c = e.candidate;
      if (this.cur === a && c && c.candidate)
        this.on.signal({ g, k: 'ice', c: c.candidate, mid: c.sdpMid, line: c.sdpMLineIndex });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.fail(a);
    };
    for (const ch of [fast, ctl]) {
      ch.binaryType = 'arraybuffer';
      ch.onmessage = (e: MessageEvent<unknown>) => {
        if (this.cur === a && e.data instanceof ArrayBuffer) this.on.onFrame(new Uint8Array(e.data));
      };
      ch.onopen = () => {
        if (this.cur !== a || a.open || fast.readyState !== 'open' || ctl.readyState !== 'open') return;
        a.open = true;
        this.failures = 0;
        this.on.onOpen(this.pipe(a));
      };
      ch.onclose = () => this.fail(a);
    }
    return a;
  }

  private pipe(a: Attempt): Pipe {
    return {
      ready: () => a.open && this.cur === a && a.fast.readyState === 'open' && a.ctl.readyState === 'open',
      send: (frame, reliable) => {
        const ch = reliable ? a.ctl : a.fast;
        // des entrées périmées en file d'attente ne servent à rien : mieux vaut attendre les suivantes
        if (!reliable && ch.bufferedAmount > 16 * 1024) return false;
        try {
          ch.send(frame);
          return true;
        } catch {
          return false; // canal fermé entre-temps ou tampon plein : la couche au-dessus renverra
        }
      },
      backlog: () => a.ctl.bufferedAmount,
    };
  }

  private fail(a: Attempt): void {
    if (this.cur !== a) return;
    const wasOpen = a.open;
    this.drop();
    if (wasOpen) this.on.onLost();
    if (!this.offerer || this.disposed) return;
    const wait = RETRY_MS[this.failures++];
    if (wait !== undefined) this.timer = setTimeout(() => this.start(), wait);
  }
  private drop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const a = this.cur;
    if (!a) return;
    this.cur = null;
    a.open = false;
    a.pc.onicecandidate = a.pc.onconnectionstatechange = null;
    for (const ch of [a.fast, a.ctl]) {
      ch.onopen = ch.onclose = ch.onmessage = null;
      ch.close();
    }
    a.pc.close();
  }

  dispose(): void {
    this.disposed = true;
    this.drop();
  }
}
