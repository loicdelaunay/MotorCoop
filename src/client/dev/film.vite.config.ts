import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';
import base from '../../../vite.config.ts';

/**
 * Serveur de du studio de tournage :
 *   npx vite --config src/client/dev/film.vite.config.ts --port 5320 --strictPort
 * Cache à part, et aucune surveillance de fichiers : un module modifié ailleurs ne doit pas recharger la
 * page au milieu d'une vérification. Relancer le serveur pour voir ses propres changements.
 */
export default mergeConfig(base, {
  cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-film', import.meta.url)),
  server: { hmr: false, watch: null },
});
