/**
 * L'installateur deploy/setup.sh. D'abord le choix du bloc nginx, sur des configurations écrites à la
 * main ; puis le vrai script, de l'installation à la désinstallation, dans un dossier temporaire :
 * vrai bash, vrai nginx (installé, ou indiqué par NGINX_BIN), faux systemctl, et un petit serveur local
 * à la place de GitHub et de nodejs.org. Rien n'est téléchargé, la construction est imitée.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createTcp, type AddressInfo, type Server as TcpServer } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error module en JavaScript simple : il tourne sur le serveur sans construction
import * as site from '../deploy/nginx-site.mjs';

// ───────────────────────── choix du bloc server ─────────────────────────
const SNIPPET = '/etc/nginx/snippets/moto-coop.conf';
/** Imite « nginx -T » : la configuration principale, puis les fichiers inclus. */
const dump = (http: string, files: Record<string, string> = {}): Map<string, string> =>
  site.splitDump(
    Object.entries({ '/etc/nginx/nginx.conf': `events {}\nhttp {\n${http}\n}\n`, ...files })
      .map(([path, text]) => `# configuration file ${path}:\n${text}\n`)
      .join(''),
  );
const find = (files: Map<string, string>, domain = 'moto.test'): string => {
  const { verdict, servers } = site.findSite(files, { domain, snippet: SNIPPET }) as { verdict: string; servers: { file: string; line: number }[] };
  return [verdict, ...servers.map((s) => `${s.file.replace('/etc/nginx/', '')}:${s.line}`)].join(' ');
};

describe('choix du bloc nginx', () => {
  it('trouve le bloc HTTPS du domaine parmi les autres', () => {
    const certbot = `# un café { non fermé
server { server_name www.moto.test; listen 443 ssl; return 301 https://moto.test$request_uri; }
server {
  server_name moto.test; # managed by Certbot }
  set $x "a;}\\"b"; location ~ "^/\\d{2}$" { return 404; }
  location / { proxy_pass http://127.0.0.1:3000; }
  if ($host = \${bad}) { return 301 /; }
  listen [::]:443 ssl ipv6only=on; listen 443 ssl;
}
server { listen 80; server_name moto.test www.moto.test; return 301 https://$host$request_uri; }`;
    const files = dump('include /etc/nginx/conf.d/*.conf; include sites-enabled/*;', {
      '/etc/nginx/conf.d/autre.conf': 'server { listen 443 ssl default_server; server_name autre.test; }',
      '/etc/nginx/sites-enabled/moto': certbot,
    });
    expect(find(files)).toBe('ok sites-enabled/moto:3');
    expect(find(files, 'autre.test')).toBe('ok conf.d/autre.conf:1');
    expect(find(files, 'www.moto.test')).toBe('redirect sites-enabled/moto:2');
    expect(find(files, 'inconnu.test')).toBe('none conf.d/autre.conf:1 sites-enabled/moto:2 sites-enabled/moto:3');
  });

  it('suit l’ordre de nginx pour les noms, et lit listen dans un fichier inclus', () => {
    const files = dump('server { listen 443 ssl; server_name *.moto.test; }\nserver { include snippets/ssl.conf; server_name .moto.test; }\nserver { listen 443; server_name ~^m(?P<a>.*)$; }', {
      '/etc/nginx/snippets/ssl.conf': 'listen 10.0.0.1:443 ssl;',
    });
    expect(find(files)).toBe('ok nginx.conf:4');
    expect(find(files, 'a.b.moto.test')).toBe('ambiguous nginx.conf:3 nginx.conf:4');
    expect(find(files, 'mer.test')).toBe('ok nginx.conf:5');
  });

  it('accepte un bloc HTTPS unique et sans nom, jamais celui d’un autre domaine ni un bloc stream', () => {
    expect(find(dump('server { listen 443 ssl; server_name _; }'))).toBe('ok nginx.conf:3');
    expect(find(dump('server { listen 443 ssl; server_name autre.test; }'))).toBe('none nginx.conf:3');
    expect(find(dump('server { listen 8443 ssl; server_name moto.test; }\nserver { listen 10.0.0.443; server_name moto.test; }'))).toBe('none');
    const stream = dump('server { listen 80; }', {});
    stream.set('/etc/nginx/nginx.conf', `stream { server { listen 443; server_name moto.test; } }\n${stream.get('/etc/nginx/nginx.conf')}`);
    expect(find(stream)).toBe('none');
  });

  it('signale les doublons, et reconnaît un include déjà là, même écrit à la main', () => {
    const two = 'server { listen 10.0.0.1:443 ssl; server_name moto.test; }\nserver { listen 10.0.0.2:443 ssl; server_name moto.test;';
    expect(find(dump(`${two} }`))).toBe('ambiguous nginx.conf:3 nginx.conf:4');
    for (const line of [`include ${SNIPPET};`, 'include snippets/moto-coop.conf;', 'include "snippets/*.conf";']) expect(find(dump(`${two} ${line} }`))).toMatch(/^present/);
    expect(find(dump(`${two} # include ${SNIPPET};\n}`))).toMatch(/^ambiguous/);
  });

  it('ajoute une ligne et ne touche à rien d’autre', () => {
    const add = (text: string) => site.addInclude(text, text.lastIndexOf('}'), SNIPPET) as string;
    const line = `include ${SNIPPET}; ${site.MARK}`;
    expect(add('server {\n  listen 443;\n}\n# fin')).toBe(`server {\n  listen 443;\n    ${line}\n}\n# fin`);
    expect(add('\tserver {\r\n\t}\r\n')).toBe(`\tserver {\r\n\t    ${line}\r\n\t}\r\n`);
    expect(add('server { listen 443; }')).toBe(`server { listen 443; \n    ${line}\n}`);
  });
});

// ───────────────────────── le script, de bout en bout ─────────────────────────
const nginx = process.env.NGINX_BIN ?? ['/usr/sbin/nginx', '/usr/bin/nginx', '/usr/local/sbin/nginx'].find((p) => existsSync(p));
const has = (tool: string) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0;
const tools = ['bash', 'curl', 'tar', 'gzip', 'awk', 'openssl', 'flock', 'setpriv', 'useradd', 'realpath'];
const arch = ({ x64: 'x64', arm64: 'arm64' } as Record<string, string>)[process.arch];
const ready = process.platform === 'linux' && !!nginx && !!arch && tools.every(has);

const root = mkdtempSync(join(tmpdir(), 'motorcoop-setup-'));
const at = (path: string) => join(root, path);
const read = (path: string) => readFileSync(at(path), 'utf8');
const put = (path: string, text: string, mode = 0o644) => {
  mkdirSync(join(at(path), '..'), { recursive: true });
  writeFileSync(at(path), text);
  chmodSync(at(path), mode);
};
const conf = (key: string) => new RegExp(`^${key}=(.*)$`, 'm').exec(read('opt/motorcoop/install.conf'))?.[1];
const listen = (server: Server | TcpServer, port = 0): Promise<number> =>
  new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => done((server.address() as AddressInfo).port));
  });

/** Ce que « node tools/build-server.mjs » produit ici : un serveur minuscule, qui annonce sa version. */
const game = (version: string) => `import { createServer } from 'node:http';
if (${JSON.stringify(version)} === 'cassée') { console.error('version cassée'); process.exit(1); }
const { PORT, HOST, DATA_DIR, BASE_PATH } = process.env;
const s = createServer((q, r) => q.url === BASE_PATH + '/' ? r.end('<title>MotorCoop</title>') : q.url === BASE_PATH + '/api/health' ? r.end(JSON.stringify({ ok: true, version: ${JSON.stringify(version)}, DATA_DIR })) : r.writeHead(404).end());
s.on('upgrade', (q, socket) => socket.end('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n\\r\\n'));
s.listen(PORT, HOST);`;

/** Lit le fichier du service et le lance comme le ferait systemd, en arrière-plan. */
const SYSTEMCTL = `#!/bin/bash
unit=$FAKE/etc/systemd/system/motorcoop.service pid=$(cat "$FAKE/pid" 2>/dev/null)
alive() { [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; }
stop() { ! alive || { kill "$pid"; while alive; do sleep 0.05; done; }; rm -f "$FAKE/pid"; }
case "$1" in
  is-active) if alive; then echo active; else echo failed; exit 3; fi ;;
  show) if alive; then echo 0; else echo 3; fi ;;
  enable) touch "$FAKE/enabled" ;;
  disable) rm -f "$FAKE/enabled"; stop ;;
  restart)
    stop
    mapfile -t vars < <(sed -n 's/^Environment=//p' "$unit")
    mkdir -p "$FAKE/var/lib/motorcoop"
    cd "$(sed -n 's/^WorkingDirectory=//p' "$unit")" || exit 1
    read -ra run < <(sed -n 's/^ExecStart=//p' "$unit")
    env -i "\${vars[@]}" setsid "\${run[@]}" >"$FAKE/journal" 2>&1 </dev/null 9>&- &
    echo $! >"$FAKE/pid" ;;
esac
`;

/** Archive des sources telle que GitHub la sert, avec le commit dans son en-tête. */
function publish(version: string): string {
  const sha = createHash('sha1').update(version).digest('hex');
  const top = `src-${sha.slice(0, 7)}/MotorCoop-x`;
  cpSync('deploy', at(`${top}/deploy`), { recursive: true });
  put(`${top}/package.json`, JSON.stringify({ version: sha.slice(0, 8) }));
  put(`${top}/package-lock.json`, '{}');
  put(
    `${top}/tools/build-server.mjs`,
    `import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('dist/server', { recursive: true }); writeFileSync('dist/server/package.json', '{"type":"module"}'); writeFileSync('dist/server/verify-worker.js', '');
writeFileSync('dist/server/index.js', ${JSON.stringify(game(version))});`,
  );
  const tar = spawnSync('tar', ['--format=posix', `--pax-option=comment=${sha}`, '-czf', at('mirror/src.tar.gz'), '-C', at(`src-${sha.slice(0, 7)}`), 'MotorCoop-x'], { encoding: 'utf8' });
  if (tar.status !== 0) throw new Error(tar.stderr);
  return sha.slice(0, 7);
}

const closers: (() => void)[] = [];
let mirror = 0;
let https = 0;
let web: ChildProcess;

/** Lance setup.sh comme « curl … | bash », sans bloquer les serveurs du test. */
function setup(args: string[] = [], env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  const child = spawn('bash', ['-s', '--', ...args], {
    env: {
      PATH: `${at('bin')}:${process.env.PATH}`,
      FAKE: root,
      CURL_CA_BUNDLE: at('cert.pem'),
      MOTORCOOP_DOMAIN: 'moto.test',
      MOTORCOOP_TEST_ROOT: root,
      MOTORCOOP_TEST_MIRROR: `http://127.0.0.1:${mirror}`,
      MOTORCOOP_TEST_USER: userInfo().username,
      MOTORCOOP_TEST_HTTPS_PORT: String(https),
      ...env,
    },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  child.stdin.end(readFileSync('deploy/setup.sh'));
  return new Promise((done) => child.on('close', (code) => done({ code, out })));
}

const siteFile = 'etc/nginx/sites-available/moto';
const tls = () => `listen 127.0.0.1:${https} ssl; ssl_certificate ${at('cert.pem')}; ssl_certificate_key ${at('key.pem')};`;
const original = () => `# café
server { ${tls()} server_name www.moto.test; return 301 https://moto.test$request_uri; }
server {
    ${tls()}
    server_name moto.test;
    location / { return 200 "autre application"; }
}
server { ${tls()} server_name autre.test; location / { return 200 "autre site"; } }
`;
async function reload(text: string): Promise<void> {
  put(siteFile, text);
  web.kill('SIGHUP');
  await new Promise((r) => setTimeout(r, 300));
}
const health = async () => (await fetch(`http://127.0.0.1:${conf('PORT')}/moto-coop/api/health`)).json() as Promise<{ version: string; DATA_DIR: string }>;
const releases = () => readdirSync(at('opt/motorcoop/releases')).map((r) => r.slice(-7));
const pid = () => read('pid').trim();

describe.skipIf(!ready)('setup.sh', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    for (const d of ['run/systemd/system', 'etc/systemd/system', 'etc/nginx/sites-enabled', 'mirror', 'logs']) mkdirSync(at(d), { recursive: true });
    put('bin/systemctl', SYSTEMCTL, 0o755);
    put('bin/journalctl', '#!/bin/sh\ncat "$FAKE/journal"\n', 0o755);

    // un « Node » de nodejs.org : le vrai, plus un npm qui imite l'installation des dépendances
    const name = `node-v24.99.0-linux-${arch}`;
    put(`dist/${name}/bin/node`, `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, 0o755);
    put(
      `dist/${name}/bin/npm`,
      `#!/bin/sh\n[ "$1" = ci ] || exit 9\nmkdir -p node_modules/ws node_modules/vite/bin && echo '{}' > node_modules/ws/package.json
cat > node_modules/vite/bin/vite.js <<'FIN'
const fs = require('fs'), { version } = JSON.parse(fs.readFileSync('package.json'));
fs.mkdirSync('dist/client/assets', { recursive: true }); fs.writeFileSync('dist/client/index.html', 'MotorCoop');
for (const f of ['net-' + version + '.js', 'net-' + version + '.js.br', 'vendor-commun00.js', 'manifest.json']) fs.writeFileSync('dist/client/assets/' + f, version);
FIN\n`,
      0o755,
    );
    const archive = `${name}.tar.${has('xz') ? 'xz' : 'gz'}`;
    spawnSync('tar', ['-caf', at(`mirror/${archive}`), '-C', at('dist'), name]);
    const sums = `${createHash('sha256').update(readFileSync(at(`mirror/${archive}`))).digest('hex')}  ${archive}\n`;
    writeFileSync(at('mirror/SHASUMS256.txt'), sums);
    const files = createServer((req, res) => {
      const file = at(`mirror/${req.url!.includes('/tar.gz/') ? 'src.tar.gz' : req.url!.split('/').pop()}`);
      if (existsSync(file)) res.end(readFileSync(file));
      else res.writeHead(404).end();
    });
    mirror = await listen(files);
    closers.push(() => files.close());

    const probe = createTcp();
    https = await listen(probe);
    await new Promise((done) => probe.close(done));
    spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=moto.test', '-addext', 'subjectAltName=DNS:moto.test,DNS:autre.test', '-keyout', at('key.pem'), '-out', at('cert.pem')]);
    put(siteFile, original());
    symlinkSync(at(siteFile), at('etc/nginx/sites-enabled/moto'));
    const tmp = ['client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi'].map((t) => `${t}_temp_path ${at(`logs/${t}`)};`).join(' ');
    put('etc/nginx/nginx.conf', `${process.getuid?.() === 0 ? 'user root;' : ''} worker_processes 1; pid ${at('logs/pid')}; error_log ${at('logs/error')};\nevents { worker_connections 64; }\nhttp { access_log off; ${tmp} include sites-enabled/*; }\n`);
    web = spawn(nginx!, ['-c', at('etc/nginx/nginx.conf'), '-g', 'daemon off;'], { stdio: 'ignore' });
    closers.push(() => web.kill('SIGTERM'));
    for (let i = 0; i < 100 && !existsSync(at('logs/pid')); i++) await new Promise((r) => setTimeout(r, 30));
  });
  afterAll(() => {
    if (existsSync(at('pid'))) spawnSync('kill', [pid()]);
    for (const close of closers) close();
  });

  it('installe le jeu à côté des autres sites, sur le premier port libre', async () => {
    const other = createTcp();
    // si 8787 est déjà pris sur cette machine, le cas est couvert tout pareil
    await listen(other, 8787).catch(() => 0);
    const v1 = publish('un');
    const { code, out } = await setup();
    other.close();
    expect(out).toContain('MotorCoop est en ligne : https://moto.test/moto-coop');
    expect(code).toBe(0);
    expect(Number(conf('PORT'))).toBeGreaterThan(8787);
    expect(out).toContain('Le port 8787 est pris');
    expect(await health()).toEqual({ ok: true, version: 'un', DATA_DIR: at('var/lib/motorcoop') });

    const line = `    include ${at('etc/nginx/snippets/moto-coop.conf')}; ${site.MARK}\n`;
    const [before, after] = original().split(/(?<="autre application"; }\n)/);
    expect(read(siteFile)).toBe(before + line + after);
    expect(readFileSync(join(at('opt/motorcoop/backups'), readdirSync(at('opt/motorcoop/backups'))[0]), 'utf8')).toBe(original());
    expect(readlinkSync(at('etc/nginx/sites-enabled/moto'))).toBe(at(siteFile));
    expect(read('etc/nginx/snippets/moto-coop.conf').match(/proxy_pass http:\/\/127\.0\.0\.1:\d+;/g)).toEqual(Array(2).fill(`proxy_pass http://127.0.0.1:${conf('PORT')};`));

    // livré : de quoi tourner et désinstaller, et le Node réservé au jeu ; plus rien de la construction
    expect(releases()).toEqual([v1]);
    expect(readdirSync(at('opt/motorcoop/current')).sort()).toEqual(['REVISION', 'deploy', 'dist', 'node', 'node_modules', 'package.json']);
    expect(readdirSync(at('opt/motorcoop')).filter((f) => f.startsWith('tmp.'))).toEqual([]);
    expect(existsSync(at('enabled'))).toBe(true);
  });

  it('ne change rien quand tout est à jour', async () => {
    const files = [siteFile, 'etc/nginx/snippets/moto-coop.conf', 'etc/systemd/system/motorcoop.service'];
    const state = () => [pid(), readlinkSync(at('opt/motorcoop/current')), ...files.map((f) => statSync(at(f)).mtimeMs), readdirSync(at('opt/motorcoop/backups')).length];
    const before = state();
    // le domaine est retenu : la commande de mise à jour n'a pas besoin de le répéter
    const { code, out } = await setup([], { MOTORCOOP_DOMAIN: '' });
    expect(out).toContain("il n'est pas redémarré");
    expect([code, state()]).toEqual([0, before]);
  });

  it('met à jour, garde les données et les deux versions précédentes', async () => {
    writeFileSync(at('var/lib/motorcoop/temoin'), 'classement');
    const kept = ['deux', 'trois', 'quatre'].map((v) => () => publish(v));
    const shas: string[] = [];
    for (const next of kept) {
      shas.push(next());
      expect((await setup()).code).toBe(0);
    }
    expect((await health()).version).toBe('quatre');
    expect(releases().sort()).toEqual([...shas].sort());
    expect(read('var/lib/motorcoop/temoin')).toBe('classement');
    expect(read(siteFile).match(/moto-coop\.conf/g)).toHaveLength(1);
  });

  it('sert encore les fichiers des versions précédentes aux pages déjà ouvertes, sans les empiler', async () => {
    const v = (name: string) => createHash('sha1').update(name).digest('hex').slice(0, 8);
    const names = (...versions: string[]) => [...versions.flatMap((x) => [`net-${v(x)}.js`, `net-${v(x)}.js.br`]), 'manifest.json', 'vendor-commun00.js'].sort();
    const assets = () => readdirSync(at('opt/motorcoop/current/dist/client/assets')).sort();
    // « quatre » a remplacé « trois », « deux » et « un », installées juste avant
    expect(assets()).toEqual(names('un', 'deux', 'trois', 'quatre'));
    // un nom fixe, ou commun aux deux versions, reste celui de la nouvelle
    for (const f of ['manifest.json', 'vendor-commun00.js']) expect(read(`opt/motorcoop/current/dist/client/assets/${f}`), f).toBe(v('quatre'));
    publish('cinq');
    expect((await setup()).code).toBe(0);
    expect(assets()).toEqual(names('deux', 'trois', 'quatre', 'cinq'));
    publish('quatre');
    expect((await setup()).code).toBe(0);
  });

  it('revient à la version précédente quand la nouvelle ne démarre pas', async () => {
    const current = readlinkSync(at('opt/motorcoop/current'));
    const count = releases().length;
    publish('cassée');
    const { code, out } = await setup();
    expect(code).toBe(1);
    expect(out).toContain('version cassée');
    expect(out).toContain('La version précédente tourne de nouveau');
    expect(readlinkSync(at('opt/motorcoop/current'))).toBe(current);
    expect(releases()).toHaveLength(count);
    expect((await health()).version).toBe('quatre');
  });

  it('refuse un Node dont la somme ne correspond pas', async () => {
    const sums = readFileSync(at('mirror/SHASUMS256.txt'), 'utf8');
    writeFileSync(at('mirror/SHASUMS256.txt'), sums.replace(/^./, (c) => (c === '0' ? '1' : '0')).replaceAll('24.99.0', '24.99.1'));
    const file = readdirSync(at('mirror')).find((f) => f.startsWith('node-'))!;
    cpSync(at(`mirror/${file}`), at(`mirror/${file.replace('24.99.0', '24.99.1')}`));
    const { code, out } = await setup();
    writeFileSync(at('mirror/SHASUMS256.txt'), sums);
    expect([code, out]).toEqual([1, expect.stringContaining('somme SHA-256 différente')]);
    expect(readdirSync(at('opt/motorcoop/node'))).toEqual(['v24.99.0']);
  });

  it('respecte des règles nginx retouchées à la main', async () => {
    publish('quatre');
    const snippet = 'etc/nginx/snippets/moto-coop.conf';
    const mine = `${read(snippet)}# ma retouche\n`;
    put(snippet, mine);
    const { code, out } = await setup();
    expect([code, out]).toEqual([0, expect.stringContaining('modifié à la main')]);
    expect(read(snippet)).toBe(mine);
  });

  it('désinstalle sans laisser de trace dans nginx, et garde les classements', async () => {
    const { code, out } = await setup(['--uninstall']);
    expect([code, out]).toEqual([0, expect.stringContaining('MotorCoop est désinstallé')]);
    expect(read(siteFile)).toBe(original());
    for (const gone of ['opt/motorcoop', 'etc/systemd/system/motorcoop.service', 'etc/nginx/snippets/moto-coop.conf', 'pid']) expect(existsSync(at(gone)), gone).toBe(false);
    expect(read('var/lib/motorcoop/temoin')).toBe('classement');
    expect((await setup(['--uninstall', '--purge'])).code).toBe(0);
    expect(existsSync(at('var/lib/motorcoop'))).toBe(false);
  });

  it('ne laisse rien derrière une première installation ratée', async () => {
    publish('cassée');
    const { code } = await setup();
    expect(code).toBe(1);
    expect(releases()).toEqual([]);
    for (const gone of ['opt/motorcoop/current', 'etc/systemd/system/motorcoop.service', 'etc/nginx/snippets/moto-coop.conf', 'enabled']) expect(existsSync(at(gone)), gone).toBe(false);
    expect(read(siteFile)).toBe(original());
  });

  it('rétablit le fichier du site quand nginx refuse la ligne', async () => {
    publish('un');
    const taken = original().replace('location / {', 'location = /moto-coop { return 204; }\n    location / {');
    await reload(taken);
    const { code, out } = await setup();
    expect([code, out]).toEqual([3, expect.stringMatching(/duplicate location[^]*retire-les, puis relance/)]);
    expect(read(siteFile)).toBe(taken);
    expect(existsSync(at('etc/nginx/snippets/moto-coop.conf'))).toBe(false);
    // le jeu tourne quand même : il ne manque que nginx
    expect((await health()).version).toBe('un');

    // des règles déjà là avant l'essai survivent à son annulation
    const mine = 'location = /moto-coop { return 205; }\n';
    put('etc/nginx/snippets/moto-coop.conf', mine);
    expect((await setup()).code).toBe(3);
    expect([read(siteFile), read('etc/nginx/snippets/moto-coop.conf')]).toEqual([taken, mine]);
    rmSync(at('etc/nginx/snippets/moto-coop.conf'));
  });

  it('ne touche pas à un site qu’il ne reconnaît pas et dit quoi coller, puis constate que c’est fait', async () => {
    await reload(original());
    const { code, out } = await setup([], { MOTORCOOP_DOMAIN: 'inconnu.test' });
    expect(code).toBe(3);
    const line = `include ${at('etc/nginx/snippets/moto-coop.conf')};`;
    expect(out).toContain(`Aucun bloc server de nginx ne porte le nom inconnu.test`);
    expect(out).toContain(`\n    ${line}\n`);
    expect(read(siteFile)).toBe(original());

    const pasted = original().replace('"autre application"; }\n', `"autre application"; }\n    ${line}\n`);
    await reload(pasted);
    const again = await setup();
    expect([again.code, again.out]).toEqual([0, expect.stringContaining('Le site inclut déjà les règles du jeu')]);
    expect(read(siteFile)).toBe(pasted);
  });

  it('laisse la main à un panneau d’hébergement', async () => {
    await setup(['--uninstall']);
    mkdirSync(at('usr/local/psa'), { recursive: true });
    const { code, out } = await setup();
    rmSync(at('usr'), { recursive: true });
    expect([code, out]).toEqual([3, expect.stringMatching(/gérés par Plesk[^]*Directives nginx supplémentaires/)]);
    expect(read(siteFile)).toBe(original());
  });

  it('garde le port imposé par les réglages, et ne touche à rien si nginx ne tient pas le port HTTPS', async () => {
    const probe = createTcp();
    const port = await listen(probe);
    await new Promise((done) => probe.close(done));
    put('etc/motorcoop.env', `PORT="${port}"\n`);
    // ici, c'est le serveur local du test, un processus Node, qui écoute
    const { code, out } = await setup([], { MOTORCOOP_TEST_HTTPS_PORT: String(mirror) });
    rmSync(at('etc/motorcoop.env'));
    expect([code, out]).toEqual([3, expect.stringMatching(/est tenu par « (?!nginx)\S+ »/)]);
    expect(read('opt/motorcoop/nginx-moto-coop.conf')).toContain(`proxy_pass http://127.0.0.1:${port};`);
    expect((await health()).version).toBe('un');
    expect(read(siteFile)).toBe(original());
  });

  it('n’exécute rien si le téléchargement du script est coupé, et s’arrête sur une installation faite à la main', async () => {
    const script = readFileSync('deploy/setup.sh', 'utf8');
    const cut = spawnSync('bash', { input: script.slice(0, script.lastIndexOf('main "$@"')), env: { PATH: process.env.PATH, MOTORCOOP_TEST_ROOT: at('coupe') }, encoding: 'utf8' });
    expect([cut.status, cut.stdout, existsSync(at('coupe'))]).toEqual([0, '', false]);

    mkdirSync(at('main/opt/motorcoop/dist'), { recursive: true });
    mkdirSync(at('main/run/systemd/system'), { recursive: true });
    const { code, out } = await setup([], { MOTORCOOP_TEST_ROOT: at('main') });
    expect([code, out]).toEqual([1, expect.stringContaining('ne vient pas de ce script')]);
    expect(readdirSync(at('main/opt/motorcoop'))).toEqual(['dist']);
  });
});

afterAll(() => rmSync(root, { recursive: true, force: true }));
