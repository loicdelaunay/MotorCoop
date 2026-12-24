/**
 * Le serveur tel qu'il est déployé : construit par esbuild, copié ailleurs avec « ws » pour seule
 * dépendance, lancé comme processus, puis placé derrière nginx avec le fichier du dépôt.
 * Le vrai nginx est utilisé s'il est installé (ou indiqué par NGINX_BIN), sinon un proxy Node l'imite.
 */
import { fork, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { connect, createServer as createTcp, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { gameVersion } from '../src/shared/net/protocol';
import { soloProof } from './server-proofs';

const tmp = mkdtempSync(join(tmpdir(), 'motorcoop-deploy-'));
const app = join(tmp, 'motorcoop');
const good = await soloProof();
const submission = JSON.stringify({ level: good.level, hash: good.hash, names: ['Zoé'], bikes: good.bikes, tracks: good.tracks });

beforeAll(() => {
  mkdirSync(join(app, 'dist/client/assets'), { recursive: true });
  writeFileSync(join(app, 'dist/client/index.html'), `<!doctype html><title>MotorCoop</title>${'<p>quai</p>'.repeat(300)}`);
  writeFileSync(join(app, 'dist/client/assets/index-AbCd1234.js'), 'let a=1;'.repeat(500));
  const b = spawnSync(process.execPath, ['tools/build-server.mjs', '--out', join(app, 'dist/server'), '--client', join(app, 'dist/client')], { encoding: 'utf8' });
  if (b.status !== 0) throw new Error(b.stderr);
  cpSync('package.json', join(app, 'package.json'));
  cpSync('node_modules/ws', join(app, 'node_modules/ws'), { recursive: true });
}, 60_000);

const children: ChildProcess[] = [];
const servers: Server[] = [];
afterEach(async () => {
  // SIGTERM et non SIGKILL : nginx doit pouvoir arrêter ses propres processus avant de partir
  await Promise.all(
    children.splice(0).map(async (c) => {
      if (c.exitCode !== null || c.signalCode !== null) return;
      const gone = new Promise((done) => c.once('exit', done));
      const force = setTimeout(() => c.kill('SIGKILL'), 4_000);
      c.kill('SIGTERM');
      await gone;
      clearTimeout(force);
    }),
  );
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const s = createTcp().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => done(port));
    });
  });

interface Running {
  child: ChildProcess;
  port: number;
  log: () => string;
  exited: Promise<number | null>;
}
async function launch(env: Record<string, string> = {}): Promise<Running> {
  const port = Number(env.PORT ?? (await freePort()));
  const child = spawn(process.execPath, [join(app, 'dist/server/index.js')], {
    // ni le dossier courant ni les modules du dépôt ne doivent servir
    cwd: tmpdir(),
    env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: join(tmp, `data-${port}`), ...env },
  });
  children.push(child);
  let out = '';
  child.stdout!.on('data', (d) => (out += d));
  child.stderr!.on('data', (d) => (out += d));
  const exited = new Promise<number | null>((done) => child.once('exit', done));
  await Promise.race([
    exited,
    new Promise<void>((done) => {
      const t = setInterval(() => {
        if (!out.includes('écoute sur')) return;
        clearInterval(t);
        done();
      }, 20);
      void exited.then(() => clearInterval(t));
    }),
  ]);
  return { child, port, log: () => out, exited };
}

describe('serveur construit', () => {
  it('tourne ailleurs avec dist, package.json et ws, puis s’arrête proprement', async () => {
    expect(readdirSync(join(app, 'node_modules'))).toEqual(['ws']);
    expect(existsSync(join(app, 'dist/client/index.html.br')) && existsSync(join(app, 'dist/client/index.html.gz'))).toBe(true);
    const s = await launch();
    const base = `http://127.0.0.1:${s.port}/moto-coop`;
    const page = await fetch(`${base}/`, { headers: { 'accept-encoding': 'br' } });
    expect([page.status, page.headers.get('content-encoding')]).toEqual([200, 'br']);
    expect(await page.text()).toContain('MotorCoop');
    const score = await fetch(`${base}/api/scores`, { method: 'POST', body: submission });
    expect(await score.json()).toMatchObject({ rank: 1, ticks: good.ticks });

    // un joueur connecté n'empêche pas l'arrêt : il est prévenu et la connexion fermée
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/moto-coop/ws`);
    await new Promise((done) => ws.once('open', done));
    const closed = new Promise((done) => ws.once('close', done));
    const t0 = performance.now();
    s.child.kill('SIGTERM');
    expect(await s.exited).toBe(0);
    expect(performance.now() - t0).toBeLessThan(3000);
    await closed;
    // journal sobre : une ligne au démarrage, une à l'arrêt
    expect(s.log().trim().split('\n')).toHaveLength(2);
  });

  it('explique pourquoi il ne démarre pas', async () => {
    const s = await launch();
    const twin = await launch({ PORT: String(s.port) });
    expect(await twin.exited).toBe(1);
    expect(twin.log()).toContain(`le port ${s.port} est déjà pris`);
    const wrong = await launch({ PORT: '99999' });
    expect(await wrong.exited).toBe(1);
    expect(wrong.log()).toContain('PORT doit être un entier');
    // un fichier à la place du dossier : même root ne peut pas écrire là
    const blocked = await launch({ DATA_DIR: join(app, 'package.json', 'data') });
    expect(await blocked.exited).toBe(1);
    expect(blocked.log()).toContain('DATA_DIR');
  });

  it('démarre et s’arrête comme pm2 le demande', async () => {
    cpSync('deploy', join(app, 'deploy'), { recursive: true });
    // les réglages sont à côté du jeu : l'archive de la version suivante ne peut pas les écraser
    mkdirSync(join(tmp, 'motorcoop-data'));
    writeFileSync(join(tmp, 'motorcoop-data/motorcoop.env'), '# mes réglages\nTRUST_PROXY=2\n  STUN_URLS = "stun:stun.exemple.fr:3478"\nPORT=9000\n\n');
    const { apps } = createRequire(import.meta.url)(join(app, 'deploy/ecosystem.config.cjs')) as { apps: [{ cwd: string; script: string; env: Record<string, string> }] };
    const { cwd, script, env } = apps[0];
    expect(env).toMatchObject({ PORT: '9000', TRUST_PROXY: '2', STUN_URLS: 'stun:stun.exemple.fr:3478', HOST: '127.0.0.1' });
    const child = fork(join(cwd, script), { cwd, env: { ...env, PORT: String(await freePort()) }, silent: true });
    children.push(child);
    expect(await new Promise((done) => child.once('message', done))).toBe('ready');
    // les données sont à côté du jeu : remplacer le dossier du jeu ne les efface pas
    expect(readdirSync(join(tmp, 'motorcoop-data')).sort()).toEqual(['ghosts', 'motorcoop.env', 'scores']);
    child.kill('SIGINT');
    expect(await new Promise((done) => child.once('exit', done))).toBe(0);
  });

  it('encaisse des connexions cassées sans tomber', async () => {
    const s = await launch();
    const garbage = [
      'n’importe quoi\r\n\r\n',
      'GET / HTTP/1.1\r\n\r\n',
      'GET /ws HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
      'GET /ws HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n\xff\xff\xff\xff\xff\xff',
      'POST /api/scores HTTP/1.1\r\nHost: a\r\nContent-Length: 5000\r\n\r\n{"lev',
      'POST /api/scores HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\nZZZ\r\n',
    ];
    for (const g of garbage)
      for (const cut of ['end', 'destroy'] as const)
        await new Promise<void>((done) => {
          const c = connect(s.port, '127.0.0.1', () => {
            c.write(Buffer.from(g, 'latin1'));
            setTimeout(() => c[cut](), 15);
          });
          c.on('error', () => undefined);
          c.on('close', () => done());
          c.resume();
          setTimeout(() => c.destroy(), 300);
        });
    expect((await fetch(`http://127.0.0.1:${s.port}/api/health`)).status).toBe(200);
    expect(s.child.exitCode).toBeNull();
    expect(s.log()).not.toMatch(/non gérée|rejetée/);
  });
});

// ───────────────────────── derrière nginx ─────────────────────────
const nginx = process.env.NGINX_BIN ?? ['/usr/sbin/nginx', '/usr/bin/nginx', '/usr/local/sbin/nginx'].find((p) => existsSync(p));
/** Configuration livrée, avec les ports du test ; strip = variante où nginx retire le préfixe. */
const siteConf = (backend: number, strip: boolean): string =>
  readFileSync('deploy/nginx-moto-coop.conf', 'utf8')
    .replaceAll('proxy_pass http://127.0.0.1:8787;', `proxy_pass http://127.0.0.1:${backend}${strip ? '/' : ''};`)
    // comme le fichier le demande quand le site ne répond pas en 443
    .replaceAll('Host $host;', 'Host $host:$server_port;')
    // « location = /moto-coop/ws » avec une barre donnerait « / » : dans cette variante on nomme la cible
    .replace(`proxy_pass http://127.0.0.1:${backend}/;\n    proxy_http_version 1.1;\n    proxy_set_header Upgrade`, `proxy_pass http://127.0.0.1:${backend}/ws;\n    proxy_http_version 1.1;\n    proxy_set_header Upgrade`);

async function realNginx(bin: string, backend: number, strip: boolean): Promise<number> {
  const port = await freePort();
  const dir = mkdtempSync(join(tmp, 'nginx-'));
  writeFileSync(join(dir, 'site.conf'), siteConf(backend, strip));
  // le bloc server imite un site existant qui pose ses propres règles, plus strictes que celles du jeu
  writeFileSync(
    join(dir, 'nginx.conf'),
    `daemon off; worker_processes 1; pid ${dir}/pid; error_log stderr warn; ${process.getuid?.() === 0 ? 'user root;' : ''}
events { worker_connections 64; }
http {
  access_log off; gzip on; gzip_types *;
  client_body_temp_path ${dir}/b; proxy_temp_path ${dir}/p; fastcgi_temp_path ${dir}/f; uwsgi_temp_path ${dir}/u; scgi_temp_path ${dir}/s;
  server {
    listen 127.0.0.1:${port}; server_name moto.test;
    add_header Content-Security-Policy "default-src 'none'";
    location / { return 200 "autre application"; }
    location ~* \\.(js|css|mp3|webp)$ { return 418; }
    include ${dir}/site.conf;
  }
}`,
  );
  const child = spawn(bin, ['-p', dir, '-c', join(dir, 'nginx.conf')]);
  children.push(child);
  let err = '';
  child.stderr!.on('data', (d) => (err += d));
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`nginx refuse la configuration : ${err}`);
    if (await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false)) return port;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('nginx ne répond pas');
}

/** Même comportement que les trois « location » du fichier, pour les machines sans nginx. */
async function fakeNginx(backend: number, strip: boolean): Promise<number> {
  const target = (url: string) => (strip ? url.replace(/^\/moto-coop\//, '/') : url);
  const forward = (h: Record<string, unknown>) => ({ ...h, 'x-forwarded-for': [h['x-forwarded-for'], '127.0.0.1'].filter(Boolean).join(', ') }) as Record<string, string>;
  const s = createServer((req, res) => {
    const url = req.url!;
    if (/^\/moto-coop(\?|$)/.test(url)) return void res.writeHead(301, { location: url.replace('/moto-coop', '/moto-coop/') }).end();
    if (!url.startsWith('/moto-coop/')) return void res.end('autre application');
    const up = request({ host: '127.0.0.1', port: backend, path: target(url), method: req.method, headers: forward(req.headers) }, (r) => {
      res.writeHead(r.statusCode!, r.headers);
      r.pipe(res);
    });
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  s.on('upgrade', (req, socket, head) => {
    const up = connect(backend, '127.0.0.1', () => {
      const headers = Object.entries(forward(req.headers)).map(([k, v]) => `${k}: ${v}`);
      up.write(`GET ${target(req.url!)} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    for (const x of [up, socket]) x.on('error', () => (up.destroy(), socket.destroy()));
  });
  servers.push(s);
  await new Promise<void>((done) => s.listen(0, '127.0.0.1', done));
  return (s.address() as AddressInfo).port;
}

const rawGet = (port: number, text: string): Promise<string> =>
  new Promise((done, fail) => {
    let out = '';
    const c = connect(port, '127.0.0.1', () => c.write(text));
    c.on('data', (d) => (out += d));
    c.on('error', fail);
    c.on('close', () => done(out));
  });

/** Ouvre un salon ou le rejoint, et rend le premier message du serveur. */
const room = (port: number, hello: object, origin?: string): Promise<{ ws: WebSocket; first: { t: string; code: string; me: number } }> =>
  new Promise((done, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/moto-coop/ws`, { origin });
    ws.once('open', () => ws.send(JSON.stringify(hello)));
    ws.once('message', (m) => done({ ws, first: JSON.parse(String(m)) }));
    ws.once('error', fail);
  });

describe(`derrière ${nginx ? 'nginx' : 'un proxy qui imite nginx'}`, () => {
  for (const strip of [false, true])
    it(strip ? 'préfixe retiré par le proxy' : 'préfixe transmis (fichier livré)', async () => {
      const s = await launch();
      const port = nginx ? await realNginx(resolve(nginx), s.port, strip) : await fakeNginx(s.port, strip);
      const site = `http://127.0.0.1:${port}`;

      expect(await (await fetch(`${site}/`)).text()).toBe('autre application');
      // en HTTP/3 nginx ne connaît pas d'en-tête Host, comme ici en HTTP/1.0 : le jeu doit répondre quand même
      if (nginx) expect(await rawGet(port, 'GET /moto-coop/ HTTP/1.0\r\n\r\n')).toMatch(/^HTTP\/1\.1 200 OK[^]*wss:\/\/moto\.test:/);
      const bare = await fetch(`${site}/moto-coop?salon=BCDF`, { redirect: 'manual' });
      expect(bare.status).toBe(301);
      expect(new URL(bare.headers.get('location')!, site).href).toBe(`${site}/moto-coop/?salon=BCDF`);

      const page = await fetch(`${site}/moto-coop/`, { headers: { 'accept-encoding': 'br' } });
      expect([page.status, page.headers.get('content-encoding')]).toEqual([200, 'br']);
      // une seule politique : celle du jeu, pas celle du reste du site
      expect(page.headers.get('content-security-policy')).toMatch(/^default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:;[^,]*$/);
      expect(page.headers.get('content-security-policy')).toContain(`ws://127.0.0.1:${port}`);
      const js = await fetch(`${site}/moto-coop/assets/index-AbCd1234.js`);
      expect([js.status, js.headers.get('cache-control')]).toEqual([200, 'public, max-age=31536000, immutable']);
      const again = await fetch(`${site}/moto-coop/assets/index-AbCd1234.js`, { headers: { 'if-none-match': js.headers.get('etag')! } });
      expect(again.status).toBe(304);
      const part = await fetch(`${site}/moto-coop/assets/index-AbCd1234.js`, { headers: { range: 'bytes=0-6' } });
      expect([part.status, await part.text()]).toEqual([206, 'let a=1']);

      const sent = await fetch(`${site}/moto-coop/api/scores`, { method: 'POST', body: submission, headers: { origin: site } });
      expect([sent.status, await sent.json()]).toMatchObject([200, { rank: 1, ticks: good.ticks }]);
      expect((await fetch(`${site}/moto-coop/api/scores`, { method: 'POST', body: submission, headers: { origin: 'https://pirate.fr' } })).status).toBe(403);

      const host = await room(port, { t: 'create', v: gameVersion() }, site);
      expect(host.first).toMatchObject({ t: 'room', me: 0 });
      const guest = await room(port, { t: 'join', v: gameVersion(), code: host.first.code }, site);
      expect(guest.first).toMatchObject({ t: 'room', me: 1, code: host.first.code });
      expect(await (await fetch(`${site}/moto-coop/api/health`)).json()).toMatchObject({ rooms: 1, clients: 2 });
      await expect(room(port, { t: 'create', v: gameVersion() }, 'https://pirate.fr')).rejects.toThrow('403');
      host.ws.close();
      guest.ws.close();
    });
});
