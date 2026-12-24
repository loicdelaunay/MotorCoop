/** Messages entre la cabine (page) et le worker d'IA et de traitement d'image. */
import type { StyleId } from './styles';

/** côté des images livrées, en pixels (contrat FaceSet) */
export const FACE_SIZE = 192;

/** Visage placé à la main : ovale en pixels de la photo, angle en radians. */
export interface ManualFace {
  cx: number;
  cy: number;
  /** demi-largeur et demi-hauteur */
  rx: number;
  ry: number;
  angle: number;
}
/** Une photo et l'endroit où se trouve le visage : points de l'IA, ou ovale placé à la main. */
export interface Shot {
  photo: ImageBitmap;
  /** 478 × (x, y, z) en pixels de la photo */
  points?: Float32Array;
  manual?: ManualFace;
}
export type Shots = readonly [Shot, (Shot | null)?, (Shot | null)?];
export type ExpressionId = 'neutral' | 'effort' | 'scream';
export const EXPRESSIONS: readonly ExpressionId[] = ['neutral', 'effort', 'scream'];

export type Request =
  /** base = URL absolue du dossier face/ ; cpu = ne pas essayer le GPU */
  | { type: 'load'; base: string; cpu?: boolean }
  | { type: 'track'; frame: ImageBitmap; time: number }
  | { type: 'find'; photo: ImageBitmap }
  /** la photo neutre, puis (facultatif) l'effort et le cri ; une grimace absente est déduite de la photo neutre */
  | { type: 'prepare'; shots: Shots }
  | { type: 'style'; style: StyleId };
export type Envelope = Request & { id: number };

export interface Replies {
  load: { delegate: 'GPU' | 'CPU' };
  track: { points: Float32Array | null; ms: number };
  find: { points: Float32Array | null };
  prepare: { ms: number; mask: 'multiclass' | 'person' | 'none' };
  /** trois images RGBA carrées de FACE_SIZE pixels, dans l'ordre de EXPRESSIONS */
  style: { images: Uint8ClampedArray<ArrayBuffer>[]; ms: number };
}
export type FromWorker =
  | { id: number; ok: true; value: Replies[keyof Replies] }
  | { id: number; ok: false; error: string }
  /** progression du chargement, 0..1 */
  | { id: 0; type: 'progress'; value: number }
  /** une requête vers un tiers a été refusée */
  | { id: 0; type: 'blocked'; url: string };
