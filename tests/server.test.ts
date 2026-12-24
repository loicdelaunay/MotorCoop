/** Serveur HTTP : statique, classement vérifié, préfixe public. Aucun navigateur, aucun accès réseau. */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { trackTicks } from '../src/server/api';
import { createApp, type App, type AppOptions } from '../src/server/app';
import { cleanBasePath, loadConfig, type Config } from '../src/server/config';
import { route } from '../src/server/http';
import { RateLimiter } from '../src/server/ratelimit';
import { clientAddress } from '../src/server/rooms';
import { ScoreStore, type Run } from '../src/server/scores';
import { cacheControl, parseRange, safePath } from '../src/server/static';
import { Verifier } from '../src/server/verifier';
import { levelHash, type GhostData, type ScoreAccepted, type ScoreList, type ScoreSubmit } from '../src/shared/api';
import { decodeTrack, encodeTrack, mk } from '../src/shared/input';
import { LEVELS } from '../src/shared/levels';
import { proofRuns, soloProof } from './server-proofs';

// ───────────────────────── montage ─────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'motorcoop-test-'));
const clientDir = join(tmp, 'client');
const mp3 = randomBytes(50_000);
const script = `console.log(${JSON.stringify('x'.repeat(5000))});`;

beforeAll(() => {
  mkdirSync(join(clientDir, 'assets/music'), { recursive: true });
  mkdirSync(join(clientDir, 'face'));
  const put = (name: string, data: string | Buffer) => writeFileSync(join(clientDir, name), data);
  put('index.html', '<!doctype html><title>MotorCoop</title>');
  put('assets/index-AbCd_123.js', script);
  put('assets/index-AbCd_123.js.br', brotliCompressSync(script));
  put('assets/index-AbCd_123.js.gz', gzipSync(script));
  put('assets/manifest.json', '{"images":{},"music":{}}');
  put('assets/music/docks.mp3', mp3);
  put('face/vision.wasm', Buffer.from([0, 0x61, 0x73, 0x6d]));
  put('face/model.task', 'modele');
  put('face/net.tflite', 'reseau');
  put('face/loader.mjs', 'export {}');
  put('.env', 'SECRET=1');
  put('notes.inconnu', 'type non prévu');
  writeFileSync(join(tmp, 'secret.txt'), 'hors du dossier');
  symlinkSync(join(tmp, 'secret.txt'), join(clientDir, 'lien.txt'));
});
const apps: App[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  vi.restoreAllMocks();
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
  text: string;
  json<T>(): T;
}
type Call = (path: string, o?: { method?: string; headers?: Record<string, string>; body?: string | Buffer }) => Promise<Reply>;

/** http.request envoie le chemin tel quel, alors que fetch() le nettoierait et cacherait les failles. */
const caller = (port: number): Call => (path, o = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: o.headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        const text = body.toString('utf8');
        resolve({ status: res.statusCode!, headers: res.headers, body, text, json: () => JSON.parse(text) });
      });
    });
    req.on('error', reject);
    req.end(o.body);
  });

const baseConfig = (): Config => ({
  host: '127.0.0.1',
  port: 0,
  basePath: '/moto-coop',
  dataDir: mkdtempSync(join(tmp, 'data-')),
  clientDir,
  trustProxy: 'loopback',
  allowedOrigins: [],
  stunUrls: [],
  maxRooms: 10,
});
async function start(o: Partial<Config> = {}, extra: AppOptions = {}): Promise<{ call: Call; port: number; config: Config; app: App }> {
  const config = { ...baseConfig(), ...o };
  const app = await createApp(config, extra);
  apps.push(app);
  await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
  const { port } = app.server.address() as AddressInfo;
  return { call: caller(port), port, config, app };
}

// ───────────────────────── preuves du bot ─────────────────────────
const good = await soloProof();
const submission = (o: Partial<ScoreSubmit> = {}): ScoreSubmit => ({
  level: good.level,
  hash: good.hash,
  names: ['Zoé'],
  bikes: good.bikes,
  tracks: good.tracks,
  ...o,
});
const board = `/api/scores?level=${good.level}`;
const post = (call: Call, body: unknown, headers: Record<string, string> = {}) =>
  call('/api/scores', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

// ───────────────────────── réglages ─────────────────────────
describe('réglages', () => {
  it('valeurs par défaut sûres', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({ host: '127.0.0.1', port: 8787, basePath: '/moto-coop', trustProxy: 'loopback', allowedOrigins: [] });
    expect(c.dataDir.endsWith('/data')).toBe(true);
  });
  it('lit et nettoie l’environnement', () => {
    const c = loadConfig({ PORT: '9000', BASE_PATH: 'jeux/moto/', TRUST_PROXY: '2', ALLOWED_ORIGINS: 'https://a.fr/, https://b.fr', STUN_URLS: 'stun:stun.a.fr:3478' });
    expect(c).toMatchObject({ port: 9000, basePath: '/jeux/moto', trustProxy: 2, allowedOrigins: ['https://a.fr', 'https://b.fr'], stunUrls: ['stun:stun.a.fr:3478'] });
    expect(cleanBasePath('/')).toBe('');
    expect(loadConfig({ STUN_URLS: 'none' }).stunUrls).toEqual([]);
    expect(loadConfig({}).stunUrls).toHaveLength(1);
  });
  it('refuse un réglage incompréhensible au lieu de l’ignorer', () => {
    for (const env of [{ PORT: 'abc' }, { PORT: '70000' }, { BASE_PATH: '/a/../b' }, { BASE_PATH: '/a b' }, { ALLOWED_ORIGINS: 'a.fr' }, { TRUST_PROXY: 'oui' }, { STUN_URLS: 'http://a' }])
      expect(() => loadConfig(env), JSON.stringify(env)).toThrow();
  });
});

// ───────────────────────── chemins ─────────────────────────
describe('chemins', () => {
  it('ramène les deux façons de configurer nginx au même chemin', () => {
    for (const url of ['/moto-coop/api/health?a=1', '/api/health?a=1', '//api/health?a=1', '/moto-coop//api/health?a=1']) {
      const r = route(url, '/moto-coop');
      expect(r.type === 'path' && [r.path, r.query.get('a')], url).toEqual(['/api/health', '1']);
    }
    expect(route('/moto-coop?salon=ABCD', '/moto-coop')).toEqual({ type: 'redirect', to: '/moto-coop/?salon=ABCD' });
    expect(route('/moto-cooperative', '/moto-coop')).toMatchObject({ type: 'path', path: '/moto-cooperative' });
    expect(route('/%E0%A4%A', '/moto-coop').type).toBe('bad');
    expect(route('http://ailleurs/', '/moto-coop').type).toBe('bad');
  });
  it('n’accepte que des fichiers du dossier', () => {
    expect(safePath('/')).toBe('index.html');
    expect(safePath('/assets/a.js')).toBe('assets/a.js');
    for (const p of ['/../secret.txt', '/a/../../x', '/./a', '/.env', '/a/.git/config', '/a\\..\\b', '/a\0.js', '/a//b', '/a.js.br', '/a.js.gz']) expect(safePath(p), p).toBeNull();
  });
  it('durées de cache', () => {
    expect(cacheControl('/index.html')).toBe('no-cache');
    expect(cacheControl('/assets/manifest.json')).toBe('no-cache');
    expect(cacheControl('/assets/index-Bx3f9aKq.js')).toContain('immutable');
    expect(cacheControl('/fonts/sofia.woff2')).toContain('max-age=2592000');
    // un nom fixe peut changer de contenu : le navigateur redemande, sinon une mise à jour mélangerait deux versions
    for (const p of ['/assets/obj/crate-concrete.webp', '/assets/music/docks.mp3', '/fonts/fonts.css', '/face/face_landmarker.task', '/face/wasm/vision_wasm_module_internal.js', '/face/wasm/vision_wasm_module_internal.wasm'])
      expect(cacheControl(p), p).toBe('no-cache');
  });
  it('plages d’octets', () => {
    expect(parseRange('bytes=0-', 100)).toEqual([0, 99]);
    expect(parseRange('bytes=10-19', 100)).toEqual([10, 19]);
    expect(parseRange('bytes=90-500', 100)).toEqual([90, 99]);
    expect(parseRange('bytes=-10', 100)).toEqual([90, 99]);
    expect(parseRange('bytes=-500', 100)).toEqual([0, 99]);
    expect(parseRange('bytes=100-', 100)).toBe('out');
    expect(parseRange('bytes=-0', 100)).toBe('out');
    for (const r of ['bytes=20-10', 'bytes=0-1,5-6', 'bytes=-', 'lignes=0-1', 'bytes=a-b', undefined]) expect(parseRange(r, 100), r).toBeNull();
  });
});

describe('adresse du visiteur', () => {
  const req = (peer: string, forwarded?: string) => ({ socket: { remoteAddress: peer }, headers: { 'x-forwarded-for': forwarded } }) as never;
  it('ne croit X-Forwarded-For que venant de notre proxy, et par la fin', () => {
    expect(clientAddress(req('127.0.0.1', 'menteur, 203.0.113.7'), 'loopback')).toBe('203.0.113.7');
    expect(clientAddress(req('::ffff:127.0.0.1', '203.0.113.7'), 'loopback')).toBe('203.0.113.7');
    expect(clientAddress(req('198.51.100.2', '203.0.113.7'), 'loopback')).toBe('198.51.100.2');
    expect(clientAddress(req('127.0.0.1', '203.0.113.7'), 0)).toBe('127.0.0.1');
    expect(clientAddress(req('10.0.0.1', 'menteur, 203.0.113.7, 10.0.0.9'), 2)).toBe('203.0.113.7');
    expect(clientAddress(req('127.0.0.1'), 'loopback')).toBe('127.0.0.1');
  });
  it('regroupe un réseau IPv6', () => {
    expect(clientAddress(req('2001:db8:0:1::5'), 0)).toBe(clientAddress(req('2001:0db8:0000:0001:aaaa:bbbb:cccc:dddd'), 0));
    expect(clientAddress(req('2001:db8:0:1::5'), 0)).not.toBe(clientAddress(req('2001:db8:0:2::5'), 0));
  });
  it('limite de débit : rafale, attente, recharge, mémoire bornée', () => {
    const l = new RateLimiter(2, 60, 3);
    expect([l.take('a', 0), l.take('a', 0)]).toEqual([0, 0]);
    expect(l.take('a', 0)).toBe(1);
    expect(l.take('b', 0)).toBe(0);
    expect(l.take('a', 1100)).toBe(0);
    for (let i = 0; i < 50; i++) l.take(`x${i}`, 2000);
    expect(l.take('a', 2000)).toBe(0); // oublié, donc rechargé
  });
  it('limite de débit : une demande peut coûter plus qu’une autre', () => {
    const l = new RateLimiter(100, 60);
    expect([l.take('a', 0, 90), l.used('a', 0), l.used('b', 0)]).toEqual([0, 90, 0]);
    expect(l.take('a', 0, 30)).toBe(20);
    expect([l.take('a', 20_000, 30), l.used('a', 20_000), l.used('a', 80_000)]).toEqual([0, 100, 40]);
  });
});

// ───────────────────────── statique ─────────────────────────
describe('fichiers du jeu', () => {
  it('sert la page avec et sans préfixe, et redirige sans la barre finale', async () => {
    const { call } = await start();
    for (const p of ['/', '/moto-coop/', '/moto-coop/index.html', '//']) {
      const r = await call(p);
      expect([r.status, r.headers['content-type'], r.headers['cache-control']], p).toEqual([200, 'text/html; charset=utf-8', 'no-cache']);
      expect(r.text).toContain('MotorCoop');
    }
    const r = await call('/moto-coop?salon=ABCD');
    expect([r.status, r.headers.location]).toEqual([308, '/moto-coop/?salon=ABCD']);
  });
  it('fonctionne à la racine d’un domaine (BASE_PATH vide)', async () => {
    const { call } = await start({ basePath: '' });
    expect((await call('/')).status).toBe(200);
    expect((await call('/api/health')).status).toBe(200);
    expect((await call('/moto-coop/')).status).toBe(404);
  });
  it('ne laisse sortir aucun fichier hors du dossier', async () => {
    const { call } = await start();
    const attacks = [
      '/../secret.txt', '/moto-coop/../secret.txt', '/moto-coop/../../secret.txt', '/assets/../../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt',
      '/assets/..%2f..%2fsecret.txt', '/..%5csecret.txt', '/%252e%252e/secret.txt', '/.env', '/%2eenv', '/lien.txt', '/index.html%00.txt', '/etc/passwd',
      '//etc/passwd', '/assets', '/assets/', '/notes.inconnu', '/assets/index-AbCd_123.js.br', '/moto-coop/assets//index-AbCd_123.js',
    ];
    for (const a of attacks) {
      const r = await call(a);
      expect(r.status, a).toBe(404);
      expect(r.text, a).not.toContain('hors du dossier');
    }
  });
  it('types MIME', async () => {
    const { call } = await start();
    const types = { 'face/vision.wasm': 'application/wasm', 'face/model.task': 'application/octet-stream', 'face/net.tflite': 'application/octet-stream', 'face/loader.mjs': 'text/javascript; charset=utf-8', 'assets/music/docks.mp3': 'audio/mpeg' };
    for (const [f, t] of Object.entries(types)) expect((await call(`/moto-coop/${f}`)).headers['content-type'], f).toBe(t);
  });
  it('négocie la compression précalculée', async () => {
    const { call } = await start();
    const get = (enc?: string) => call('/moto-coop/assets/index-AbCd_123.js', { headers: enc === undefined ? {} : { 'accept-encoding': enc } });
    const br = await get('gzip, deflate, br, zstd');
    expect([br.status, br.headers['content-encoding'], br.headers.vary]).toEqual([200, 'br', 'Accept-Encoding']);
    expect(br.body.equals(brotliCompressSync(script))).toBe(true);
    expect(br.headers['cache-control']).toContain('immutable');
    expect((await get('gzip')).headers['content-encoding']).toBe('gzip');
    expect((await get('br;q=0, gzip;q=0.5')).headers['content-encoding']).toBe('gzip');
    for (const enc of [undefined, 'identity', 'br;q=0']) {
      const r = await get(enc);
      expect([r.headers['content-encoding'], r.text], String(enc)).toEqual([undefined, script]);
    }
  });
  it('répond 304 quand rien n’a changé', async () => {
    const { call } = await start();
    const path = '/moto-coop/assets/index-AbCd_123.js';
    const first = await call(path, { headers: { 'accept-encoding': 'br' } });
    const same = { 'accept-encoding': 'br', 'if-none-match': first.headers.etag! };
    const r = await call(path, { headers: same });
    expect([r.status, r.body.length, r.headers.etag]).toEqual([304, 0, first.headers.etag]);
    expect((await call(path, { headers: { ...same, 'if-none-match': `W/${first.headers.etag}` } })).status).toBe(304);
    // la version non compressée est une autre représentation, avec son propre ETag
    expect((await call(path, { headers: { 'if-none-match': first.headers.etag! } })).status).toBe(200);
    expect((await call(path, { headers: { 'if-modified-since': first.headers['last-modified']! } })).status).toBe(304);
  });
  it('ne fait rien retélécharger quand une mise à jour ne change que la date du fichier', async () => {
    const { call } = await start();
    const path = '/moto-coop/assets/obj/caisse.webp';
    const file = join(clientDir, 'assets/obj/caisse.webp');
    mkdirSync(join(clientDir, 'assets/obj'), { recursive: true });
    writeFileSync(file, 'caisse v1');
    utimesSync(file, 1_000_000, 1_000_000);
    const etag = (await call(path)).headers.etag!;
    utimesSync(file, 2_000_000, 2_000_000);
    expect((await call(path, { headers: { 'if-none-match': etag } })).status).toBe(304);
    // même taille, même date, autre image
    writeFileSync(file, 'caisse v2');
    utimesSync(file, 3_000_000, 3_000_000);
    const next = await call(path, { headers: { 'if-none-match': etag } });
    expect([next.status, next.text]).toEqual([200, 'caisse v2']);
  });
  it('sert des morceaux de musique (Range)', async () => {
    const { call } = await start();
    const path = '/moto-coop/assets/music/docks.mp3';
    const full = await call(path);
    expect([full.status, full.headers['accept-ranges'], full.body.equals(mp3)]).toEqual([200, 'bytes', true]);
    const part = await call(path, { headers: { range: 'bytes=1000-1999' } });
    expect([part.status, part.headers['content-range'], part.headers['content-length']]).toEqual([206, 'bytes 1000-1999/50000', '1000']);
    expect(part.body.equals(mp3.subarray(1000, 2000))).toBe(true);
    const end = await call(path, { headers: { range: 'bytes=-100' } });
    expect([end.status, end.body.equals(mp3.subarray(49_900))]).toEqual([206, true]);
    const out = await call(path, { headers: { range: 'bytes=50000-' } });
    expect([out.status, out.headers['content-range']]).toEqual([416, 'bytes */50000']);
    // le fichier a changé depuis : on renvoie tout plutôt qu'un raccord faux
    expect((await call(path, { headers: { range: 'bytes=0-9', 'if-range': '"ancien"' } })).status).toBe(200);
    expect((await call(path, { headers: { range: 'bytes=0-9', 'if-range': full.headers.etag! } })).status).toBe(206);
  });
  it('HEAD, méthodes refusées et en-têtes de sécurité', async () => {
    const { call } = await start();
    const head = await call('/moto-coop/', { method: 'HEAD' });
    expect([head.status, head.body.length, head.headers['content-length']]).toEqual([200, 0, '39']);
    expect((await call('/moto-coop/', { method: 'POST' })).status).toBe(405);
    const h = (await call('/moto-coop/', { headers: { host: 'loicdelaunay.com' } })).headers;
    const csp = String(h['content-security-policy']);
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' blob:;");
    expect(csp).toContain('wss://loicdelaunay.com;');
    expect(csp).not.toContain("'unsafe-eval'");
    expect(h['permissions-policy']).toContain('camera=(self)');
    expect(h).toMatchObject({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin' });
    // un en-tête Host fabriqué ne doit pas pouvoir écrire dans la CSP
    const evil = (await call('/moto-coop/', { headers: { host: "x; script-src 'unsafe-inline'" } })).headers;
    expect(String(evil['content-security-policy'])).not.toContain("script-src 'unsafe-inline'");
  });
});

// ───────────────────────── classement ─────────────────────────
describe('classement vérifié', () => {
  it('accepte une vraie partie avec son temps exact, puis rend le fantôme', async () => {
    const { call, config } = await start();
    const empty = await call(`/moto-coop${board}&mode=solo`);
    expect(empty.json<ScoreList>()).toEqual({ level: good.level, hash: good.hash, mode: 'solo', entries: [] });

    // un temps annoncé par le client est ignoré
    const r = await post(call, { ...submission({ names: ['  <b>Zoé\u202e</b>  '] }), ticks: 1, faults: 99 });
    expect(r.status, r.text).toBe(200);
    const ok = r.json<ScoreAccepted>();
    expect(ok).toMatchObject({ rank: 1, ticks: good.ticks });
    expect(ok.faults).toBeLessThan(99);

    const list = (await call(board)).json<ScoreList>();
    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]).toMatchObject({ id: ok.id, names: ['bZoé/b'], bikes: good.bikes, ticks: good.ticks });
    expect(Number.isNaN(Date.parse(list.entries[0].at))).toBe(false);

    const ghost = (await call(`/moto-coop/api/ghost/${ok.id}`)).json<GhostData>();
    expect(ghost).toMatchObject({ id: ok.id, ticks: good.ticks, bikes: good.bikes });
    expect(encodeTrack(decodeTrack(ghost.tracks[0]))).toBe(ghost.tracks[0]);
    // renvoyer la même partie ne change rien, même après une réponse perdue en route
    expect((await post(call, submission({ names: ['bZoé/b'], tracks: ghost.tracks }))).json()).toEqual(ok);

    // rien de personnel sur le disque
    const files = readdirSync(join(config.dataDir, 'scores')).map((f) => readFileSync(join(config.dataDir, 'scores', f), 'utf8'));
    expect(files.join()).toContain('Zoé');
    expect(files.join()).not.toMatch(/127\.0\.0\.1|::1/);
  });

  it('ne classe pas le fantôme d’un autre, même maquillé', async () => {
    const { call } = await start();
    const { id } = (await post(call, submission())).json<ScoreAccepted>();
    const { tracks } = (await call(`/api/ghost/${id}`)).json<GhostData>();
    const raw = Array.from(decodeTrack(tracks[0]));
    const disguises = {
      'tel quel': raw,
      'avec un klaxon et des émotes': raw.map((b, i) => (i % 50 < 5 ? b | ((1 + (i % 7)) << 14) : b)),
      'avec une suite après l’arrivée': [...raw, ...raw.slice(0, 200)],
    };
    for (const [name, track] of Object.entries(disguises)) {
      const r = await post(call, submission({ names: ['Troll'], tracks: [encodeTrack(track)] }));
      expect([r.status, r.json()], name).toEqual([400, { error: 'invalid' }]);
    }
    expect((await call(board)).json<ScoreList>().entries.map((e) => e.names[0])).toEqual(['Zoé']);
  });

  it('un seul visiteur ne remplit pas un classement', async () => {
    let n = 0;
    // chaque envoi passe pour une partie différente, comme des clones retouchés d'une touche
    const verifier = Object.assign(new Verifier(), { verify: async () => ({ ok: true, ticks: 1000 - n, faults: 0, tracks: ['abc'], print: `partie ${n++}` }) });
    const { call } = await start({}, { verifier });
    const real = performance.now.bind(performance);
    let later = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => real() + later);
    const from = async (ip: string, name: string, level = good.level) => {
      later += 60_000; // le débit des envois n'est pas ce qu'on éprouve ici
      const hash = levelHash(LEVELS.find((l) => l.id === level)!);
      return (await post(call, submission({ level, hash, names: [name] }), { 'x-forwarded-for': ip })).status;
    };
    for (let i = 0; i < 12; i++) expect(await from('203.0.113.1', `Troll${i}`)).toBe(200);
    expect(await from('203.0.113.1', 'Troll12')).toBe(429);
    // améliorer sa propre ligne reste permis, comme en ouvrir une sur un autre niveau ou depuis une autre adresse
    expect(await from('203.0.113.1', 'Troll3')).toBe(200);
    expect(await from('203.0.113.1', 'Troll12', LEVELS.find((l) => l.kind === 'race' && l.id !== good.level)!.id)).toBe(200);
    expect(await from('203.0.113.2', 'Loïc')).toBe(200);
  });

  it('mesure une piste sans la décoder', () => {
    for (const r of [good, ...proofRuns]) for (const t of r.tracks) expect(trackTicks(t)).toBe(decodeTrack(t, 1e6).length);
    // une piste abîmée ou géante ne bloque rien et ne donne jamais NaN
    for (const t of ['A', '_____', '_'.repeat(1000), 'gICAgICAgAA', randomBytes(400_000).toString('base64url')]) expect(trackTicks(t) >= 0, t.slice(0, 20)).toBe(true);
  });

  it('compte le temps de jeu envoyé, pas seulement le nombre d’envois', async () => {
    const { call } = await start({}, { verifier: Object.assign(new Verifier(), { verify: async () => ({ ok: false, reason: 'not-finished' }) }) });
    // dix minutes sans bouger : sept caractères à envoyer, plusieurs secondes de calcul
    const idle = submission({ tracks: [encodeTrack(new Array(36_000).fill(mk(0)))] });
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await post(call, idle, { 'x-forwarded-for': '203.0.113.1' })).status);
    expect(codes).toEqual([422, 422, 422, 422, 422, 422, 429, 429]);
    expect((await post(call, idle, { 'x-forwarded-for': '203.0.113.2' })).status).toBe(422);
  });

  it('un pseudo piégé ne fige pas le serveur', async () => {
    const { call } = await start();
    // la remise en ordre des accents est quadratique : sans borne, ce corps coûte plusieurs secondes de calcul
    const trap = `a${'\u0301'.repeat(30_000)}${'\u0316'.repeat(30_000)}`;
    for (const level of [good.level, 'inconnu-1']) {
      const t0 = performance.now();
      const [r, health] = await Promise.all([post(call, submission({ level, names: [trap] })), call('/api/health')]);
      expect([r.status, health.status]).toEqual([400, 200]);
      expect(performance.now() - t0).toBeLessThan(1000);
    }
  });

  it('garde les scores après un redémarrage', async () => {
    const dataDir = mkdtempSync(join(tmp, 'data-'));
    const a = await start({ dataDir });
    const { id } = (await post(a.call, submission())).json<ScoreAccepted>();
    await a.app.close();
    const b = await start({ dataDir });
    expect((await b.call(board)).json<ScoreList>().entries[0].id).toBe(id);
    expect((await b.call(`/api/ghost/${id}`)).status).toBe(200);
  });

  it('accepte chaque preuve à jour du dépôt, en solo comme à deux', async () => {
    const { call } = await start();
    for (const [i, { level, hash, bikes, ticks, tracks }] of proofRuns.entries()) {
      const names = ['Ana', 'Bob'].slice(0, tracks.length);
      const r = await post(call, { level, hash, names, bikes, tracks }, { 'x-forwarded-for': `192.0.2.${i + 1}` });
      expect(r.status, `${level} ${bikes} ${r.text}`).toBe(200);
      expect(r.json<ScoreAccepted>().ticks, `${level} ${bikes}`).toBe(ticks);
    }
  });

  it('refuse proprement tout ce qui n’est pas une partie valable', async () => {
    const { call } = await start();
    const raw = Array.from(decodeTrack(good.tracks[0]));
    const half = encodeTrack(raw.slice(0, raw.length >> 1));
    // falsifiée : le pilote lâche les gaz au milieu, l'arrivée n'est jamais atteinte
    const forged = encodeTrack(raw.map((b, i) => (i > raw.length / 2 ? mk(0, 0, 1) : b)));
    const tooLong = encodeTrack(new Array(180 + 36_001).fill(mk(0)));
    const cases: [string, unknown, number, string][] = [
      ['piste tronquée', submission({ tracks: [half] }), 422, 'not-finished'],
      ['piste falsifiée', submission({ tracks: [forged] }), 422, 'not-finished'],
      ['piste illisible', submission({ tracks: ['AAAA'] }), 400, 'invalid'],
      ['caractères interdits', submission({ tracks: ['pas du base64 !'] }), 400, 'invalid'],
      ['piste vide', submission({ tracks: [''] }), 400, 'invalid'],
      ['plus de dix minutes', submission({ tracks: [tooLong] }), 400, 'invalid'],
      ['niveau inconnu', submission({ level: 'docks-99' }), 404, 'not-found'],
      ['niveau piégé', submission({ level: '__proto__' }), 404, 'not-found'],
      ['empreinte périmée', submission({ hash: 'ancienne' }), 409, 'outdated'],
      ['moto inconnue', { ...submission(), bikes: ['fusee'] }, 400, 'invalid'],
      ['course jouée à deux', submission({ names: ['A', 'B'], bikes: ['mistral', 'mistral'], tracks: [good.tracks[0], good.tracks[0]] }), 400, 'invalid'],
      ['trois joueurs', submission({ names: ['A', 'B', 'C'], bikes: ['puce', 'puce', 'puce'], tracks: ['a', 'b', 'c'] }), 400, 'invalid'],
      ['pseudo absent', submission({ names: [] }), 400, 'invalid'],
      ['JSON invalide', '{"level":', 400, 'invalid'],
      ['JSON inattendu', 'null', 400, 'invalid'],
      ['corps vide', '', 400, 'invalid'],
    ];
    for (const [i, [name, body, status, error]] of cases.entries()) {
      const r = await post(call, body, { 'x-forwarded-for': `192.0.2.${i}` });
      expect([r.status, r.json()], name).toEqual([status, { error }]);
    }
    expect((await call(board)).json<ScoreList>().entries).toEqual([]);
    // et le vérificateur est toujours en état de marche
    expect((await post(call, submission(), { 'x-forwarded-for': '192.0.2.200' })).status).toBe(200);
  });

  it('refuse un corps géant, annoncé ou non', async () => {
    const { call, port } = await start();
    const huge = 'x'.repeat(1500 * 1024);
    expect((await post(call, huge)).status).toBe(413);
    const status = await new Promise<number>((done, fail) => {
      const req = request({ host: '127.0.0.1', port, path: '/api/scores', method: 'POST', headers: { 'transfer-encoding': 'chunked' } }, (res) => {
        res.resume();
        done(res.statusCode!);
      });
      req.on('error', fail);
      for (let i = 0; i < 10; i++) req.write(huge.slice(0, 200 * 1024));
      req.end();
    });
    expect(status).toBe(413);
    expect((await call('/api/health')).status).toBe(200);
  });

  it('limite les envois par visiteur, sans gêner les autres', async () => {
    const { call } = await start();
    const from = (ip: string) => post(call, submission({ level: 'inconnu-1' }), { 'x-forwarded-for': ip });
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await from('203.0.113.1')).status);
    expect(codes.slice(0, 10)).toEqual(Array(10).fill(404));
    const last = await from('203.0.113.1');
    expect([last.status, last.json(), Number(last.headers['retry-after']) > 0]).toEqual([429, { error: 'rate-limited' }, true]);
    expect((await from('203.0.113.2')).status).toBe(404);
    // mentir dans X-Forwarded-For ne sert à rien : nginx ajoute la vraie adresse à la fin
    expect((await from('1.2.3.4, 203.0.113.1')).status).toBe(429);
  });

  it('refuse les envois lancés par un autre site', async () => {
    const { call } = await start({ allowedOrigins: ['https://ami.fr'] });
    const from = async (headers: Record<string, string>) => (await post(call, submission({ level: 'inconnu-1' }), headers)).status;
    expect(await from({ origin: 'https://pirate.fr' })).toBe(403);
    expect(await from({ origin: 'null' })).toBe(403);
    expect(await from({ origin: 'https://loicdelaunay.com', host: 'loicdelaunay.com' })).toBe(404);
    expect(await from({ origin: 'https://ami.fr' })).toBe(404);
    // nginx mal réglé (Host perdu) : le navigateur confirme lui-même que la page vient de chez nous
    expect(await from({ origin: 'https://loicdelaunay.com', 'sec-fetch-site': 'same-origin' })).toBe(404);
  });

  it('routes et méthodes inconnues', async () => {
    const { call } = await start();
    expect((await call('/moto-coop/api/health')).json()).toMatchObject({ ok: true, levels: LEVELS.length, rooms: 0 });
    expect((await call('/api/rien')).status).toBe(404);
    expect((await call('/api/scores?level=inconnu')).status).toBe(404);
    expect((await call(`${board}&mode=trio`)).status).toBe(400);
    expect((await call(`${board}&mode=duo`)).json<ScoreList>().entries).toEqual([]);
    expect((await call('/api/scores', { method: 'DELETE' })).status).toBe(405);
    for (const id of ['inexistant', 'a'.repeat(16), '..%2f..%2fsecret', '%2e%2e']) expect((await call(`/api/ghost/${id}`)).status, id).toBe(404);
  });
});

// ───────────────────────── vérificateur ─────────────────────────
describe('vérificateur', () => {
  const job = { level: good.level, bikes: good.bikes, tracks: good.tracks };
  it('une partie à la fois, file bornée', async () => {
    const v = new Verifier({ maxQueue: 2 });
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => v.verify(job)));
    expect(results.map((r) => (r.ok ? r.ticks : r.reason))).toEqual([good.ticks, good.ticks, good.ticks, 'busy', 'busy']);
    expect(v.load).toBe(0);
    await v.close();
  });
  it('sert d’abord qui a le moins demandé, et lui fait une place quand la file est pleine', async () => {
    const v = new Verifier({ maxQueue: 2 });
    const order: string[] = [];
    const ask = (name: string, cost: number) => v.verify(job, cost).then((r) => order.push(`${name} ${r.ok ? 'classé' : r.reason}`));
    await Promise.all([ask('en cours', 9), ask('gourmand', 9), ask('très gourmand', 12), ask('sobre', 1), ask('trop gourmand', 20)]);
    expect(order).toEqual(['très gourmand busy', 'trop gourmand busy', 'en cours classé', 'sobre classé', 'gourmand classé']);
    await v.close();
  });
  it('abandonne un calcul trop long et repart', async () => {
    const v = new Verifier({ budgetMs: 0 });
    const long = { ...job, tracks: [encodeTrack(new Array(30_000).fill(mk(0)))] };
    expect(await v.verify(long)).toEqual({ ok: false, reason: 'budget' });
    await v.close();
    expect(await v.verify(job)).toEqual({ ok: false, reason: 'busy' });
  });
  it('s’endort quand il n’a rien à faire et se réveille', async () => {
    const v = new Verifier({ idleMs: 20 });
    expect(await v.verify(job)).toMatchObject({ ok: true });
    await new Promise((r) => setTimeout(r, 120));
    expect(await v.verify(job)).toMatchObject({ ok: true, ticks: good.ticks });
    await v.close();
  });
});

// ───────────────────────── stockage ─────────────────────────
describe('stockage', () => {
  const run = (name: string, ticks: number, o: Partial<Run> = {}): Run => ({ names: [name], bikes: ['puce'], ticks, faults: 0, tracks: ['abc'], print: `${name} ${ticks}`, ...o });
  const open = async (dir = mkdtempSync(join(tmp, 'store-'))) => {
    const s = new ScoreStore(dir);
    await s.init();
    return { s, dir };
  };
  it('un seul meilleur temps par pseudo et moto', async () => {
    const { s, dir } = await open();
    const first = await s.add('l-1', 'h', run('Zoé', 500));
    expect(await s.add('l-1', 'h', run('ZOÉ', 600))).toEqual(first); // moins bon : rien ne change
    const best = await s.add('l-1', 'h', run('zoé', 400));
    expect(best).toMatchObject({ rank: 1 });
    expect(await s.add('l-1', 'h', run('Zoé', 450, { bikes: ['mule'] }))).toMatchObject({ rank: 2 });
    expect((await s.list('l-1', 'h')).map((e) => e.ticks)).toEqual([400, 450]);
    expect(await s.ghost(first.id)).toBeNull(); // le fantôme battu est supprimé
    expect(readdirSync(join(dir, 'ghosts'))).toHaveLength(2);
  });
  it('en équipe, l’ordre des joueurs ne crée pas de doublon', async () => {
    const { s } = await open();
    await s.add('l-2', 'h', run('', 900, { names: ['Ana', 'Bob'], bikes: ['puce', 'mule'] }));
    await s.add('l-2', 'h', run('', 800, { names: ['Bob', 'Ana'], bikes: ['mule', 'puce'] }));
    await s.add('l-2', 'h', run('', 850, { names: ['Ana', 'Bob'], bikes: ['mule', 'puce'] }));
    expect((await s.list('l-2', 'h')).map((e) => e.ticks)).toEqual([800, 850]);
  });
  it('garde 300 temps, en montre 50, et départage les égalités', async () => {
    const { s, dir } = await open();
    await Promise.all(Array.from({ length: 305 }, (_, i) => s.add('l-1', 'h', run(`P${i}`, 1000 + i))));
    expect(await s.list('l-1', 'h')).toHaveLength(50);
    expect(readdirSync(join(dir, 'ghosts'))).toHaveLength(300);
    expect(await s.add('l-1', 'h', run('Lent', 9999))).toEqual({ id: '', rank: 301 });
    expect(await s.add('l-1', 'h', run('Pareil', 1000))).toMatchObject({ rank: 2 });
    expect(await s.add('l-1', 'h', run('Maladroit', 1000, { faults: 2 }))).toMatchObject({ rank: 3 });
    expect(readdirSync(join(dir, 'ghosts'))).toHaveLength(300);
    expect(readdirSync(join(dir, 'scores'))).toEqual(['l-1.h.json']);
  });
  it('refuse une partie déjà classée sous un autre nom, même après un redémarrage', async () => {
    const { s, dir } = await open();
    const first = await s.add('l-1', 'h', run('Margot', 500, { print: 'x' }));
    expect(await s.add('l-1', 'h', run('Margot', 500, { print: 'x' }))).toEqual(first);
    const again = (await open(dir)).s;
    await expect(again.add('l-1', 'h', run('Troll', 500, { print: 'x' }))).rejects.toThrow('copy');
    // l'empreinte sert au serveur, elle n'est pas publiée
    expect(Object.keys((await again.list('l-1', 'h'))[0]).sort()).toEqual(['at', 'bikes', 'faults', 'id', 'names', 'ticks']);
  });
  it('suit les retouches faites à la main dans le fichier, jeu en marche', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { s, dir } = await open();
    const file = join(dir, 'scores/l-1.h.json');
    for (const [i, name] of ['Loïc', 'Insulte', 'Margot'].entries()) await s.add('l-1', 'h', run(name, 500 + i));
    const names = async () => (await s.list('l-1', 'h')).map((e) => e.names[0]);
    const board = JSON.parse(readFileSync(file, 'utf8'));
    board.entries.splice(1, 1);

    // fichier à moitié enregistré : on garde ce qu'on savait, sans toucher à ce que l'hébergeur écrit
    writeFileSync(file, JSON.stringify(board).slice(0, 80));
    expect(await names()).toEqual(['Loïc', 'Insulte', 'Margot']);
    expect([log.mock.calls.length, readdirSync(join(dir, 'scores'))]).toEqual([1, ['l-1.h.json']]);

    writeFileSync(file, JSON.stringify(board));
    expect(await names()).toEqual(['Loïc', 'Margot']);
    await s.add('l-1', 'h', run('Zoé', 600));
    expect(await names()).toEqual(['Loïc', 'Margot', 'Zoé']);
    expect(readFileSync(file, 'utf8')).not.toContain('Insulte');
    rmSync(file);
    expect(await names()).toEqual([]);
  });
  it('survit à un fichier corrompu et le met de côté', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { s, dir } = await open();
    await s.add('l-1', 'h', run('Zoé', 500));
    writeFileSync(join(dir, 'scores/l-1.h.json'), '{"entries":[{"id":');
    const again = (await open(dir)).s;
    expect(await again.list('l-1', 'h')).toEqual([]);
    expect(await again.add('l-1', 'h', run('Max', 700))).toMatchObject({ rank: 1 });
    expect(readdirSync(join(dir, 'scores')).some((f) => f.includes('.abime-'))).toBe(true);
    // une seule ligne abîmée ne coûte que cette ligne
    const file = JSON.parse(readFileSync(join(dir, 'scores/l-1.h.json'), 'utf8'));
    file.entries.push({ id: '../../x', ticks: 1 }, null);
    writeFileSync(join(dir, 'scores/l-1.h.json'), JSON.stringify(file));
    expect((await (await open(dir)).s.list('l-1', 'h')).map((e) => e.names[0])).toEqual(['Max']);
  });
  it('sépare les versions d’un même niveau', async () => {
    const { s } = await open();
    await s.add('l-1', 'v1', run('Zoé', 500));
    expect(await s.list('l-1', 'v2')).toEqual([]);
    expect(await s.list('l-1', 'v1')).toHaveLength(1);
  });
});
