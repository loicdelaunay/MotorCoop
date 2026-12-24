import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import base from '../../../vite.config.ts';

/**
 * Serveur de démonstration de la cabine photo.
 *   npx vite --config src/client/dev/face.vite.config.ts --port 5318 --strictPort
 */
export default mergeConfig(
  base,
  defineConfig({
    // les autres modules changent sans cesse : pas de rechargement au milieu d'une capture
    server: { hmr: false },
    // cache à part : plusieurs serveurs Vite tournent en même temps sur ce dépôt
    cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-face', import.meta.url)),
    // connu d'avance : sinon Vite le découvre dans le worker et recharge la page au milieu du chargement
    optimizeDeps: { include: ['@mediapipe/tasks-vision', 'preact', 'preact/hooks', '@preact/signals'] },
  }),
);
