/**
 * pm2. Depuis le dossier du jeu :
 *   pm2 start deploy/ecosystem.config.cjs && pm2 save
 */
const { resolve } = require('node:path');

const app = resolve(__dirname, '..');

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
        // à côté du dossier du jeu et non dedans : une mise à jour ne touche pas aux classements
        DATA_DIR: resolve(app, '..', 'motorcoop-data'),
        ALLOWED_ORIGINS: 'https://loicdelaunay.com',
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
