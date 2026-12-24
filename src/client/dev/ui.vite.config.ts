import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig, type Plugin } from 'vite';
import base from '../../../vite.config.ts';

const client = fileURLToPath(new URL('..', import.meta.url));

/**
 * Serveur de démonstration des écrans. Les modules game, render, audio, net et face sont écrits en parallèle :
 * tant que l'un d'eux n'existe pas (ou si MC_STUBS=game,render,audio,face le nomme), l'import est redirigé vers un remplaçant
 * de src/client/dev/ui-stubs/. La configuration de production ignore tout ceci.
 *   npx vite --config src/client/dev/ui.vite.config.ts --port 5317 --strictPort
 */
const MODULES: Record<string, string> = {
  '../game/index': 'game/index.tsx',
  '../render/showroom': 'render/showroom.ts',
  '../audio/index': 'audio/index.ts',
  '../face/index': 'face/index.tsx',
};
/** L'écran de jeu importe à son tour le rendu et le son : sans eux, il ne se charge pas. */
const NEEDS: Record<string, string[]> = { game: ['render/index.ts', 'audio/index.ts'] };
const forced = (process.env.MC_STUBS ?? '').split(',');
const stubs = (): Plugin => ({
  name: 'mc-stubs',
  enforce: 'pre',
  resolveId(id, from) {
    const file = MODULES[id];
    if (!file || !from?.startsWith(`${client}ui/`)) return null;
    const name = file.split('/')[0];
    const ready = [file, ...(NEEDS[name] ?? [])].every((f) => existsSync(client + f));
    return ready && !forced.includes(name) ? null : `${client}dev/ui-stubs/${name}.tsx`;
  },
});

export default mergeConfig(
  base,
  defineConfig({
    plugins: [stubs()],
    // les autres modules changent sans cesse : pas de rechargement au milieu d'une capture
    server: {
      hmr: false,
      // MC_API=8717 : port d'un serveur de salons à part, pour ne pas croiser celui d'un autre
      ...(process.env.MC_API && {
        proxy: { '/api': `http://localhost:${process.env.MC_API}`, '/ws': { target: `ws://localhost:${process.env.MC_API}`, ws: true } },
      }),
    },
    // cache à part : plusieurs serveurs Vite tournent en même temps sur ce dépôt
    cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-ui', import.meta.url)),
  }),
);
