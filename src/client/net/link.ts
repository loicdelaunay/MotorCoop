/**
 * Lien avec le coéquipier, indépendant du chemin : WebRTC direct ou relais du serveur.
 *
 * Les deux chemins restent ouverts en même temps. On émet sur le meilleur, on accepte ce qui arrive
 * des deux : passer de l'un à l'autre ne demande donc aucune négociation. Les messages fiables sont
 * numérotés et acquittés ici, au-dessus des chemins, car ce qui était en vol dans un canal qui meurt
 * serait perdu sans que personne ne le sache.
 */
import {
  ackFrame,
  Blob as BlobKind,
  CHUNK_BYTES,
  dataFrame,
  fastFrame,
  Frame,
  parseFrame,
  Part,
  pingFrame,
  pongFrame,
  RELAY_BLOB_BYTES_PER_S,
} from '../../shared/net/frames';
import { Reader, Writer } from '../../shared/net/bytes';
import { MAX_STATE_BYTES } from '../../shared/net/packets';
import { MAX_FACE_BLOB } from '../../shared/net/peer';

export type PipeKind = 'p2p' | 'relay';
export interface Pipe {
  ready(): boolean;
  /** true si la trame est partie dans le tuyau */
  send(frame: Uint8Array<ArrayBuffer>, reliable: boolean): boolean;
  /** octets pas encore partis */
  backlog(): number;
}
export interface LinkEvents {
  now(): number;
  onFast(body: Uint8Array): void;
  onJson(text: string): void;
  onBlob(kind: BlobKind, bytes: Uint8Array): void;
}

/** Sans nouvelles du direct depuis ce délai, on double les envois par le relais, au cas où. */
const DOUBT_MS = 260;
/** Puis on considère le direct comme mort. WebRTC, lui, met plus de 5 s à s'en apercevoir. */
const DEAD_MS = 1300;
/** Un direct qui revient doit tenir ce temps avant d'être repris, sinon on oscillerait. */
const HEAL_MS = 2000;
const PING_MS = 400;
/** le relais inutilisé est seulement tenu à l'œil */
const IDLE_PING_MS = 2000;
/** octets fiables en vol : au-delà, un gros envoi retarderait les entrées de jeu */
const WINDOW: Record<PipeKind, number> = { p2p: 96 * 1024, relay: 48 * 1024 };
/** octets par appel de tick() (toutes les 50 ms) quand on passe par le serveur */
const RELAY_BUDGET = Math.floor(RELAY_BLOB_BYTES_PER_S / 20);
const MAX_OUTBOX = 6 * 1024 * 1024;
const MAX_BLOB: Record<BlobKind, number> = { [BlobKind.Face]: MAX_FACE_BLOB, [BlobKind.State]: MAX_STATE_BYTES };

interface PipeState {
  pipe: Pipe;
  openedAt: number;
  heardAt: number;
  /** début de la période d'écoute ininterrompue */
  aliveSince: number;
  dead: boolean;
  pingAt: number;
  rtt: number;
}
interface Outgoing {
  seq: number;
  frame: Uint8Array<ArrayBuffer>;
}

export class Link {
  private readonly pipes: Partial<Record<PipeKind, PipeState>> = {};
  private readonly pings = new Map<number, { at: number; kind: PipeKind }>();
  private pingId = 1;
  private lastHeard: number;

  // émission fiable
  private outbox: Outgoing[] = [];
  private outboxBytes = 0;
  /** nombre de trames de outbox déjà émises sur le chemin actuel */
  private sent = 0;
  private inFlight = 0;
  private seq = 1;
  private sentVia: PipeKind | null = null;
  private progressAt = 0;
  private budget = RELAY_BUDGET;

  // réception fiable
  private expected = 1;
  private blob: { kind: BlobKind; total: number; parts: Uint8Array[]; got: number } | null = null;

  constructor(private readonly on: LinkEvents) {
    this.lastHeard = on.now();
  }

  setPipe(kind: PipeKind, pipe: Pipe | null): void {
    if (!pipe) {
      delete this.pipes[kind];
      return;
    }
    const now = this.on.now();
    this.pipes[kind] = { pipe, openedAt: now, heardAt: now, aliveSince: now, dead: false, pingAt: -Infinity, rtt: 0 };
  }

  /** Chemin utilisé pour émettre ; null si aucun n'est ouvert. */
  get active(): PipeKind | null {
    const d = this.pipes.p2p;
    const r = this.pipes.relay;
    if (d?.pipe.ready() && !d.dead) return 'p2p';
    if (r?.pipe.ready()) return 'relay';
    return d?.pipe.ready() ? 'p2p' : null;
  }
  /** aller-retour lissé sur le chemin utilisé, en ms ; 0 tant qu'il n'est pas mesuré */
  get rttMs(): number {
    const a = this.active;
    return a ? (this.pipes[a]?.rtt ?? 0) : 0;
  }
  /** ms écoulées depuis la dernière trame du coéquipier, tous chemins confondus */
  silence(): number {
    return this.on.now() - this.lastHeard;
  }

  // ───────────────────────── émission ─────────────────────────
  sendFast(body: Uint8Array): void {
    const via = this.active;
    if (!via) return;
    const f = fastFrame(body);
    this.pipes[via]!.pipe.send(f, false);
    const r = this.pipes.relay;
    if (via === 'p2p' && r?.pipe.ready() && this.on.now() - this.pipes.p2p!.heardAt > DOUBT_MS) r.pipe.send(f, false);
  }
  send(message: object): void {
    this.push(Part.Json, new TextEncoder().encode(JSON.stringify(message)));
    this.flush();
  }
  sendBlob(kind: BlobKind, bytes: Uint8Array): void {
    this.push(Part.Begin, new Writer(5).u8(kind).u32(bytes.length).done());
    for (let p = 0; p < bytes.length; p += CHUNK_BYTES) this.push(Part.Chunk, bytes.subarray(p, p + CHUNK_BYTES));
    this.flush();
  }
  private push(part: Part, body: Uint8Array): void {
    // coéquipier absent depuis longtemps : la session s'arrête d'elle-même, inutile de tout garder
    if (this.outboxBytes > MAX_OUTBOX) return;
    const frame = dataFrame(this.seq, part, body);
    this.outbox.push({ seq: this.seq++, frame });
    this.outboxBytes += frame.length;
  }
  /** Émet ce que la fenêtre autorise. */
  private flush(): void {
    const via = this.active;
    if (!via) return;
    if (via !== this.sentVia) {
      // nouveau chemin : tout ce qui n'est pas acquitté est peut-être perdu, on le renvoie
      this.sentVia = via;
      this.rewind();
    }
    const pipe = this.pipes[via]!.pipe;
    while (this.sent < this.outbox.length) {
      const f = this.outbox[this.sent].frame;
      if (this.inFlight > 0 && this.inFlight + f.length > WINDOW[via]) return;
      const big = f.length > 1024;
      if (via === 'relay' && big && this.budget <= 0) return;
      if (!pipe.send(f, true)) return;
      if (via === 'relay' && big) this.budget -= f.length;
      if (this.inFlight === 0) this.progressAt = this.on.now();
      this.inFlight += f.length;
      this.sent++;
    }
  }
  private rewind(): void {
    this.sent = 0;
    this.inFlight = 0;
    this.progressAt = this.on.now();
  }

  /** À appeler toutes les 50 ms environ : mesures, santé des chemins, suite des gros envois. */
  tick(): void {
    const now = this.on.now();
    this.budget = Math.min(this.budget + RELAY_BUDGET, RELAY_BUDGET * 4);
    const active = this.active;
    for (const kind of ['p2p', 'relay'] as const) {
      const s = this.pipes[kind];
      if (!s?.pipe.ready()) continue;
      const idle = kind !== active && kind === 'relay';
      if (now - s.pingAt >= (idle ? IDLE_PING_MS : PING_MS)) {
        s.pingAt = now;
        this.pings.set(this.pingId, { at: now, kind });
        s.pipe.send(pingFrame(this.pingId++), false);
      }
      if (kind === 'p2p') {
        if (!s.dead && now - s.heardAt > DEAD_MS) s.dead = true;
        else if (s.dead && now - s.heardAt < PING_MS * 2 && now - s.aliveSince > HEAL_MS) s.dead = false;
      }
    }
    for (const [id, p] of this.pings) if (now - p.at > 10_000) this.pings.delete(id);
    // pas d'acquittement depuis longtemps : on reprend au premier message non reçu
    if (this.inFlight > 0 && now - this.progressAt > Math.max(1000, this.rttMs * 5)) this.rewind();
    this.flush();
  }

  // ───────────────────────── réception ─────────────────────────
  receive(kind: PipeKind, bytes: Uint8Array): void {
    const s = this.pipes[kind];
    const f = parseFrame(bytes);
    if (!s || !f) return;
    const now = this.on.now();
    this.lastHeard = now;
    if (now - s.heardAt > PING_MS * 2.5) s.aliveSince = now;
    s.heardAt = now;
    switch (f.k) {
      case Frame.Fast:
        return this.on.onFast(f.body);
      case Frame.Ping:
        s.pipe.send(pongFrame(f.n), false);
        return;
      case Frame.Pong: {
        const p = this.pings.get(f.n);
        if (!p || p.kind !== kind) return;
        this.pings.delete(f.n);
        const rtt = now - p.at;
        // descend vite, monte doucement : une image longue chez l'un ne doit pas passer pour de la latence
        s.rtt = s.rtt === 0 ? rtt : s.rtt + (rtt - s.rtt) * (rtt < s.rtt ? 0.3 : 0.1);
        return;
      }
      case Frame.Ack:
        return this.onAck(f.next, now);
      case Frame.Data:
        if (f.seq === this.expected) {
          this.expected++;
          s.pipe.send(ackFrame(this.expected), false);
          this.deliver(f.part, f.body);
        } else s.pipe.send(ackFrame(this.expected), false);
    }
  }
  private onAck(next: number, now: number): void {
    if (next > this.seq) return;
    let k = 0;
    while (k < this.outbox.length && this.outbox[k].seq < next) {
      this.outboxBytes -= this.outbox[k].frame.length;
      if (k < this.sent) this.inFlight -= this.outbox[k].frame.length;
      k++;
    }
    if (k === 0) return;
    this.outbox.splice(0, k);
    this.sent = Math.max(0, this.sent - k);
    this.progressAt = now;
    this.flush();
  }
  private deliver(part: Part, body: Uint8Array): void {
    if (part === Part.Json) return this.on.onJson(new TextDecoder().decode(body));
    if (part === Part.Begin) {
      const r = new Reader(body);
      const kind = r.u8() as BlobKind;
      const total = r.u32();
      // annonce trop grosse ou inconnue : les morceaux qui suivent seront ignorés
      this.blob = r.ok && total > 0 && total <= (MAX_BLOB[kind] ?? 0) ? { kind, total, parts: [], got: 0 } : null;
      return;
    }
    const b = this.blob;
    if (!b) return;
    b.parts.push(body.slice());
    b.got += body.length;
    if (b.got < b.total) return;
    this.blob = null;
    if (b.got > b.total) return;
    const out = new Uint8Array(b.total);
    let p = 0;
    for (const c of b.parts) {
      out.set(c, p);
      p += c.length;
    }
    this.on.onBlob(b.kind, out);
  }
}
