import { useEffect, useRef } from 'preact/hooks';
import { paintContainer, stencilReady, type ContainerPaint } from './art/container';

/**
 * Le conteneur suspendu : l'objet que l'on retient du jeu. Il porte le titre, puis le code du salon.
 * La peinture est faite une fois sur un canvas ; seul le balancement (CSS) bouge ensuite.
 */
export function ContainerSign({ ratio = 3.5, tilt = -1.2, class: cls = '', ...paint }: ContainerPaint & { ratio?: number; tilt?: number; class?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    let last = 0;
    const draw = () => {
      const c = ref.current;
      if (!alive || !c) return;
      const w = Math.min(2400, Math.round(c.clientWidth * Math.min(2, devicePixelRatio || 1)));
      if (w < 8 || w === last) return;
      last = w;
      paintContainer(c, w, Math.round(w / ratio), paint);
    };
    void stencilReady().then(draw);
    const ro = new ResizeObserver(draw);
    ro.observe(ref.current!);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [paint.text, paint.color, paint.ink, paint.room, ratio]);
  return (
    <div class={`hang ${cls}`} aria-hidden="true">
      <div class="swing" style={{ '--tilt': `${tilt}deg` }}>
        <svg class="slings" viewBox="0 0 1000 1000" preserveAspectRatio="none">
          <g fill="none" stroke="#0d151a" vector-effect="non-scaling-stroke">
            <path vector-effect="non-scaling-stroke" stroke-width="5" d="M478 0V702M522 0V702" />
            <path vector-effect="non-scaling-stroke" stroke-width="4" d="M500 760 L42 1000M500 760 L958 1000M500 760 L120 1000M500 760 L880 1000" />
          </g>
        </svg>
        <svg class="hook" viewBox="0 0 80 92">
          <path d="M8 6h64l6 34-14 16H16L2 40z" fill="#26343b" stroke="#0d151a" stroke-width="3" />
          <circle cx="26" cy="27" r="11" fill="#3d4f58" stroke="#0d151a" stroke-width="3" />
          <circle cx="54" cy="27" r="11" fill="#3d4f58" stroke="#0d151a" stroke-width="3" />
          <path d="M40 54v10a12 12 0 1 1-13 12" fill="none" stroke="#5f7078" stroke-width="7" stroke-linecap="round" />
        </svg>
        <canvas ref={ref} style={{ aspectRatio: String(ratio) }} />
      </div>
    </div>
  );
}
