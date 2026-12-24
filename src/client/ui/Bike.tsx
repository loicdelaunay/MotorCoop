import { useEffect, useState } from 'preact/hooks';
import type { FaceSet, PlayerLook } from '@shared/cosmetics';
import { BikeArt } from './art/BikeArt';
import { loadFaces, loadPortraits } from './modules';

/** Délai au bout duquel on montre la moto dessinée plutôt qu'une place vide. */
const PATIENCE = 4000;

/**
 * Moto et pilote dans un menu. La « photo » vient du rendu du jeu ; si WebGL ou le réseau manque,
 * le dessin SVG la remplace. L'encombrement est le même dans les deux cas.
 */
export function Bike({ look, face, flip, lean = 0, rider = true, class: cls = '', style }: { look: PlayerLook; face?: FaceSet | null; flip?: boolean; lean?: number; rider?: boolean; class?: string; style?: Record<string, string | number> }) {
  const [src, setSrc] = useState<string | 'art' | null>(null);
  const key = JSON.stringify({ ...look, name: '' });
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => alive && setSrc((s) => s ?? 'art'), PATIENCE);
    loadPortraits()
      .then((m) => m.portrait(look, look.face < 0 ? (face ?? null) : null, { lean, rider }))
      .then(
        (url) => alive && setSrc(url),
        (e: unknown) => {
          console.warn('[menus] photo de moto indisponible', e);
          if (alive) setSrc('art');
        },
      );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, face, lean, rider]);
  return (
    <div class={`bike${flip ? ' flip' : ''}${rider ? '' : ' alone-bike'} ${cls}`} style={style} data-in={src ? '' : undefined} aria-hidden="true">
      {src && <span class="bike-in">{src === 'art' ? <BikeArt look={look} rider={rider} photo={face?.neutral} /> : <img src={src} alt="" />}</span>}
    </div>
  );
}

/** Visages webcam enregistrés sur cet appareil, pour les pilotes qui en ont choisi un. */
export function useFaces(looks: PlayerLook[]): (FaceSet | null)[] {
  const [faces, setFaces] = useState<(FaceSet | null)[]>(() => looks.map(() => null));
  const key = looks.map((l) => l.face < 0).join();
  useEffect(() => {
    let alive = true;
    void loadFaces(looks).then((f) => alive && setFaces(f));
    return () => {
      alive = false;
    };
  }, [key]);
  return faces;
}
