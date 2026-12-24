import { Container, WebGLRenderer } from 'pixi.js';
import { GEO } from '@shared/bikes';
import type { FaceSet, PlayerLook } from '@shared/cosmetics';
import { RAGDOLL_PARTS, type BikeView, type Pose } from '@shared/types';
import { BikeSprite } from '../render/bike';

/**
 * Photos des motos pour les menus, prises avec le vrai dessin du jeu : ce qu'on règle au garage est exactement
 * ce qu'on voit au titre, au salon et aux résultats. Chargé à la demande (PixiJS), jamais pour le premier affichage.
 */
const PPM = 330;
/** Cadre en mètres autour du moteur : assez large pour la cape et le fanion. Repris par `.bike img` en CSS. */
const BOX = { x: -1.3, w: 2.6, y: -0.64, h: 2.54 };

const at = (x: number, y: number): Pose => ({ x, y, a: 0 });
export interface Stance {
  /** -1 (en arrière) à 1 (en avant), comme en jeu */
  lean?: number;
  /** false : la moto seule */
  rider?: boolean;
}
/** Moto à l'arrêt. Sans pilote, on le dit tombé et on couche son mannequin loin hors du cadre. */
const rest = ({ lean = 0, rider = true }: Stance): BikeView => ({
  status: rider ? 'riding' : 'crashed',
  chassis: at(0, 0),
  rear: at(GEO.rear.x, GEO.rear.y),
  front: at(GEO.front.x, GEO.front.y),
  rider: { ...at(GEO.pegs.x, GEO.pegs.y), a: lean > 0 ? GEO.rider.leanFwd * lean : -GEO.rider.leanBack * lean },
  ragdoll: rider ? [] : RAGDOLL_PARTS.map(() => at(60, 0)),
  vx: 0,
  vy: 0,
  speed: 0,
  rearSpin: 0,
  throttle: 0,
  brake: 0,
  lean,
  rearGround: 'concrete',
  frontGround: 'concrete',
  slip: 0,
  emote: 0,
  emoteT: 0,
  checkpoint: 0,
  faults: 0,
  finishTick: -1,
  solid: true,
  crashT: 0,
  airTicks: 0,
});

let studio: Promise<WebGLRenderer> | null = null;
let idle = 0;
function open(): Promise<WebGLRenderer> {
  clearTimeout(idle);
  studio ??= (async () => {
    const r = new WebGLRenderer();
    await r.init({ width: Math.round(BOX.w * PPM), height: Math.round(BOX.h * PPM), backgroundAlpha: 0, antialias: true, preserveDrawingBuffer: true });
    return r;
  })();
  return studio;
}
/** Un contexte WebGL coûte cher et le jeu en ouvre un autre : on rend celui-ci dès qu'il ne sert plus. */
function closeSoon(): void {
  clearTimeout(idle);
  idle = window.setTimeout(() => {
    const s = studio;
    studio = null;
    void s?.then((r) => r.destroy({ removeView: true }));
  }, 3000);
}

async function shoot(look: PlayerLook, face: FaceSet | null, stance: Stance): Promise<string> {
  const r = await open();
  const bike = await BikeSprite.create(look, face, { ppm: PPM });
  const stage = new Container();
  bike.view.scale.set(PPM, -PPM);
  bike.view.position.set(-BOX.x * PPM, (BOX.y + BOX.h) * PPM);
  stage.addChild(bike.view);
  try {
    // quelques pas pour que la suspension, l'écharpe ou la cape trouvent leur place
    const view = rest(stance);
    for (let i = 0; i < 40; i++) bike.update(view, 1 / 60, i);
    r.render(stage);
    const blob = await new Promise<Blob | null>((ok) => r.canvas.toBlob!(ok, 'image/png'));
    if (!blob) throw new Error('photo impossible');
    return URL.createObjectURL(blob);
  } finally {
    bike.destroy();
    stage.destroy();
    closeSoon();
  }
}

const MAX = 16;
const album = new Map<string, Promise<string>>();
/** Une photo à la fois : elles partagent le même canvas. */
let queue: Promise<unknown> = Promise.resolve();

export function portrait(look: PlayerLook, face: FaceSet | null, stance: Stance = {}): Promise<string> {
  // le nom ne se voit pas ; la photo webcam est identifiée par sa longueur et sa fin, pas recopiée dans la clé
  const id = JSON.stringify([{ ...look, name: '' }, stance, face ? [face.neutral.length, face.neutral.slice(-48)] : 0]);
  let p = album.get(id);
  if (p) return p;
  p = queue.then(() => shoot(look, face, stance));
  queue = p.catch(() => undefined);
  album.set(id, p);
  p.catch(() => album.delete(id));
  if (album.size > MAX) {
    const [oldest, url] = album.entries().next().value!;
    album.delete(oldest);
    // l'image encore affichée garde ses pixels décodés ; on libère le fichier plus tard
    void url.then((u) => setTimeout(() => URL.revokeObjectURL(u), 10_000)).catch(() => undefined);
  }
  return p;
}
