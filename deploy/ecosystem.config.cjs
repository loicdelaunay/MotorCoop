/**
 * pm2. Depuis le dossier du jeu :
 *   pm2 start deploy/ecosystem.config.cjs && pm2 save
 * Les réglages vont dans motorcoop-data/motorcoop.env, à côté du dossier du jeu : ce fichier-ci est
 * remplacé à chaque mise à jour.
 */
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const app = resolve(__dirname, '..');
// à côté du dossier du jeu et non dedans : une mise à jour ne touche ni aux classements ni aux réglages
const data = resolve(app, '..', 'motorcoop-data');

/** Une variable par ligne, comme /etc/motorcoop.env avec systemd. */
const settings = {};
const file = resolve(data, 'motorcoop.env');
for (const line of existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []) {
  const m = /^\s*(\w+)\s*=\s*(.*?)\s*$/.exec(line);
  if (m) settings[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
}

module.exports = {
  apps: [
    {
      name: 'motorcoop',
      cwd: app,
      script: 'dist/server/index.js',
      // Un seul processus : les salons vivent en mémoire, deux instances ne verraient pas les mêmes.
      exec_mode: 'fork',
      instances: 1,
      env: {
        NODE_ENV: 'production',
        PORT: '8787',
        HOST: '127.0.0.1',
        BASE_PATH: '/moto-coop',
        DATA_DIR: data,
        ALLOWED_ORIGINS: 'https://loicdelaunay.com',
        ...settings,
      },
      // le serveur envoie « ready » quand il écoute vraiment
      wait_ready: true,
      listen_timeout: 10_000,
      // il finit les écritures en cours et prévient les joueurs avant de sortir (5 s au plus)
      kill_timeout: 8_000,
      max_memory_restart: '600M',
      // en cas d'erreur au démarrage, on ne boucle pas à toute vitesse
      exp_backoff_restart_delay: 500,
      time: true,
    },
  ],
};
