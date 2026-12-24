import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { addressKey, attachRooms, clientAddress, type RoomsOptions } from '../src/server/rooms';
import { Frame, gameVersion, MAX_MESSAGE, PROTOCOL, type ServerMsg } from '../src/shared/net';

const v = gameVersion();
interface Lab {
  url: string;
  port: number;
  rooms: ReturnType<typeof attachRooms>;
  server: Server;
}
const labs: Lab[] = [];
const clients: Client[] = [];
async function lab(o: Partial<RoomsOptions> = {}): Promise<Lab> {
  const server = createServer((_q, r) => r.end('ok'));
  const rooms = attachRooms(server, { path: '/ws', stun: [], origins: [], trustProxy: 0, ...o });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  const l = { url: `ws://127.0.0.1:${port}/ws`, port, rooms, server };
  labs.push(l);
  return l;
}
afterEach(async () => {
  for (const c of clients.splice(0)) c.ws.terminate();
  for (const l of labs.splice(0)) {
    l.rooms.close();
    l.server.closeAllConnections();
    await new Promise((r) => l.server.close(r));
  }
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Welcome = Extract<ServerMsg, { t: 'room' }>;

/** Client brut : envoie ce qu'on lui dit, même n'importe quoi. */
class Client {
  readonly ws: WebSocket;
  readonly msgs: ServerMsg[] = [];
  readonly bins: Buffer[] = [];
  closeCode = 0;
  private waiters: (() => void)[] = [];
  constructor(url: string, headers: Record<string, string> = {}) {
    this.ws = new WebSocket(url, { headers, perMessageDeflate: true });
    clients.push(this);
    this.ws.on('message', (d, bin) => {
      if (bin) this.bins.push(d as Buffer);
      else this.msgs.push(JSON.parse(String(d)) as ServerMsg);
      this.wake();
    });
    this.ws.on('close', (code) => {
      this.closeCode = code;
      this.wake();
    });
    this.ws.on('error', () => this.wake());
  }
  private wake(): void {
    for (const w of this.waiters.splice(0)) w();
  }
  async until<T>(f: () => T | undefined | false, ms = 3000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      const r = f();
      if (r) return r;
      if (Date.now() > end) throw new Error(`rien reçu à temps ; messages : ${JSON.stringify(this.msgs)}`);
      await Promise.race([new Promise<void>((w) => this.waiters.push(w)), sleep(50)]);
    }
  }
  async opened(): Promise<this> {
    await this.until(() => this.ws.readyState === WebSocket.OPEN);
    return this;
  }
  say(m: unknown): this {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
    return this;
  }
  get<T extends ServerMsg['t']>(t: T, ms?: number): Promise<Extract<ServerMsg, { t: T }>> {
    return this.until(() => {
      const k = this.msgs.findIndex((m) => m.t === t);
      return k >= 0 && (this.msgs.splice(k, 1)[0] as Extract<ServerMsg, { t: T }>);
    }, ms);
  }
  closed(): Promise<number> {
    return this.until(() => this.closeCode);
  }
}
const create = async (l: Lab): Promise<[Client, Welcome]> => {
  const c = await new Client(l.url).opened();
  return [c, await c.say({ t: 'create', v }).get('room')];
};
const join = async (l: Lab, code: string, extra = {}): Promise<[Client, Welcome]> => {
  const c = await new Client(l.url).opened();
  return [c, await c.say({ t: 'join', v, code, ...extra }).get('room')];
};
/** Réponse à une demande qui doit être refusée ; `from` = adresse vue par un proxy de confiance. */
const refusal = async (l: Lab, m: object, from?: string) => {
  const c = (await new Client(l.url, from ? { 'X-Forwarded-For': from } : {}).opened()).say(m);
  return (await c.get('error')).e;
};
/** Un code valable que ce salon ne porte pas. */
const wrong = (code: string) => (code === 'BBBC' ? 'BBBD' : 'BBBC');

describe('vie d’un salon', () => {
  it('créer, rejoindre, se parler, partir', async () => {
    const l = await lab({ stun: ['stun:exemple.fr:3478'] });
    const [a, wa] = await create(l);
    expect(wa).toMatchObject({ me: 0, peer: null, stun: ['stun:exemple.fr:3478'] });
    const [b, wb] = await join(l, wa.code.toLowerCase());
    expect(wb.me).toBe(1);
    expect(wb.peer?.on).toBe(true);
    expect((await a.get('peer')).on).toBe(true);
    // négociation et relais, dans les deux sens
    a.say({ t: 'signal', d: { g: 1, k: 'offer', sdp: 'v=0' } });
    expect((await b.get('signal')).d).toEqual({ g: 1, k: 'offer', sdp: 'v=0' });
    b.ws.send(Buffer.from([Frame.Data, 9, 8, 7]));
    expect([...(await a.until(() => a.bins[0]))]).toEqual([Frame.Data, 9, 8, 7]);
    expect(l.rooms.stats()).toEqual({ rooms: 1, clients: 2 });
    b.say({ t: 'leave' });
    expect(await a.get('peer')).toMatchObject({ on: false, gone: 'left' });
    // la place est libre pour quelqu'un d'autre, avec une nouvelle identité
    const [, wc] = await join(l, wa.code);
    expect(wc.me).toBe(1);
    a.say({ t: 'leave' });
    await sleep(100);
    expect(l.rooms.stats().rooms).toBe(0);
  });
  it('troisième joueur, code inconnu, version différente : refus clairs', async () => {
    const l = await lab();
    const [, wa] = await create(l);
    await join(l, wa.code);
    const ask = async (m: object) => {
      const c = (await new Client(l.url).opened()).say(m);
      const e = (await c.get('error')).e;
      await c.closed();
      return e;
    };
    expect(await ask({ t: 'join', v, code: wa.code })).toBe('full');
    expect(await ask({ t: 'join', v, code: wa.code === 'BCDF' ? 'BCDG' : 'BCDF' })).toBe('not-found');
    expect(await ask({ t: 'join', v: `${PROTOCOL}.1.autre`, code: wa.code })).toBe('version');
    expect(await ask({ t: 'create', v: `${PROTOCOL + 1}.1.abc` })).toBe('version');
  });
  it('coupure puis reprise avec le jeton : même place, même identité', async () => {
    const l = await lab({ limits: { graceMs: 1500 } });
    const [a, wa] = await create(l);
    const [b, wb] = await join(l, wa.code);
    const id = (await a.get('peer')).id;
    b.ws.terminate();
    expect(await a.get('peer')).toEqual({ t: 'peer', id, on: false });
    // la place reste prise pour les autres
    const c = (await new Client(l.url).opened()).say({ t: 'join', v, code: wa.code });
    expect((await c.get('error')).e).toBe('full');
    const d = (await new Client(l.url).opened()).say({ t: 'resume', v, code: wa.code, token: wb.token });
    expect(await d.get('room')).toMatchObject({ me: 1, token: wb.token, peer: { on: true } });
    expect(await a.get('peer')).toEqual({ t: 'peer', id, on: true });
    d.ws.send(Buffer.from([Frame.Fast, 1]));
    await a.until(() => a.bins.length === 1);
    // mauvais jeton
    const e = (await new Client(l.url).opened()).say({ t: 'resume', v, code: wa.code, token: 'x'.repeat(24) });
    expect((await e.get('error')).e).toBe('not-found');
  });
  it('page rechargée : rejoindre avec son jeton reprend la place avec une nouvelle identité', async () => {
    const l = await lab();
    const [a, wa] = await create(l);
    const [, wb] = await join(l, wa.code);
    const id = (await a.get('peer')).id;
    const [, again] = await join(l, wa.code, { token: wb.token });
    expect(again.me).toBe(1);
    expect(again.token).not.toBe(wb.token);
    const p = await a.get('peer');
    expect(p.on).toBe(true);
    expect(p.id).not.toBe(id);
    expect(l.rooms.stats().rooms).toBe(1);
  });
  it('délai de grâce écoulé en partie : invité oublié, puis salon fermé sans l’hôte', async () => {
    const l = await lab({ limits: { graceMs: 200 } });
    const [a, wa] = await create(l);
    const [b] = await join(l, wa.code);
    await a.get('peer');
    b.ws.terminate();
    expect((await a.get('peer')).gone).toBeUndefined();
    expect((await a.get('peer')).gone).toBe('timeout');
    const [c] = await join(l, wa.code);
    await a.say({ t: 'ping', busy: true }).get('pong');
    a.ws.terminate();
    expect((await c.get('error', 2000)).e).toBe('closed');
    expect(l.rooms.stats().rooms).toBe(0);
  });
  it('hôte parti envoyer le code : le salon l’attend, son ami peut entrer, puis ils se retrouvent', async () => {
    const l = await lab({ limits: { graceMs: 100, hostGraceMs: 1500 } });
    const [a, wa] = await create(l);
    expect(wa).toMatchObject({ graceMs: 100, hostGraceMs: 1500 });
    a.ws.terminate();
    await sleep(400);
    const [b, wb] = await join(l, wa.code);
    expect(wb.peer?.on).toBe(false);
    const back = (await new Client(l.url).opened()).say({ t: 'resume', v, code: wa.code, token: wa.token });
    expect(await back.get('room')).toMatchObject({ me: 0, peer: { on: true } });
    expect(await b.get('peer')).toEqual({ t: 'peer', id: wb.peer!.id, on: true });
    // mais pas indéfiniment
    back.ws.terminate();
    expect((await b.get('error')).e).toBe('closed');
    expect(l.rooms.stats().rooms).toBe(0);
  });
  it('salons désertés : ils cèdent leur place quand on en manque, les autres non', async () => {
    const l = await lab({ maxRooms: 3, limits: { graceMs: 100, roomsPerAddress: 2 } });
    const [a, wa] = await create(l);
    const [, wb] = await create(l);
    expect(await refusal(l, { t: 'create', v })).toBe('limit');
    a.ws.terminate();
    await sleep(30);
    // une simple coupure ne fait pas perdre son salon
    expect(await refusal(l, { t: 'create', v })).toBe('limit');
    await sleep(200);
    await create(l);
    expect(l.rooms.stats().rooms).toBe(2);
    expect(await refusal(l, { t: 'join', v, code: wa.code })).toBe('not-found');
    await join(l, wb.code);
  });
  it('salon inactif expiré, connexion muette ou morte coupée', async () => {
    const l = await lab({ limits: { idleMs: 300, heartbeatMs: 100, helloMs: 200 } });
    const [a] = await create(l);
    expect((await a.get('error')).e).toBe('expired');
    const mute = await new Client(l.url).opened();
    expect((await mute.get('error')).e).toBe('invalid');
    await sleep(100);
    expect(l.rooms.stats()).toEqual({ rooms: 0, clients: 0 });
    // connexion qui ne répond plus aux pings : retirée au battement suivant
    const [dead] = await create(l);
    dead.ws.pause();
    await sleep(450);
    expect(l.rooms.stats().clients).toBe(0);
  });
  it('soixante salons en même temps ne se mélangent pas', async () => {
    const l = await lab({ limits: { socketsPerAddress: 500, roomsPerAddress: 500 } });
    const pairs = await Promise.all(
      Array.from({ length: 60 }, async (_, i) => {
        const [a, w] = await create(l);
        const [b] = await join(l, w.code);
        await a.get('peer');
        for (let k = 0; k < 40; k++) {
          a.ws.send(Buffer.from([Frame.Data, i, k]));
          b.ws.send(Buffer.from([Frame.Data, i + 100, k]));
        }
        return { a, b, i, code: w.code };
      }),
    );
    expect(new Set(pairs.map((p) => p.code)).size).toBe(60);
    for (const { a, b, i } of pairs) {
      await b.until(() => b.bins.length === 40);
      await a.until(() => a.bins.length === 40);
      expect(b.bins.every((x, k) => x[1] === i && x[2] === k)).toBe(true);
      expect(a.bins.every((x, k) => x[1] === i + 100 && x[2] === k)).toBe(true);
    }
  });
});

describe('clients hostiles', () => {
  it('messages invalides : connexion fermée, serveur debout, voisins indemnes', async () => {
    const l = await lab();
    const [a, wa] = await create(l);
    const [b] = await join(l, wa.code);
    await a.get('peer');
    const attacks: (string | Buffer)[] = [
      '',
      '{',
      'null',
      '[1]',
      '{"t":"create"}',
      '{"t":"join","code":{},"v":[]}',
      '{"t":"signal","d":{"g":1,"k":"ice"}}',
      `{"t":"resume","v":"${v}","code":"BCDF","token":"' OR 1=1"}`,
      '{"t":"constructor"}',
      '['.repeat(5000),
      'x'.repeat(MAX_MESSAGE + 1),
      Buffer.alloc(MAX_MESSAGE + 1),
      Buffer.from([1, 2, 3]), // données de jeu sans salon
    ];
    for (const x of attacks) {
      const c = await new Client(l.url).opened();
      c.ws.send(x);
      expect([1008, 1009]).toContain(await c.closed());
    }
    // créer deux salons sur la même connexion
    const [d] = await create(l);
    d.say({ t: 'create', v });
    expect((await d.get('error')).e).toBe('invalid');
    // octets bruts qui ne respectent même pas le format WebSocket
    await new Promise<void>((done) => {
      const s = connect(l.port, '127.0.0.1', () => {
        s.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
        setTimeout(() => s.write(Buffer.alloc(200, 0xff)), 50);
      });
      s.on('error', () => undefined);
      s.on('close', () => done());
      s.resume();
    });
    a.ws.send(Buffer.from([Frame.Data, 42]));
    expect((await b.until(() => b.bins[0]))[1]).toBe(42);
    // le salon de l'hôte exclu lui reste réservé quelques secondes, comme après une coupure
    expect(l.rooms.stats()).toEqual({ rooms: 2, clients: 2 });
  });
  it('déluge de messages : coupé, sans toucher au salon des autres', async () => {
    const l = await lab();
    const [a, wa] = await create(l);
    const [b] = await join(l, wa.code);
    await a.get('peer');
    for (let i = 0; i < 3000; i++) b.ws.send(Buffer.from([Frame.Fast, 0]));
    expect((await b.get('error')).e).toBe('rate');
    await b.closed();
    expect(a.ws.readyState).toBe(WebSocket.OPEN);
    // trop d'octets : 2 Mo d'un coup
    const [c, wc] = await create(l);
    await join(l, wc.code);
    for (let i = 0; i < 140; i++) c.ws.send(Buffer.alloc(15_000, Frame.Data));
    expect((await c.get('error')).e).toBe('rate');
  });
  it('balayage de codes : ralenti après quelques essais', async () => {
    const l = await lab({ limits: { badJoinsPerMinute: 5 } });
    const [, wa] = await create(l);
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      const c = (await new Client(l.url).opened()).say({ t: 'join', v, code: wa.code === 'BBBC' ? 'BBBD' : 'BBBC' });
      seen.push((await c.get('error')).e);
    }
    expect(seen).toEqual([...Array(5).fill('not-found'), ...Array(3).fill('rate')]);
    // même le bon code est refusé pendant la pénalité : la réponse ne révèle rien
    const c = (await new Client(l.url).opened()).say({ t: 'join', v, code: wa.code });
    expect((await c.get('error')).e).toBe('rate');
    // sauf pour qui prouve qu'il y a déjà sa place (page rechargée)
    expect((await join(l, wa.code, { token: wa.token }))[1].me).toBe(0);
  });
  it('balayage depuis tout un bloc IPv6, ou depuis beaucoup d’adresses : freiné aussi', async () => {
    const l = await lab({ trustProxy: 1, limits: { badJoinsPerMinute: 2, badJoinsPerBlock: 4, badJoinsTotal: 7 } });
    const [, wa] = await create(l);
    const bad = { t: 'join', v, code: wrong(wa.code) };
    const seen: string[] = [];
    for (let i = 1; i <= 6; i++) seen.push(await refusal(l, bad, `2001:db8:1:${i}::1`));
    expect(seen).toEqual([...Array(4).fill('not-found'), 'rate', 'rate']);
    // le bloc voisin n'est pas puni…
    expect(await refusal(l, bad, '2001:db8:2:1::1')).toBe('not-found');
    // …jusqu'à ce que le total de tout le monde soit atteint
    for (const ip of ['192.0.2.1', '192.0.2.2']) expect(await refusal(l, bad, ip)).toBe('not-found');
    expect(await refusal(l, bad, '192.0.2.3')).toBe('rate');
  });
  it('reprises impossibles après un redémarrage : elles ne bloquent pas les nouveaux venus', async () => {
    const l = await lab({ limits: { badJoinsPerMinute: 3, badJoinsTotal: 3 } });
    const [, wa] = await create(l);
    for (let i = 0; i < 6; i++) expect(await refusal(l, { t: 'resume', v, code: wrong(wa.code), token: 'x'.repeat(24) })).toBe('not-found');
    await join(l, wa.code);
  });
  it('horloge du serveur reculée : personne n’est expulsé', async () => {
    const l = await lab();
    const [a] = await create(l);
    const real = Date.now;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() - 60_000);
    try {
      a.say({ t: 'ping', busy: false });
      await new Promise((r) => a.ws.once('message', r));
      expect(a.msgs).toEqual([{ t: 'pong' }]);
    } finally {
      spy.mockRestore();
    }
  });
  it('limites par adresse et limite globale', async () => {
    const l = await lab({ maxRooms: 3, limits: { roomsPerAddress: 2 } });
    await create(l);
    await create(l);
    const c = (await new Client(l.url).opened()).say({ t: 'create', v });
    expect((await c.get('error')).e).toBe('limit');
    const m = await lab({ maxRooms: 1 });
    await create(m);
    const d = (await new Client(m.url).opened()).say({ t: 'create', v });
    expect((await d.get('error')).e).toBe('busy');
    const n = await lab({ limits: { socketsPerAddress: 3 } });
    for (let i = 0; i < 3; i++) await new Client(n.url).opened();
    expect((await new Client(n.url).get('error')).e).toBe('limit');
  });
  it('joueur qui ne lit plus : les entrées sont jetées, puis il est coupé, sans gonfler la mémoire', async () => {
    const l = await lab({ limits: { softBacklog: 32 * 1024, hardBacklog: 256 * 1024, bytesPerS: 1e9, byteBurst: 1e9, messagesPerS: 1e6, messageBurst: 1e6 } });
    const [a, wa] = await create(l);
    const [b] = await join(l, wa.code);
    await a.get('peer');
    b.ws.pause();
    let cut = false;
    for (let round = 0; round < 60 && !cut; round++) {
      for (let i = 0; i < 40; i++) a.ws.send(Buffer.alloc(16_000, Frame.Data));
      await sleep(20);
      cut = a.msgs.some((m) => m.t === 'peer' && !m.on);
    }
    expect(cut).toBe(true);
    expect(a.ws.readyState).toBe(WebSocket.OPEN);
  });
  it('joueur qui ne lit plus mais parle encore : les messages du salon ne s’empilent pas non plus', async () => {
    const l = await lab({ limits: { hardBacklog: 256 * 1024, bytesPerS: 1e9, byteBurst: 1e9, messagesPerS: 1e6, messageBurst: 1e6 } });
    const [a, wa] = await create(l);
    const [b] = await join(l, wa.code);
    await a.get('peer');
    b.ws.pause();
    const offer = JSON.stringify({ t: 'signal', d: { g: 1, k: 'offer', sdp: 'x'.repeat(11_900) } });
    let cut = false;
    for (let round = 0; round < 60 && !cut; round++) {
      for (let i = 0; i < 50; i++) a.say(offer);
      b.say({ t: 'ping', busy: true });
      await sleep(20);
      cut = a.msgs.some((m) => m.t === 'peer' && !m.on);
    }
    expect(cut).toBe(true);
    expect(a.ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe('ouverture de la connexion', () => {
  const status = (l: Lab, path: string, headers: Record<string, string>) =>
    new Promise<number>((done) => {
      const q = request({ port: l.port, host: '127.0.0.1', path, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...headers } });
      q.on('upgrade', (r, s) => (s.destroy(), done(r.statusCode!)));
      q.on('response', (r) => (r.resume(), done(r.statusCode!)));
      q.on('error', () => done(0));
      q.end();
    });
  it('chemin et origine vérifiés, préfixe public accepté, compression jamais négociée', async () => {
    const l = await lab({ origins: ['https://exemple.fr'] });
    const ok = { Origin: 'https://exemple.fr' };
    expect(await status(l, '/ws', ok)).toBe(101);
    expect(await status(l, '/moto-coop/ws?x=1', ok)).toBe(101);
    expect(await status(l, '/autre', ok)).toBe(404);
    expect(await status(l, '/ws', { Origin: 'https://pirate.example' })).toBe(403);
    expect(await status(l, '/ws', {})).toBe(403);
    expect(await status(l, '/ws', { ...ok, 'Sec-WebSocket-Version': '7' })).toBe(400);
    const c = new Client(l.url, { Origin: 'https://exemple.fr' });
    await c.opened();
    expect(c.ws.extensions).toBe('');
  });
  it('adresse du joueur : en-tête lu seulement derrière un proxy de confiance, et par la fin', () => {
    const req = (remote: string, xff?: string) => ({ socket: { remoteAddress: remote }, headers: xff ? { 'x-forwarded-for': xff } : {} }) as unknown as IncomingMessage;
    expect(clientAddress(req('203.0.113.9', '1.1.1.1'), 0)).toBe('203.0.113.9');
    expect(clientAddress(req('127.0.0.1', '6.6.6.6, 198.51.100.4'), 1)).toBe('198.51.100.4');
    expect(clientAddress(req('::ffff:127.0.0.1', '198.51.100.4'), 'loopback')).toBe('198.51.100.4');
    expect(clientAddress(req('203.0.113.9', '1.1.1.1'), 'loopback')).toBe('203.0.113.9');
    expect(clientAddress(req('127.0.0.1', 'pas une adresse'), 1)).toBe('127.0.0.1');
    expect(addressKey('2001:db8:1:2:aaaa::1')).toBe(addressKey('2001:db8:1:2:bbbb:1:2:3'));
    expect(addressKey('2001:db8:1:2::1')).not.toBe(addressKey('2001:db8:1:3::1'));
    expect(addressKey('::ffff:192.0.2.1')).toBe('192.0.2.1');
  });
});
