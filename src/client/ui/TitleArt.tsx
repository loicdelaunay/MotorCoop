import { useLayoutEffect, useRef } from 'preact/hooks';
import { ART, frame, paintBack, paintSwing } from './art/titleArt';
import { stencilReady } from './art/container';

/** L'illustration du titre, dont le conteneur se balance et porte le nom du jeu. `onFail` : on garde le décor peint. */
export function TitleArt({ src, text, onFail }: { src: string; text: string; onFail(): void }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = host.current!;
    let alive = true;
    let timer = 0;
    let img: HTMLImageElement | null = null;
    let back: HTMLCanvasElement | null = null;
    let swing: HTMLCanvasElement | null = null;
    let sharp = 0;
    const place = () => {
      if (!img || !back) return;
      const { k, x, y } = frame(box.clientWidth, box.clientHeight);
      const px = Math.min(3, k * Math.min(2, devicePixelRatio || 1));
      // on ne repeint le calque que s'il deviendrait flou : le redimensionnement reste fluide
      if (!swing || px > sharp * 1.15) {
        const next = paintSwing(img, text, (sharp = px));
        next.className = 'art-swing';
        if (swing) swing.replaceWith(next);
        else box.append(next);
        swing = next;
      }
      back.style.cssText = `width:${ART.w * k}px;height:${ART.h * k}px;left:${x}px;top:${y}px`;
      const L = ART.layer;
      swing.style.cssText = `width:${L.w * k}px;height:${L.h * k}px;left:${x + L.x * k}px;top:${y + L.y * k}px;transform-origin:${((ART.pivot.x - L.x) / L.w) * 100}% ${((ART.pivot.y - L.y) / L.h) * 100}%`;
      box.style.setProperty('--art-bottom', `${y + ART.h * k}px`);
    };
    const i = new Image();
    i.src = src;
    Promise.all([i.decode(), stencilReady()])
      .then(() => {
        if (!alive) return;
        img = i;
        back = paintBack(i);
        back.className = 'art-back';
        box.append(back);
        place();
        box.dataset.ready = '';
      })
      .catch(() => alive && onFail());
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(place, 60);
    });
    ro.observe(box);
    return () => {
      alive = false;
      clearTimeout(timer);
      ro.disconnect();
      back?.remove();
      swing?.remove();
    };
  }, [src, text]);
  return <div ref={host} class="title-art" aria-hidden="true" />;
}
