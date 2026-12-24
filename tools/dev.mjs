/**
 * Développement : le serveur (relancé à chaque modification) et Vite, dans un seul terminal.
 *   npm run dev                 http://localhost:5173
 *   npm run dev -- --host       ouvert au réseau local, pour essayer avec un téléphone
 * Les arguments sont transmis à Vite.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
/** Chemin du script d'un paquet : on lance node directement, sans npx, pour recevoir les signaux. */
const bin = (pkg, name) => {
  const file = require.resolve(`${pkg}/package.json`);
  const { bin: b } = require(file);
  return join(dirname(file), typeof b === 'string' ? b : b[name]);
};

const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  process.exitCode = code;
}
function run(name, args, env = {}) {
  const c = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  c.on('error', (e) => {
    console.error(`${name} : ${e.message}`);
    stop(1);
  });
  // l'un sans l'autre ne sert à rien : si l'un s'arrête, on arrête tout
  c.on('exit', (code) => {
    if (!stopping) console.error(`${name} s'est arrêté (code ${code}).`);
    stop(code ?? 0);
  });
  children.push(c);
}

// vite.config.ts relaie /api et /ws vers ce port
run('Le serveur', [bin('tsx', 'tsx'), 'watch', '--clear-screen=false', 'src/server/index.ts'], { PORT: '8787', HOST: '127.0.0.1' });
run('Vite', [bin('vite', 'vite'), ...process.argv.slice(2)]);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => stop(0));
