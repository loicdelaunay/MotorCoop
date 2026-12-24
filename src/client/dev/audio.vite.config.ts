import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import base from '../../../vite.config';

/** Cache séparé : plusieurs serveurs de démo tournent en même temps sur le même dépôt. */
export default mergeConfig(
  base,
  defineConfig({
    cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-audio', import.meta.url)),
    // une mesure de trente secondes ne doit pas être coupée par un rechargement
    server: { hmr: false },
  }),
);
