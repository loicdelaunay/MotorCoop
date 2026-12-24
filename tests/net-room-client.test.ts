/** Room de bout en bout dans Node : vrai serveur, vraies WebSocket, pas de WebRTC, donc par le relais. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { netConfig, NetError, Room, type RollbackSession, type RoomState } from '../src/client/net';
import { attachRooms } from '../src/server/rooms';
import { defaultLook, type FaceSet } from '../src/shared/cosmetics';
import { mk } from '../src/shared/input';
import { LEVELS } from '../src/shared/levels';
import type { GameSession } from '../src/client/game/session';

let server: Server;
let rooms: ReturnType<typeof attachRooms>;
let port = 0;
const all: Room[] = [];
const listen = async (p = 0) => {
  server = createServer();
  rooms = attachRooms(server, { path: '/ws', stun: [], origins: [], trustProxy: 0, limits: { graceMs: 2500, heartbeatMs: 1000 } });
  await new Promise<void>((r) => server.listen(p, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
  netConfig.url = `ws://127.0.0.1:${port}/ws`;
};
const halt = async () => {
  rooms.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
};
beforeEach(() => listen());
afterEach(async () => {
  for (const r of all.splice(0)) r.close();
  await halt();
});

const until = async (f: () => unknown, what: string, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error(`délai dépassé : ${what} ${all.map((r) => JSON.stringify({ ...r.state.value, players: r.state.value.players.map((p) => p && { ...p, look: p.look.name, face: !!p.face }) })).join(' / ')}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const st = (r: Room): RoomState => r.state.value;
const pair = async (): Promise<[Room, Room]> => {
  const a = await Room.create({ ...defaultLook(0), name: 'Ana', bike: 'puce' });
  all.push(a);
  const b = await Room.join(a.code, { ...defaultLook(1), name: 'Bob', bike: 'mule' });
  all.push(b);
  await until(() => st(a).step === 'lobby' && st(b).step === 'lobby', 'salon à deux');
  return [a, b];
};
/** Fait tourner une session comme le ferait l'écran de jeu. */
const drive = (s: GameSession): (() => void) => {
  let last = performance.now();
  const t = setInterval(() => {
    const now = performance.now();
    s.update(now - last);
    s.drainEvents();
    last = now;
  }, 8);
  return () => clearInterval(t);
};
const dot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const face: FaceSet = { neutral: dot, effort: dot, scream: dot };
const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((f) => f()));

const play = async (a: Room, b: Room, level = LEVELS[0].id): Promise<[RollbackSession, RollbackSession]> => {
  const got: GameSession[] = [];
  a.onStart((s) => (got[0] = s));
  b.onStart((s) => (got[1] = s));
  a.setInput(() => mk(0.5));
  b.setInput(() => mk(0.4, 0.1));
  a.selectLevel(level);
  await until(() => st(b).levelId === level, 'niveau transmis');
  a.setReady(true);
  b.setReady(true);
  await until(() => got[0] && got[1], 'départ');
  stops.push(drive(got[0]), drive(got[1]));
  return got as [RollbackSession, RollbackSession];
};

describe('Room par le relais', () => {
  it('looks, visage, niveau, prêts, partie, retour au salon, seconde partie', async () => {
    const [a, b] = await pair();
    expect([a.me, b.me]).toEqual([0, 1]);
    expect(st(a).players[1]?.look.name).toBe('Bob');
    expect(st(b).players[0]?.look.bike).toBe('puce');
    expect(st(a).transport).toBe('relay');

    b.setLook({ ...defaultLook(1), name: 'Bob', bike: 'mule', face: -1 }, face);
    await until(() => st(a).players[1]?.face, 'visage reçu');
    expect(st(a).players[1]?.face).toEqual(face);
    // un visage webcam non choisi ne quitte pas l'appareil
    a.setLook({ ...defaultLook(0), name: 'Ana', bike: 'puce', face: 2 }, face);
    await until(() => st(b).players[0]?.look.face === 2, 'look reçu');
    expect(st(b).players[0]?.face).toBeNull();

    const [sa, sb] = await play(a, b);
    expect([st(a).step, st(b).step]).toEqual(['playing', 'playing']);
    expect(sa.local).toEqual([0]);
    expect(sb.local).toEqual([1]);
    expect(sb.looks.map((l) => l.bike)).toEqual(['puce', 'mule']);
    expect(sa.faces[1]).toEqual(face);
    await until(() => sa.cur.tick > 240 && sb.cur.tick > 240, 'partie en cours', 12_000);
    expect(sa.net.kind).toBe('relay');
    // mesurée, sans borne : une machine chargée retarde aussi les pongs
    expect(st(a).rttMs).toBeGreaterThan(0);
    const n = Math.min(sa.tracks()[0].length, sb.tracks()[0].length);
    expect(n).toBeGreaterThan(200);
    expect(sa.tracks().map((t) => t.slice(0, n))).toEqual(sb.tracks().map((t) => t.slice(0, n)));

    b.leaveLevel();
    await until(() => st(a).step === 'lobby' && st(b).step === 'lobby', 'retour au salon');
    expect(st(a).players.map((p) => p?.ready)).toEqual([false, false]);
    const [sc] = await play(a, b);
    expect(sc).not.toBe(sa);
    await until(() => sc.cur.tick > 30, 'seconde partie');
  }, 40_000);

  it('un « prêt » donné pour un autre niveau ne lance rien', async () => {
    const [a, b] = await pair();
    const start = vi.fn();
    a.onStart(start);
    a.selectLevel(LEVELS[0].id);
    await until(() => st(b).levelId === LEVELS[0].id, 'niveau');
    b.setReady(true);
    await until(() => st(a).players[1]?.ready, 'prêt');
    if (LEVELS.length > 1) {
      a.selectLevel(LEVELS[1].id);
      expect(st(a).players[1]?.ready).toBe(false);
      a.setReady(true);
      await new Promise((r) => setTimeout(r, 300));
      expect(start).not.toHaveBeenCalled();
    }
    // l'invité ne choisit pas
    b.selectLevel(LEVELS[0].id);
    b.restart();
    expect(st(b).step).toBe('lobby');
  });

  it('l’hôte relance le niveau : nouvelle session chez les deux', async () => {
    const [a, b] = await pair();
    const [sa, sb] = await play(a, b);
    await until(() => sa.cur.tick > 20, 'première partie');
    // s'abonner en pleine partie donne tout de suite la session en cours
    const got: GameSession[] = [];
    a.onStart((s) => (got[0] = s));
    b.onStart((s) => (got[1] = s));
    await until(() => got[0] === sa && got[1] === sb, 'session en cours');
    a.restart();
    await until(() => got[0] !== sa && got[1] !== sb, 'relance');
    stops.push(drive(got[0]), drive(got[1]));
    await until(() => got[0].cur.tick > 10 && got[1].cur.tick > 10, 'nouvelle partie');
  });

  it('serveur coupé net puis revenu : la reprise échoue proprement ; coupure courte : la partie reprend', async () => {
    const [a, b] = await pair();
    const [sa, sb] = await play(a, b);
    await until(() => sa.cur.tick > 60, 'partie lancée', 10_000);
    // coupure brutale de la connexion de l'invité, comme un changement de Wi-Fi
    const sig = (b as unknown as { sig: { ws: WebSocket } }).sig;
    const old = sig.ws;
    old.close();
    await until(() => sig.ws && sig.ws !== old && st(b).online, 'reconnexion');
    const t = sa.cur.tick;
    await until(() => sa.cur.tick > t + 90 && sb.cur.tick > t + 90, 'reprise');
    expect(sa.ended).toBeNull();

    await halt();
    await until(() => st(a).step === 'closed' && st(b).step === 'closed', 'fermeture', 12_000);
    expect(st(a).error).toMatchObject({ fatal: true });
    expect(sa.over).toBe(true);
    await listen(port);
  }, 40_000);

  it('l’invité part : l’hôte garde son salon et peut accueillir quelqu’un d’autre', async () => {
    const [a, b] = await pair();
    const [sa] = await play(a, b);
    await until(() => sa.cur.tick > 10, 'partie');
    b.close();
    await until(() => st(a).step === 'waiting', 'attente');
    expect(st(a).error).toEqual({ type: 'peer-left', fatal: false });
    expect(st(a).players[1]).toBeNull();
    expect(sa.ended).toBe('peer-left');
    const c = await Room.join(a.code, { ...defaultLook(1), name: 'Chloé' });
    all.push(c);
    await until(() => st(a).step === 'lobby', 'nouvel invité');
    expect(st(a).players[1]?.look.name).toBe('Chloé');
    a.close();
    await until(() => st(c).step === 'closed', 'fermeture');
    expect(st(c).error).toEqual({ type: 'peer-left', fatal: true });
  });

  it('erreurs typées à l’entrée', async () => {
    const fail = (p: Promise<Room>) => p.then(() => 'ok', (e: unknown) => (e instanceof NetError ? e.type : e));
    expect(await fail(Room.join('??', defaultLook(1)))).toBe('not-found');
    expect(await fail(Room.join('BCDF', defaultLook(1)))).toBe('not-found');
    netConfig.url = 'ws://127.0.0.1:9/ws';
    expect(await fail(Room.create(defaultLook(0)))).toBe('offline');
  });
});
