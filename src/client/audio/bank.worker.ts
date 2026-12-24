import { renderAsset, type AssetKey } from './render-asset';

/** Fabrique les sons hors du fil principal : aucune image perdue pendant le calcul. */
self.onmessage = (e: MessageEvent<{ key: AssetKey; sr: number }>) => {
  const { key, sr } = e.data;
  const data = renderAsset(key, sr);
  postMessage({ key, data }, { transfer: data.map((d) => d.buffer) });
};
