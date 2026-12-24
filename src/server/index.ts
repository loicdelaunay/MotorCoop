/** Point d'entrée : réglages, démarrage, arrêt propre. */
import { readFileSync } from 'node:fs';
import { createApp } from './app';
import { loadConfig, type Config } from './config';

function fatal(message: string): never {
  console.error(`MotorCoop ne peut pas démarrer : ${message}`);
  process.exit(1);
}

function readVersion(): string {
  try {
    return (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;
  } catch {
    return 'inconnue';
  }
}

let config: Config;
try {
  config = loadConfig();
} catch (e) {
  fatal((e as Error).message);
}

const app = await createApp(config, { version: readVersion() }).catch((e: Error) =>
  fatal(`${e.message}\nLe dossier DATA_DIR (${config.dataDir}) doit exister ou pouvoir être créé, et être accessible en écriture.`),
);

app.server.once('error', (e: NodeJS.ErrnoException) =>
  fatal(e.code === 'EADDRINUSE' ? `le port ${config.port} est déjà pris. Choisis-en un autre avec PORT.` : e.message),
);
app.server.listen(config.port, config.host, () => {
  app.server.removeAllListeners('error');
  app.server.on('error', (e) => console.error('[http]', e));
  const at = app.server.address();
  const port = typeof at === 'object' && at ? at.port : config.port;
  console.log(`MotorCoop écoute sur http://${config.host}:${port}${config.basePath}/ (données : ${config.dataDir})`);
  process.send?.('ready'); // pm2 attend ce signal quand wait_ready est activé
});

let stopping = false;
function stop(signal: string): void {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} reçu, arrêt en cours`);
  // filet : systemd et pm2 finiraient par tuer le processus, autant sortir proprement avant
  setTimeout(() => process.exit(0), 5_000).unref();
  app.close().then(
    () => process.exit(0),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));

// Une erreur imprévue dans un salon ou une requête ne doit pas couper les parties des autres.
process.on('uncaughtException', (e) => console.error('[erreur non gérée]', e));
process.on('unhandledRejection', (e) => console.error('[promesse rejetée]', e));
