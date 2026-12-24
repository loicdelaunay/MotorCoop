/**
 * Accès aux fichiers statiques et au manifeste des images générées.
 * Toutes les URL sont relatives au document : le jeu marche à la racine comme sous /moto-coop/.
 */
export const asset = (path: string): string => new URL(path, document.baseURI).href;

export interface ImageMeta {
  /** taille en pixels du fichier livré (déjà recadré au plus près pour les sprites) */
  w: number;
  h: number;
  /** une seconde image <nom>.paint.webp en niveaux de gris, à teinter avec la couleur choisie */
  paint?: boolean;
  /** texture raccordable (répétition simple) */
  tile?: boolean;
  /** calque de décor : raccordable en répétition MIROIR horizontale, objets posés sur le bord bas */
  strip?: boolean;
}
export interface Manifest {
  /** clé = « dossier/nom » (ex. « obj/crate », « bg/docks-far », « tex/concrete ») → assets/<clé>.webp */
  images: Record<string, ImageMeta>;
  /** clé = piste → assets/music/<clé>.mp3 ; secondes de fondu conseillées pour boucler */
  music: Record<string, { duration: number; loop: boolean }>;
}

const EMPTY: Manifest = { images: {}, music: {} };
let loading: Promise<Manifest> | null = null;
/** Ne rejette jamais : sans manifeste, le jeu utilise ses dessins et sons de secours. */
export function manifest(): Promise<Manifest> {
  loading ??= fetch(asset('assets/manifest.json'))
    .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : EMPTY))
    .catch(() => EMPTY);
  return loading;
}
export const imageUrl = (key: string, paint = false): string => asset(`assets/${key}${paint ? '.paint' : ''}.webp`);
export const musicUrl = (key: string): string => asset(`assets/music/${key}.mp3`);
