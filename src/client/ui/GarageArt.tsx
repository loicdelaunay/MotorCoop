import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

/** Plateau tournant dans l'illustration du garage, mesuré sur un cadrage de 1344 × 756 : à remesurer si l'image change. */
const PLATE = { x: 890, y: 607 };
const SIZE = { w: 1344, h: 756 };
/** Cadrage de render/showroom.ts, en mètres : où tombe le pied de la moto dans l'aperçu. */
const SHOW = { w: 2.75, up: 2.12, down: 0.34 };

/**
 * Atelier illustré, calé pour que le plateau peint se trouve exactement sous celui de l'aperçu animé,
 * quelle que soit la forme de l'écran. `preview` = l'élément qui contient l'aperçu.
 */
export function GarageArt({ src, preview }: { src: string; preview: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const img = ref.current;
      const host = preview.current;
      const box = img?.parentElement;
      if (!img || !host || !box) return;
      const b = box.getBoundingClientRect();
      const r = host.getBoundingClientRect();
      const s = Math.min(r.width / SHOW.w, r.height / (SHOW.up + SHOW.down));
      const cx = r.left - b.left + r.width / 2;
      const cy = r.top - b.top + r.height / 2 + ((SHOW.up - SHOW.down) / 2) * s;
      // en portrait, l'image s'arrête sous l'aperçu : le reste de l'écran est au panneau d'options
      const bottom = b.height > b.width ? r.bottom - b.top + 24 : b.height;
      const k = Math.max(cx / PLATE.x, (b.width - cx) / (SIZE.w - PLATE.x), cy / PLATE.y, (bottom - cy) / (SIZE.h - PLATE.y));
      img.style.cssText = `width:${SIZE.w * k}px;height:${SIZE.h * k}px;left:${cx - PLATE.x * k}px;top:${cy - PLATE.y * k}px`;
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(preview.current!);
    ro.observe(ref.current!.parentElement!);
    return () => ro.disconnect();
  }, [src]);
  return <img ref={ref} class="garage-art" src={src} alt="" />;
}
