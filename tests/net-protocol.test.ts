import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { buildOf } from '../src/client/net/config';
import { Link, type Pipe, type PipeKind } from '../src/client/net/link';
import { EventGate } from '../src/client/net/events';
import { defaultLook } from '../src/shared/cosmetics';
import { mk } from '../src/shared/input';
import {
  Blob as BlobKind,
  cleanFace,
  CODE_LETTERS,
  decodeInputs,
  decodeState,
  encodeInputs,
  encodeState,
  filterCode,
  gameVersion,
  imageSize,
  makeCode,
  MAX_PACKET_INPUTS,
  normalizeCode,
  parseClientMsg,
  parseFrame,
  parsePeerMsg,
  parseServerMsg,
  versionOf,
  type InputPacket,
} from '../src/shared/net';
import { LEVELS } from '../src/shared/levels';
import type { SimEvent } from '../src/shared/types';
import { Clock, rng } from './net-sim';

const packet = (o: Partial<InputPacket> = {}): InputPacket => ({
  match: 3,
  resync: 0,
  tick: 1234,
  ack: 1230,
  lead: 1.625,
  hashTick: 1200,
  hash: 0xdeadbeef,
  first: 1225,
  inputs: Array.from({ length: 12 }, (_, i) => mk(i > 5 ? 1 : 0.2, i % 5 === 0 ? -1 : 0.3, 0, i === 11, i % 8)),
  ...o,
});

describe('codes de salon', () => {
  it('uniformes, sans lettre ambiguë, voyelle ni sigle gênant', () => {
    const r = rng(4);
    const codes = new Set<string>();
    for (let i = 0; i < 20_000; i++) codes.add(makeCode((n) => Math.floor(r() * n)));
    for (const c of codes) {
      expect(c).toMatch(/^[BCDFGHJKMNPQRSTVWXZ]{4}$/);
      expect(c).not.toMatch(/FDP|NTM|PTN|KKK|FCK|SS|NZ/);
    }
    expect(codes.size).toBeGreaterThan(17_000);
    for (const c of 'AEIOUYL01') expect(CODE_LETTERS).not.toContain(c);
  });
  it('tolère la saisie d’un humain', () => {
    expect(normalizeCode(' bc-df ')).toBe('BCDF');
    expect(normalizeCode('BCDA')).toBeNull();
    expect(normalizeCode('BCD')).toBeNull();
    expect(normalizeCode(42)).toBeNull();
    expect(filterCode('b1c o_d')).toBe('BCD');
  });
});

describe('version', () => {
  it('change dès qu’un niveau change', () => {
    expect(gameVersion()).toBe(versionOf(LEVELS));
    const [a, ...rest] = LEVELS;
    expect(versionOf([{ ...a, killY: a.killY - 1 }, ...rest])).not.toBe(gameVersion());
    // le décor n'a aucun effet sur la simulation
    expect(versionOf([{ ...a, decor: [] }, ...rest])).toBe(gameVersion());
  });
  it('change avec le fichier construit, donc avec la physique', () => {
    const built = (hash: string) => versionOf(LEVELS, buildOf(`https://exemple.fr/moto-coop/assets/net-${hash}.js`));
    expect(built('Ci9vdDPv')).not.toBe(built('DvJ-TaO-'));
    expect(built('Ci9vdDPv')).toBe(built('Ci9vdDPv'));
    // le serveur doit l'accepter telle quelle
    expect(parseClientMsg(JSON.stringify({ t: 'create', v: built('Ci9vdDPv') }))).not.toBeNull();
    // sources servies une à une (développement, tests) : pas d'empreinte dans le nom
    for (const dev of ['http://localhost:5173/net/room.ts?t=1790000000000', 'file:///jeu/src/client/net/room.ts']) expect(buildOf(dev)).toBe('');
  });
});

describe('paquets d’entrées', () => {
  it('aller-retour exact et compact', () => {
    const p = packet();
    expect(decodeInputs(encodeInputs(p))).toEqual(p);
    const held = packet({ inputs: new Array(30).fill(mk(1, 0.2)) });
    expect(encodeInputs(held).length).toBeLessThan(28);
    const long = packet({ first: 1, inputs: Array.from({ length: MAX_PACKET_INPUTS }, (_, i) => (i * 7919) % (1 << 17)) });
    expect(decodeInputs(encodeInputs(long))).toEqual(long);
  });
  it('un octet abîmé ou manquant est toujours détecté', () => {
    const good = encodeInputs(packet());
    for (let i = 0; i < good.length; i++) {
      for (const bit of [1, 16, 128]) {
        const bad = good.slice();
        bad[i] ^= bit;
        expect(decodeInputs(bad)).toBeNull();
      }
      expect(decodeInputs(good.slice(0, i))).toBeNull();
    }
  });
  it('ne lève jamais sur des octets au hasard', () => {
    const r = rng(9);
    for (let i = 0; i < 20_000; i++) {
      const b = Uint8Array.from({ length: Math.floor(r() * 80) }, () => Math.floor(r() * 256));
      decodeInputs(b);
      parseFrame(b);
      decodeState(b);
    }
  });
});

describe('état complet', () => {
  it('aller-retour exact, altération refusée', () => {
    const state = { phys: Uint8Array.from({ length: 5000 }, (_, i) => i * 13), vars: Float64Array.from([1.5, -0, 1e-300, NaN, 7]) };
    const b = encodeState({ match: 1, resync: 2, tick: 600, hash: 99, state });
    const p = decodeState(b)!;
    expect(p.tick).toBe(600);
    expect(p.state.phys).toEqual(state.phys);
    expect(Object.is(p.state.vars[1], -0)).toBe(true);
    b[2000] ^= 1;
    expect(decodeState(b)).toBeNull();
  });
});

describe('messages', () => {
  it('refuse tout ce qui n’est pas exactement prévu', () => {
    const v = gameVersion();
    expect(parseClientMsg(JSON.stringify({ t: 'join', v, code: 'bcdf', intrus: 1 }))).toEqual({ t: 'join', v, code: 'BCDF' });
    for (const bad of ['', '[]', 'null', '{', '{"t":"create"}', '{"t":"join","v":"1.1.a"}', `{"t":"join","v":"${v}","code":"BCDF","token":"x"}`, '{"t":"signal","d":{"g":1,"k":"offer"}}', '{"t":"__proto__"}', `{"t":"create","v":"${'9'.repeat(20_000)}"}`])
      expect(parseClientMsg(bad)).toBeNull();
    expect(parseServerMsg('{"t":"error","e":"n’importe quoi"}')).toEqual({ t: 'error', e: 'closed' });
    expect(parseServerMsg('{"t":"peer","id":0,"on":true}')).toBeNull();
    // un nom de réseau local (mDNS) doit passer tel quel
    const ice = { g: 1, k: 'ice', c: 'candidate:1 1 udp 2113937151 0f2c-aa.local 51234 typ host', mid: '0', line: 0 };
    expect(parseClientMsg(JSON.stringify({ t: 'signal', d: ice }))).toEqual({ t: 'signal', d: ice });
  });
  it('nettoie le look et les nombres du coéquipier', () => {
    const m = parsePeerMsg(JSON.stringify({ t: 'look', look: { name: '<b>Zoé</b>', bike: 'char', paint: 99 }, face: 'oui' }), 1);
    expect(m).toEqual({ t: 'look', look: { ...defaultLook(1), name: 'bZoé/b' }, face: false });
    expect(parsePeerMsg('{"t":"go","match":1,"in":1e9}', 0)).toBeNull();
    expect(parsePeerMsg('{"t":"up","match":-1}', 0)).toBeNull();
    expect(parsePeerMsg('{"t":"ended","match":4,"why":"x"}', 0)).toEqual({ t: 'ended', match: 4 });
    expect(parsePeerMsg('{"t":"level","id":"../../etc"}', 0)).toBeNull();
  });
});

// ───────────────────────── visages ─────────────────────────
const png = (w: number, h: number, pad = 0) => {
  const b = Buffer.alloc(33 + pad);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  deflateSync(Buffer.alloc(4)).copy(b, 25);
  return b;
};
const url = (b: Buffer, type = 'png') => `data:image/${type};base64,${b.toString('base64')}`;

describe('visage du coéquipier', () => {
  const ok = url(png(192, 192, 800));
  it('accepte trois images valides, refuse tout le reste', () => {
    expect(cleanFace({ neutral: ok, effort: ok, scream: ok, bonus: 'x' })).toEqual({ neutral: ok, effort: ok, scream: ok });
    const refused = [
      'https://exemple.fr/traceur.png',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'data:text/html;base64,PGI+',
      'javascript:alert(1)',
      `${ok}" onerror="alert(1)`,
      url(png(192, 192), 'webp'), // le contenu n'est pas celui annoncé
      url(png(30_000, 30_000)), // bombe de décompression
      url(png(192, 192, 61 * 1024)),
      '',
      null,
    ];
    for (const bad of refused) expect(cleanFace({ neutral: ok, effort: bad, scream: ok })).toBeNull();
    expect(cleanFace(null)).toBeNull();
  });
  it('lit la taille des trois formats', async () => {
    const sharp = (await import('sharp')).default;
    const img = sharp({ create: { width: 40, height: 24, channels: 4, background: '#f2b91d80' } });
    const read = async (type: 'png' | 'webp' | 'jpeg', o = {}) => imageSize(new Uint8Array(await img.clone().toFormat(type, o).toBuffer()), type);
    expect(await read('png')).toEqual({ w: 40, h: 24 });
    expect(await read('jpeg')).toEqual({ w: 40, h: 24 });
    expect(await read('webp')).toEqual({ w: 40, h: 24 });
    expect(await read('webp', { lossless: true })).toEqual({ w: 40, h: 24 });
    const opaque = sharp({ create: { width: 33, height: 17, channels: 3, background: '#123456' } });
    expect(imageSize(new Uint8Array(await opaque.webp().toBuffer()), 'webp')).toEqual({ w: 33, h: 17 });
  });
});

// ───────────────────────── lien fiable ─────────────────────────
function linked(o: { p2p?: boolean } = {}) {
  const clock = new Clock();
  const ways = { p2p: { up: o.p2p ?? true, ms: 10 }, relay: { up: true, ms: 40 } };
  const got: { json: string[]; blobs: [BlobKind, Uint8Array][]; fast: number; via: PipeKind[] }[] = [];
  const links = [0, 1].map(() => {
    const mine = { json: [] as string[], blobs: [] as [BlobKind, Uint8Array][], fast: 0, via: [] as PipeKind[] };
    got.push(mine);
    return new Link({ now: () => clock.now, onFast: () => void mine.fast++, onJson: (t) => mine.json.push(t), onBlob: (k, b) => mine.blobs.push([k, b]) });
  });
  const pipe = (from: number, kind: PipeKind): Pipe => ({
    // comme WebRTC : une coupure ne se voit pas, les trames disparaissent simplement
    ready: () => true,
    send: (f) => {
      got[from].via.push(kind);
      clock.after(ways[kind].ms, () => ways[kind].up && links[1 - from].receive(kind, f));
      return true;
    },
    backlog: () => 0,
  });
  for (const i of [0, 1]) for (const k of ['p2p', 'relay'] as const) links[i].setPipe(k, pipe(i, k));
  const beat = () => {
    for (const l of links) l.tick();
    clock.after(50, beat);
  };
  beat();
  return { clock, ways, links, got };
}

describe('lien à deux chemins', () => {
  it('mesure la latence et préfère le direct', () => {
    const { clock, links } = linked();
    clock.run(2000);
    expect(links[0].active).toBe('p2p');
    expect(links[0].rttMs).toBeCloseTo(20, 0);
  });
  it('le direct casse : relais en moins de 1,5 s, aucun message perdu ni doublé, retour au direct', () => {
    const { clock, ways, links, got } = linked();
    const face = Uint8Array.from({ length: 150_000 }, (_, i) => i * 31);
    let n = 0;
    const talk = () => {
      links[0].send({ n: n++ });
      links[0].sendFast(new Uint8Array([1, 2, 3]));
      if (n < 400) clock.after(20, talk);
    };
    talk();
    links[0].sendBlob(BlobKind.Face, face);
    clock.run(1000);
    ways.p2p.up = false;
    const before = got[1].fast;
    clock.run(400);
    // le doute suffit : les entrées passent déjà par les deux chemins
    expect(got[1].fast).toBeGreaterThan(before);
    clock.run(1100);
    expect(links[0].active).toBe('relay');
    clock.run(9000);
    expect(got[1].json).toEqual(Array.from({ length: 400 }, (_, i) => JSON.stringify({ n: i })));
    expect(got[1].blobs).toHaveLength(1);
    expect(got[1].blobs[0][1]).toEqual(face);
    ways.p2p.up = true;
    clock.run(4000);
    expect(links[0].active).toBe('p2p');
    expect(links[0].silence()).toBeLessThan(500);
  });
  it('coupure totale : tout ce qui a été dit pendant l’absence arrive ensuite', () => {
    const { clock, ways, links, got } = linked();
    clock.run(500);
    ways.p2p.up = ways.relay.up = false;
    links[0].send({ a: 1 });
    links[0].send({ a: 2 });
    clock.run(5000);
    expect(links[1].silence()).toBeGreaterThan(4000);
    ways.relay.up = true;
    clock.run(3000);
    expect(got[1].json).toEqual(['{"a":1}', '{"a":2}']);
  });
  it('ignore un gros envoi démesuré ou de type inconnu, et continue', () => {
    const { clock, links, got } = linked();
    links[0].sendBlob(BlobKind.Face, new Uint8Array(400_000));
    links[0].sendBlob(77 as BlobKind, new Uint8Array(10));
    links[0].send({ ok: true });
    clock.run(4000);
    expect(got[1].blobs).toHaveLength(0);
    expect(got[1].json).toEqual(['{"ok":true}']);
  });
});

describe('tri des évènements', () => {
  const ev = (tick: number, type: SimEvent['type'], player?: number, value?: number): SimEvent => ({ tick, type, x: 0, y: 0, player, value });
  it('un son immédiat ne ressort pas quand le tick est rejoué, même décalé', () => {
    const g = new EventGate(0);
    g.predicted([ev(100, 'land', 1, 4)]);
    g.replayFrom(97);
    g.predicted([ev(102, 'land', 1, 3.2)]);
    g.confirmed([ev(102, 'land', 1, 3.2)]);
    g.predicted([ev(130, 'land', 1, 2)]);
    expect(g.drain().map((e) => e.tick)).toEqual([100, 130]);
  });
  it('une chute devinée à tort ne sort jamais ; une vraie sort une fois', () => {
    const g = new EventGate(0);
    g.predicted([ev(50, 'crash', 1)]);
    g.replayFrom(48);
    g.confirmed([]);
    g.predicted([ev(60, 'crash', 0)]);
    g.confirmed([ev(60, 'crash', 0)]);
    expect(g.drain()).toEqual([ev(60, 'crash', 0)]);
  });
  it('un son que la devinette avait manqué sort à la confirmation', () => {
    const g = new EventGate(0);
    g.confirmed([ev(70, 'emote', 1, 3)]);
    g.replayFrom(70);
    expect(g.drain()).toHaveLength(1);
  });
});
