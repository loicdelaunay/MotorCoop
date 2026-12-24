import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';
import base from '../../../vite.config.ts';

/**
 * Serveur de l'atelier moto :
 *   npx vite --config src/client/dev/bike.vite.config.ts --port 5312 --strictPort
 * Cache à part (deux serveurs Vite ne partagent pas le même), sans rechargement automatique.
 */
export default mergeConfig(base, {
  cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-bike', import.meta.url)),
  server: { hmr: false, watch: null },
});
