import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';
import base from '../../../vite.config.ts';

/**
 * Serveur de la page de démonstration du réseau : npx vite --config src/client/dev/net.vite.config.ts
 * Sans rechargement à chaud : une partie à deux ne survivrait pas à l'enregistrement d'un fichier.
 */
export default mergeConfig(base, {
  cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-net', import.meta.url)),
  server: { port: 5315, strictPort: true, hmr: false, watch: null, proxy: {} },
});
