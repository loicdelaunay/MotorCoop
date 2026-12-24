/**
 * Salons : met deux joueurs en relation, transmet leur négociation WebRTC, et sert de relais quand la
 * connexion directe est impossible. Tout est en mémoire, rien n'est écrit ni journalisé.
 *
 * Le serveur est exposé à internet : chaque message est validé, compté et borné, et une erreur se
 * termine toujours par la fermeture de la connexion fautive, jamais par une exception.
 */
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import { isIP } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { isDroppable, RELAY_BYTES_PER_S } from '../shared/net/frames';
import {
  DEFAULT_STUN,
  GRACE_MS,
  HOST_GRACE_MS,
  makeCode,
  MAX_MESSAGE,
  parseClientMsg,
  PROTOCOL,
  protocolOf,
  type ClientMsg,
  type RoomErrorCode,
  type ServerMsg,
} from '../shared/net/protocol';

export interface RoomLimits {
  /** une place reste réservée ce temps-là après une coupure */
  graceMs: number;
  /** celle de l'hôte hors partie : il a pu quitter la page pour envoyer le code, et sans lui plus de salon */
  hostGraceMs: number;
  /** délai pour dire « créer » ou « rejoindre » après la connexion */
  helloMs: number;
  /** intervalle des pings ; sans réponse au suivant, la connexion est considérée morte */
  heartbeatMs: number;
  /** salon où il ne se passe plus rien */
  idleMs: number;
  /** connexions simultanées par adresse (toute une famille partage souvent la même) */
  socketsPerAddress: number;
  roomsPerAddress: number;
  /** essais de code ratés, par adresse et par minute : empêche de balayer les ~120 000 codes */
  badJoinsPerMinute: number;
  /** les mêmes pour tout un bloc IPv6 /48 : un hébergeur en donne un entier, soit 65 536 « adresses » */
  badJoinsPerBlock: number;
  /** les mêmes pour tout le monde : contre un balayage réparti sur beaucoup d'adresses */
  badJoinsTotal: number;
  /** messages par seconde et par connexion, et réserve pour les pointes */
  messagesPerS: number;
  messageBurst: number;
  bytesPerS: number;
  byteBurst: number;
  /** mémoire retenue pour un joueur trop lent, en octets : au-delà, les entrées de jeu sont jetées… */
  softBacklog: number;
  /** …puis la connexion est coupée (il se reconnecte et la partie reprend). Un gros envoi n'en a que 48 Ko en vol. */
  hardBacklog: number;
}
const DEFAULTS: RoomLimits = {
  graceMs: GRACE_MS,
  hostGraceMs: HOST_GRACE_MS,
  helloMs: 8000,
  heartbeatMs: 5000,
  idleMs: 30 * 60_000,
  socketsPerAddress: 24,
  roomsPerAddress: 8,
  badJoinsPerMinute: 20,
  badJoinsPerBlock: 60,
  badJoinsTotal: 300,
  messagesPerS: 260,
  messageBurst: 800,
  bytesPerS: RELAY_BYTES_PER_S,
  byteBurst: 1024 * 1024,
  softBacklog: 48 * 1024,
  hardBacklog: 256 * 1024,
};
/** Mémoire prise par un message en attente en plus de son contenu (mesuré : ~590 octets pour une trame vide). */
const MESSAGE_COST = 600;

export interface RoomsOptions {
  /** chemin du WebSocket, avec ou sans le préfixe public : « /ws » accepte aussi « /moto-coop/ws » */
  path: string;
  maxRooms?: number;
  /** origines autorisées (« https://exemple.fr ») ; vide = toutes. Défaut : variable ALLOWED_ORIGINS. */
  origins?: string[];
  /** nombre de proxys de confiance, ou 'loopback'. Défaut : variable TRUST_PROXY, sinon aucun. */
  trustProxy?: number | 'loopback';
  /** serveurs STUN annoncés aux joueurs. Défaut : variable STUN_URLS, sinon celui de Google. */
  stun?: string[];
  limits?: Partial<RoomLimits>;
}

interface Slot {
  /** change à chaque nouvel arrivant, pas à chaque reconnexion */
  id: number;
  token: string;
  conn: Conn | null;
  timer: NodeJS.Timeout | null;
}
interface Room {
  code: string;
  version: string;
  address: string;
  slots: [Slot | null, Slot | null];
  lastActivity: number;
}
interface Conn {
  ws: WebSocket;
  address: string;
  room: Room | null;
  seat: 0 | 1;
  alive: boolean;
  /** partie en cours, selon son dernier ping */
  busy: boolean;
  /** messages pas encore remis au système */
  pending: number;
  messages: Bucket;
  bytes: Bucket;
  hello: NodeJS.Timeout;
}

/**
 * Seau à jetons : débit moyen borné, pointes courtes tolérées. Comme tout ce fichier, il compte avec
 * performance.now() : Date.now() peut reculer (mise à l'heure du serveur) et viderait tous les seaux.
 */
class Bucket {
  private level: number;
  private at: number;
  constructor(
    private readonly rate: number,
    private readonly burst: number,
    now: number,
  ) {
    this.level = burst;
    this.at = now;
  }
  private refill(now: number): void {
    this.level = Math.min(this.burst, this.level + ((now - this.at) / 1000) * this.rate);
    this.at = now;
  }
  take(n: number, now: number): boolean {
    this.refill(now);
    if (this.level < n) return false;
    this.level -= n;
    return true;
  }
  empty(now: number): boolean {
    this.refill(now);
    return this.level < 1;
  }
  full(now: number): boolean {
    this.refill(now);
    return this.level >= this.burst;
  }
}

const envList = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const envProxy = (v: string | undefined): number | 'loopback' => {
  const s = v?.trim();
  return s === 'loopback' ? s : s && /^\d$/.test(s) ? Number(s) : 0;
};

/**
 * Regroupe ce qui appartient au même foyer : une IPv4, ou un bloc IPv6 /64 (un abonné en contrôle un
 * entier, compter par adresse exacte ne limiterait rien).
 */
export function addressKey(raw: string): string {
  const ip = raw.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (v4 && isIP(v4[1]) === 4) return v4[1];
  if (isIP(ip) !== 6) return 'inconnue';
  const [head, tail] = ip.split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const full = tail === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return `${full.slice(0, 4).map((h) => parseInt(h, 16).toString(16)).join(':')}::/64`;
}

/** Bloc /48 d'une adresse IPv6 regroupée par addressKey ; null en IPv4. */
const blockKey = (address: string): string | null => (address.endsWith('/64') ? `${address.split(':').slice(0, 3).join(':')}::/48` : null);

/**
 * Adresse du joueur. X-Forwarded-For se lit PAR LA FIN : chaque proxy y ajoute ce qu'il voit, le début
 * est écrit par le client et peut contenir n'importe quoi.
 */
export function clientAddress(req: IncomingMessage, trust: number | 'loopback'): string {
  const direct = req.socket.remoteAddress ?? '';
  const loopback = /^(::1|127\.|::ffff:127\.)/.test(direct);
  const hops = trust === 'loopback' ? (loopback ? 1 : 0) : trust;
  const header = req.headers['x-forwarded-for'];
  if (hops > 0 && header) {
    const list = (Array.isArray(header) ? header.join(',') : header).split(',');
    const seen = list[Math.max(0, list.length - hops)];
    if (isIP(seen.trim())) return addressKey(seen);
  }
  return addressKey(direct);
}

const sameToken = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function attachRooms(server: Server, o: RoomsOptions): { close(): void; stats(): { rooms: number; clients: number } } {
  const limits: RoomLimits = { ...DEFAULTS, ...o.limits };
  const maxRooms = o.maxRooms ?? 200;
  const origins = new Set((o.origins ?? envList(process.env.ALLOWED_ORIGINS)).map((s) => s.toLowerCase().replace(/\/$/, '')));
  const trust = o.trustProxy ?? envProxy(process.env.TRUST_PROXY);
  const envStun = envList(process.env.STUN_URLS);
  const stun = o.stun ?? (envStun.length > 0 ? envStun : [DEFAULT_STUN]);

  const rooms = new Map<string, Room>();
  const conns = new Set<Conn>();
  const perAddress = new Map<string, number>();
  const badJoins = new Map<string, Bucket>();
  let nextId = 1;

  const wss = new WebSocketServer({
    noServer: true,
    // la compression coûte de la mémoire par connexion et n'apporte rien sur des paquets de 40 octets
    perMessageDeflate: false,
    maxPayload: MAX_MESSAGE,
    // les réponses aux pings sont envoyées par nos soins de toute façon ; clients suivis dans `conns`
    clientTracking: false,
  });

  // ───────────────────────── envoi ─────────────────────────
  const backlog = (c: Conn): number => c.ws.bufferedAmount + c.pending * MESSAGE_COST;
  /** Seul point de sortie : quoi qu'on lui destine, un joueur qui ne lit plus ne retient qu'une mémoire bornée. */
  const push = (c: Conn, data: string | Buffer): void => {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    if (backlog(c) > limits.hardBacklog) return c.ws.terminate();
    c.pending++;
    c.ws.send(data, { binary: typeof data !== 'string' }, () => c.pending--);
  };
  const send = (c: Conn | null | undefined, m: ServerMsg): void => {
    if (c) push(c, JSON.stringify(m));
  };
  const reject = (c: Conn, e: RoomErrorCode): void => {
    send(c, { t: 'error', e });
    c.ws.close(1008, e);
    // un client hostile peut ne jamais répondre à la fermeture
    setTimeout(() => c.ws.terminate(), 1000).unref();
  };
  const other = (c: Conn): Slot | null => (c.room ? c.room.slots[c.seat === 0 ? 1 : 0] : null);

  // ───────────────────────── places ─────────────────────────
  const closeRoom = (r: Room, e: RoomErrorCode): void => {
    if (!rooms.delete(r.code)) return;
    for (const s of r.slots) {
      if (!s) continue;
      if (s.timer) clearTimeout(s.timer);
      if (s.conn) {
        const c = s.conn;
        c.room = null;
        s.conn = null;
        reject(c, e);
      }
    }
  };
  /** Ferme le plus ancien salon où plus personne n'est connecté, passé le délai de simple coupure : on manque de place. */
  const evict = (among: (r: Room) => boolean): boolean => {
    const now = performance.now();
    for (const r of rooms.values()) {
      if (r.slots.some((s) => s?.conn) || now - r.lastActivity <= limits.graceMs || !among(r)) continue;
      closeRoom(r, 'closed');
      return true;
    }
    return false;
  };
  /** Libère une place pour de bon. Sans hôte, plus de salon. */
  const vacate = (r: Room, seat: 0 | 1, gone: 'left' | 'timeout'): void => {
    const s = r.slots[seat];
    if (!s) return;
    if (s.timer) clearTimeout(s.timer);
    r.slots[seat] = null;
    if (s.conn) {
      s.conn.room = null;
      s.conn = null;
    }
    r.lastActivity = performance.now();
    send(r.slots[seat === 0 ? 1 : 0]?.conn, { t: 'peer', id: s.id, on: false, gone });
    if (seat === 0) closeRoom(r, 'closed');
  };
  const takeSeat = (c: Conn, r: Room, seat: 0 | 1, s: Slot): void => {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    const old = s.conn;
    if (old && old !== c) {
      // l'ancienne connexion est morte sans qu'on le sache encore (changement de Wi-Fi)
      old.room = null;
      old.ws.terminate();
    }
    clearTimeout(c.hello);
    s.conn = c;
    r.slots[seat] = s;
    r.lastActivity = performance.now();
    c.room = r;
    c.seat = seat;
    const peer = r.slots[seat === 0 ? 1 : 0];
    send(c, {
      t: 'room',
      code: r.code,
      me: seat,
      token: s.token,
      peer: peer ? { id: peer.id, on: peer.conn !== null } : null,
      stun,
      graceMs: limits.graceMs,
      hostGraceMs: limits.hostGraceMs,
    });
    send(peer?.conn, { t: 'peer', id: s.id, on: true });
  };
  const newSlot = (): Slot => ({ id: nextId++, token: randomBytes(18).toString('base64url'), conn: null, timer: null });

  /** Compteurs d'essais ratés qui concernent cette adresse. */
  const brakes = (address: string): [key: string, perMinute: number][] => {
    const list: [string, number][] = [
      [address, limits.badJoinsPerMinute],
      ['total', limits.badJoinsTotal],
    ];
    const block = blockKey(address);
    if (block) list.push([block, limits.badJoinsPerBlock]);
    return list;
  };
  const braked = (address: string): boolean => brakes(address).some(([key]) => badJoins.get(key)?.empty(performance.now()));
  const missed = (c: Conn): void => {
    const now = performance.now();
    for (const [key, perMinute] of brakes(c.address)) {
      let b = badJoins.get(key);
      if (!b) badJoins.set(key, (b = new Bucket(perMinute / 60, perMinute, now)));
      b.take(1, now);
    }
    reject(c, 'not-found');
  };

  // ───────────────────────── messages ─────────────────────────
  const onText = (c: Conn, m: ClientMsg): void => {
    if (m.t === 'create' || m.t === 'join' || m.t === 'resume') {
      if (c.room) return reject(c, 'invalid');
      if (protocolOf(m.v) !== PROTOCOL) return reject(c, 'version');
    }
    switch (m.t) {
      case 'create': {
        const mine = (r: Room) => r.address === c.address;
        if ([...rooms.values()].filter(mine).length >= limits.roomsPerAddress && !evict(mine)) return reject(c, 'limit');
        if (rooms.size >= maxRooms && !evict(() => true)) return reject(c, 'busy');
        let code: string;
        do code = makeCode(randomInt);
        while (rooms.has(code));
        const r: Room = { code, version: m.v, address: c.address, slots: [null, null], lastActivity: performance.now() };
        rooms.set(code, r);
        return takeSeat(c, r, 0, newSlot());
      }
      case 'join': {
        const { token } = m;
        const r = rooms.get(m.code);
        const seat = !r || token === undefined ? -1 : r.slots.findIndex((s) => s !== null && sameToken(s.token, token));
        // le frein passe avant toute réponse, qui ne révèle donc rien à qui balaie ; un jeton valable, lui, ne se devine pas
        if (seat < 0 && braked(c.address)) return reject(c, 'rate');
        if (!r) return missed(c);
        if (r.version !== m.v) return reject(c, 'version');
        if (seat >= 0) {
          // page rechargée : même place, mais tout est à renégocier, donc nouvel identifiant
          const fresh = newSlot();
          fresh.conn = r.slots[seat]!.conn;
          const t = r.slots[seat]!.timer;
          if (t) clearTimeout(t);
          return takeSeat(c, r, seat as 0 | 1, fresh);
        }
        if (r.slots[1]) return reject(c, 'full');
        return takeSeat(c, r, 1, newSlot());
      }
      case 'resume': {
        const r = rooms.get(m.code);
        const seat = r ? r.slots.findIndex((s) => s !== null && sameToken(s.token, m.token)) : -1;
        // pas compté comme un essai de code : la réponse est la même que le salon existe ou non, et après un
        // redémarrage du serveur toutes les parties en cours passent par ici d'un coup
        if (!r || seat < 0) return reject(c, 'not-found');
        return takeSeat(c, r, seat as 0 | 1, r.slots[seat]!);
      }
      case 'signal':
        if (!c.room) return reject(c, 'invalid');
        c.room.lastActivity = performance.now();
        return send(other(c)?.conn, { t: 'signal', d: m.d });
      case 'ping':
        c.busy = m.busy;
        if (c.room && m.busy) c.room.lastActivity = performance.now();
        return send(c, { t: 'pong' });
      case 'leave':
        if (c.room) vacate(c.room, c.seat, 'left');
        c.ws.close(1000);
    }
  };

  const onBinary = (c: Conn, data: Buffer): void => {
    if (!c.room) return reject(c, 'invalid');
    c.room.lastActivity = performance.now();
    const to = other(c)?.conn;
    if (data.length === 0 || !to || (backlog(to) > limits.softBacklog && isDroppable(data[0]))) return;
    push(to, data);
  };

  const onMessage = (c: Conn, raw: RawData, isBinary: boolean): void => {
    // déjà refusé : on n'écoute plus ce qui reste dans le tuyau
    if (c.ws.readyState !== WebSocket.OPEN) return;
    const data = raw as Buffer;
    const now = performance.now();
    c.alive = true;
    if (!c.messages.take(1, now) || !c.bytes.take(data.length, now)) return reject(c, 'rate');
    if (isBinary) return onBinary(c, data);
    const m = parseClientMsg(data.toString('utf8'));
    if (!m) return reject(c, 'invalid');
    onText(c, m);
  };

  const onClose = (c: Conn): void => {
    if (!conns.delete(c)) return;
    clearTimeout(c.hello);
    const n = (perAddress.get(c.address) ?? 1) - 1;
    if (n > 0) perAddress.set(c.address, n);
    else perAddress.delete(c.address);
    const r = c.room;
    const s = r?.slots[c.seat];
    c.room = null;
    if (!r || !s || s.conn !== c) return;
    s.conn = null;
    r.lastActivity = performance.now();
    send(r.slots[c.seat === 0 ? 1 : 0]?.conn, { t: 'peer', id: s.id, on: false });
    // en partie, c'est plus court : son coéquipier attend devant un écran figé
    s.timer = setTimeout(() => vacate(r, c.seat, 'timeout'), c.seat === 0 && !c.busy ? limits.hostGraceMs : limits.graceMs);
    s.timer.unref();
  };

  const accept = (ws: WebSocket, address: string): void => {
    const now = performance.now();
    const c: Conn = {
      ws,
      address,
      room: null,
      seat: 0,
      alive: true,
      busy: false,
      pending: 0,
      messages: new Bucket(limits.messagesPerS, limits.messageBurst, now),
      bytes: new Bucket(limits.bytesPerS, limits.byteBurst, now),
      hello: setTimeout(() => reject(c, 'invalid'), limits.helloMs),
    };
    c.hello.unref();
    conns.add(c);
    const n = (perAddress.get(address) ?? 0) + 1;
    perAddress.set(address, n);
    // sans écouteur, une trame invalide ou trop grosse ferait tomber le processus
    ws.on('error', noop);
    ws.on('close', () => onClose(c));
    ws.on('pong', () => (c.alive = true));
    ws.on('message', (raw, isBinary) => onMessage(c, raw, isBinary));
    if (n > limits.socketsPerAddress) reject(c, 'limit');
  };

  // ───────────────────────── connexion ─────────────────────────
  const refuse = (socket: Duplex, status: string): void => {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
  };
  const path = `/${o.path}`.replace(/\/+/g, '/').replace(/\/$/, '');
  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', noop);
    const pathname = (req.url ?? '').split('?')[0].replace(/\/$/, '');
    if (pathname !== path && !pathname.endsWith(path)) {
      // un autre module (rechargement à chaud de Vite…) attend peut-être cette connexion
      if (server.listenerCount('upgrade') === 1) refuse(socket, '404 Not Found');
      return;
    }
    const origin = req.headers.origin?.toLowerCase();
    if (origins.size > 0 && (!origin || !origins.has(origin))) return refuse(socket, '403 Forbidden');
    const address = clientAddress(req, trust);
    // au-delà du double, même le message d'erreur poli coûterait trop
    if ((perAddress.get(address) ?? 0) >= limits.socketsPerAddress * 2) return refuse(socket, '429 Too Many Requests');
    if (conns.size >= maxRooms * 2 + 64) return refuse(socket, '503 Service Unavailable');
    wss.handleUpgrade(req, socket, head, (ws) => accept(ws, address));
  };
  server.on('upgrade', onUpgrade);
  wss.on('wsClientError', (_err, socket) => refuse(socket, '400 Bad Request'));

  const sweep = setInterval(() => {
    for (const c of conns) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      if (c.ws.readyState === WebSocket.OPEN) c.ws.ping(noop);
    }
    const now = performance.now();
    for (const r of rooms.values()) if (now - r.lastActivity > limits.idleMs) closeRoom(r, 'expired');
    for (const [a, b] of badJoins) if (b.full(now)) badJoins.delete(a);
  }, limits.heartbeatMs);
  sweep.unref();

  return {
    close(): void {
      clearInterval(sweep);
      server.off('upgrade', onUpgrade);
      // reject() laisse une seconde au message pour partir, puis coupe
      for (const r of rooms.values()) closeRoom(r, 'closed');
      for (const c of conns) if (c.ws.readyState === WebSocket.OPEN) reject(c, 'closed');
      wss.close();
    },
    stats: () => ({ rooms: rooms.size, clients: conns.size }),
  };
}

const noop = (): void => {};
