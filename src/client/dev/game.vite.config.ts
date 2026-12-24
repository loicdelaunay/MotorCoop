import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';
import base from '../../../vite.config.ts';

/**
 * Serveur de la démo de l'écran de jeu :
 *   npx vite --config src/client/dev/game.vite.config.ts --port 5314 --strictPort
 * Cache à part, et aucune surveillance de fichiers : un module modifié ailleurs ne doit pas recharger la
 * page au milieu d'une vérification. Relancer le serveur pour voir ses propres changements.
 */
export default mergeConfig(base, {
  cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-game', import.meta.url)),
  server: { hmr: false, watch: null },
});
