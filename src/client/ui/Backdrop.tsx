import { useEffect, useRef, useState } from 'preact/hooks';
import type { WorldId } from '@shared/types';
import { imageUrl, manifest } from '../assets';
import { paintScene, type SceneImages } from './art/quay';

async function load(key: string): Promise<HTMLImageElement | null> {
  const m = await manifest();
  if (!m.images[key]) return null;
  const img = new Image();
  img.src = imageUrl(key);
  // on attend le décodage : l'illustration remplace le décor d'un coup, sans bande blanche
  return img.decode().then(
    () => img,
    () => null,
  );
}

/** Illustration livrée, si le manifeste la contient ; sinon null et l'on garde le décor peint par le code. */
export function useImage(key: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    void load(key).then((i) => alive && i && setUrl(i.src));
    return () => {
      alive = false;
    };
  }, [key]);
  return url;
}

/** Vrai quand on SAIT que l'image n'est pas livrée : avant cela, ne pas montrer le décor de repli pour le remplacer aussitôt. */
export function useNoImage(key: string): boolean {
  const [none, setNone] = useState(false);
  useEffect(() => {
    let alive = true;
    void load(key).then((i) => alive && setNone(!i));
    return () => {
      alive = false;
    };
  }, [key]);
  return none;
}

/**
 * Scène des écrans à conteneur : ciel, lointain et sol mouillé d'un monde. Les calques livrés servent de fond ;
 * sans eux, tout est peint par le code. tall = hauteur de l'horizon quand l'écran est en portrait.
 */
export function Scene({ world = 'docks', horizon, tall }: { world?: WorldId; horizon: number; tall: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    let layers: SceneImages | null = null;
    const draw = () => {
      const c = ref.current;
      if (!c || !c.clientWidth) return;
      const k = Math.min(1.5, devicePixelRatio || 1);
      const upright = c.clientHeight > c.clientWidth;
      paintScene(c, c.clientWidth * k, c.clientHeight * k, { world, horizon: upright ? tall : horizon, layers });
      c.dataset.ready = '';
    };
    void Promise.all([load(`bg/${world}-sky`), load(`bg/${world}-far`)]).then(([sky, far]) => {
      if (!alive) return;
      if (sky && far) layers = { sky, far };
      draw();
    });
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(draw, 120);
    });
    ro.observe(ref.current!);
    return () => {
      alive = false;
      clearTimeout(timer);
      ro.disconnect();
    };
  }, [world, horizon, tall]);
  return <canvas ref={ref} class="quay" aria-hidden="true" />;
}

/** Décor des écrans de réglage : la même scène, éteinte pour laisser lire. */
export function Backdrop({ dim = 0.6 }: { dim?: number }) {
  return (
    <div class="backdrop" aria-hidden="true">
      <Scene horizon={0.6} tall={0.6} />
      <div class="dim" style={{ opacity: dim }} />
    </div>
  );
}
