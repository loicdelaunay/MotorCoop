/** Banc d'essai du réseau : temps virtuel, transport à latence, gigue, pertes, désordre et doublons. */
import { RollbackSession, type SessionPort } from '../src/client/net/rollback';
import { defaultLook } from '../src/shared/cosmetics';
import { mk, type InputBits } from '../src/shared/input';
import type { SessionMsg } from '../src/shared/net/peer';
import type { LevelDef, SimEvent } from '../src/shared/types';
import { testLevel } from './helpers';

/** Générateur reproductible : un échec se rejoue à l'identique. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** File d'évènements en temps virtuel. */
export class Clock {
  now = 1000;
  private queue: { at: number; n: number; f: () => void }[] = [];
  private n = 0;
  after(ms: number, f: () => void): void {
    this.queue.push({ at: this.now + ms, n: this.n++, f });
  }
  /** Avance jusqu'à ce que `stop` soit vrai ; renvoie false si maxMs s'écoulent avant. */
  run(maxMs: number, stop: () => boolean = () => false): boolean {
    const end = this.now + maxMs;
    while (this.queue.length > 0) {
      let k = 0;
      for (let i = 1; i < this.queue.length; i++) {
        const a = this.queue[i];
        const b = this.queue[k];
        if (a.at < b.at || (a.at === b.at && a.n < b.n)) k = i;
      }
      if (this.queue[k].at > end) break;
      const [e] = this.queue.splice(k, 1);
      this.now = Math.max(this.now, e.at);
      e.f();
      if (stop()) return true;
    }
    this.now = end;
    return stop();
  }
}

export interface Conditions {
  /** latence aller simple, ms */
  latency: number;
  jitter: number;
  loss: number;
  dup: number;
  /** probabilité qu'un octet du paquet soit abîmé */
  corrupt?: number;
}
export const LAN: Conditions = { latency: 1, jitter: 1, loss: 0, dup: 0 };

export class Wire {
  cut = false;
  sent = 0;
  bytes = 0;
  constructor(
    private readonly clock: Clock,
    private readonly rand: () => number,
    public cond: Conditions,
  ) {}
  private delay(): number {
    return this.cond.latency + this.rand() * this.cond.jitter;
  }
  fast(b: Uint8Array, to: (b: Uint8Array) => void): void {
    this.sent++;
    this.bytes += b.length;
    if (this.cut || this.rand() < this.cond.loss) return;
    const data = b.slice();
    if (this.rand() < (this.cond.corrupt ?? 0)) data[Math.floor(this.rand() * data.length)] ^= 1 << Math.floor(this.rand() * 8);
    const go = () => this.clock.after(this.delay(), () => !this.cut && to(data));
    go();
    if (this.rand() < this.cond.dup) go();
  }
  private lastAt = 0;
  /** ordonné et sans perte ; pendant une coupure, la livraison attend le rétablissement */
  reliable(f: () => void): void {
    const at = Math.max(this.lastAt, this.clock.now + this.delay());
    this.lastAt = at;
    const go = () => (this.cut ? this.clock.after(50, go) : f());
    this.clock.after(at - this.clock.now, go);
  }
}

export interface Side {
  session: RollbackSession;
  events: SimEvent[];
  out: Wire;
  heardAt: number;
  /** cadence d'affichage */
  frame: () => number;
  paused: boolean;
}

export function duel(o: {
  level: LevelDef;
  cond: Conditions;
  seed?: number;
  /** entrée voulue par le joueur p à son n-ième tick */
  play: (p: number, n: number) => InputBits;
  frames?: [() => number, () => number];
  /** décalage de la première image de l'invité */
  lateMs?: number;
}): { clock: Clock; sides: [Side, Side] } {
  const rand = rng(o.seed ?? 1);
  const clock = new Clock();
  const looks = [{ ...defaultLook(0), bike: 'mistral' as const }, { ...defaultLook(1), bike: 'mule' as const }];
  const sides = [0, 1].map((p) => {
    const side = { events: [], out: new Wire(clock, rand, o.cond), heardAt: clock.now, paused: false } as unknown as Side;
    const peer = () => sides[1 - p];
    const heard = () => (peer().heardAt = clock.now);
    const port: SessionPort = {
      sendFast: (b) => side.out.fast(b, (d) => (heard(), peer().session.receiveFast(d))),
      send: (m: SessionMsg) => side.out.reliable(() => (heard(), peer().session.receive(JSON.parse(JSON.stringify(m)) as SessionMsg))),
      sendState: (b) => side.out.reliable(() => (heard(), peer().session.receiveState(b))),
      kind: 'p2p',
      get rttMs() {
        return side.out.cond.latency * 2 + side.out.cond.jitter;
      },
      silence: () => clock.now - side.heardAt,
    };
    let n = 0;
    side.session = new RollbackSession({ level: o.level, looks, faces: [null, null], me: p as 0 | 1, match: 1, port, now: () => clock.now, input: () => o.play(p, n++) });
    side.frame = o.frames?.[p] ?? (() => 16.67 + (rand() - 0.5) * 4);
    return side;
  }) as [Side, Side];
  sides.forEach((s, p) => {
    let last = clock.now;
    const loop = () => {
      if (!s.paused) {
        s.session.update(Math.min(250, clock.now - last));
        s.events.push(...s.session.drainEvents());
      }
      last = clock.now;
      clock.after(s.frame(), loop);
    };
    clock.after(p === 1 ? (o.lateMs ?? 0) : 0, loop);
  });
  return { clock, sides };
}

/** Un peu de tout : bosses, plaque et porte, bascule, wagonnet et caisses, nacelles, pendule, fosse. */
export const playground = (): LevelDef =>
  testLevel(
    (b) => {
      b.pen(-14, 0, 'concrete').flat(26).bumps(4, 3, 0.3).flat(16).kicker(4, 14).downTo(-9);
      b.pen(44.5, 0.2, 'concrete').landing(4, 10).flat(46).downTo(-9);
      b.plate({ x: 8, y: 0, w: 3, hold: 2, signal: 'gate' });
      b.mover({ path: [[26, 0.1], [26, 4]], shape: [-0.2, 0, 0.2, 0, 0.2, 1.4, -0.2, 1.4], skin: 'steel', speed: 4, drive: { type: 'signal', signal: 'gate', latch: true } });
      b.pendulum({ x: 34, y: 6.4, len: 3, r: 0.4, amp: 0.7, period: 2.4 });
      b.seesaw({ x: 60, y: 0.3, len: 5, mass: 60, offset: -0.12, angle: 0.1 });
      for (let k = 0; k < 4; k++) b.prop({ kind: k % 2 ? 'barrel' : 'crate', x: 66 + k * 1.6, y: 0.6, w: 0.8, mass: 14 });
      b.checkpoint(30, 0, { spawn: [30, 0], spawnB: [27.4, 0] }).checkpoint(52, 0, { spawn: [52, 0], spawnB: [49.4, 0] });
    },
    'coop',
    { spawn: [0, 0], spawnB: [-3, 0], finish: { x: 80, y: -3, w: 6, h: 14 } },
  );

/** Conduite scriptée : fonce, se couche en arrière de temps en temps (donc tombe), klaxonne, réapparaît. */
export const reckless =
  (seed: number) =>
  (p: number, n: number): InputBits => {
    const k = Math.floor(n / 12) + p * 1000 + seed * 7919;
    const r = rng(k)();
    const slice = Math.floor(n / 240) + p;
    if (n > 200 && slice % 4 === 1 && n % 240 < 70) return mk(1, -1); // cabre jusqu'à la chute
    if (n > 200 && n % 610 === 300 + p * 40) return mk(0.4, 0, 0, true);
    const emote = n % 400 < 3 ? 1 + ((n / 400 + p) & 3) : 0;
    return mk(r > 0.12 ? 1 : 0.3, r > 0.7 ? 0.6 : r < 0.2 ? -0.35 : 0.25, 0, false, emote);
  };
