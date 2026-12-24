/**
 * Construit le serveur (dist/server) puis précalcule les versions compressées de dist/client.
 *   node tools/build-server.mjs [--out <dossier>] [--client <dossier>]
 * Seul « ws » reste une dépendance à l'exécution : la simulation et Rapier sont dans le paquet.
 */
import { build } from 'esbuild';
import { readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return resolve(i > 0 && process.argv[i + 1] ? process.argv[i + 1] : join(root, fallback));
};
const outdir = option('out', 'dist/server');
const client = option('client', 'dist/client');

await rm(outdir, { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: { index: 'src/server/index.ts', 'verify-worker': 'src/server/verify-worker.ts' },
  outdir,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['ws'],
  // non minifié, avec les sources : une trace d'erreur en production reste lisible
  sourcemap: 'linked',
  sourcesContent: false,
  legalComments: 'none',
  logLevel: 'warning',
});
console.log(`serveur : ${relative(root, outdir) || outdir}`);

/** Formats qui gagnent à être compressés. Images, polices et mp3 le sont déjà. */
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.map', '.webmanifest', '.wasm', '.tflite', '.task']);
const br = promisify(brotliCompress);
const gz = promisify(gzip);

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* walk(path);
    else if (e.isFile()) yield path;
  }
}

async function compress(path) {
  const data = await readFile(path);
  if (data.length < 1024) return { before: 0, after: 0 };
  const { mtime } = await stat(path);
  // qualité 11 sur les gros modèles : une minute de calcul pour 2 % de mieux
  const quality = data.length > 3_000_000 ? 9 : 11;
  const [b, g] = await Promise.all([
    br(data, { params: { [constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_SIZE_HINT]: data.length, [constants.BROTLI_PARAM_LGWIN]: 22 } }),
    gz(data, { level: 9 }),
  ]);
  let after = data.length;
  for (const [ext, out] of [['br', b], ['gz', g]]) {
    // sous 10 % de gain (modèles de reconnaissance), trois copies de 16 Mo n'en valent pas la peine
    if (out.length > data.length * 0.9) continue;
    await writeFile(`${path}.${ext}`, out);
    // même date que l'original : Last-Modified ne dépend pas de l'encodage choisi
    await utimes(`${path}.${ext}`, mtime, mtime);
    after = Math.min(after, out.length);
  }
  return { before: data.length, after };
}

const files = [];
try {
  for await (const f of walk(client)) {
    if (/\.(br|gz)$/.test(f)) await rm(f);
    else if (COMPRESSIBLE.has(extname(f))) files.push(f);
  }
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  console.error(`${relative(root, client)} est absent : lance d'abord « vite build » (npm run build fait les deux).`);
  process.exit(1);
}
const total = { before: 0, after: 0 };
const t0 = performance.now();
await Promise.all(
  Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    for (let f = files.pop(); f; f = files.pop()) {
      const r = await compress(f);
      total.before += r.before;
      total.after += r.after;
    }
  }),
);
const mo = (n) => `${(n / 1e6).toFixed(1)} Mo`;
console.log(`compression : ${mo(total.before)} → ${mo(total.after)} en ${((performance.now() - t0) / 1000).toFixed(0)} s`);
