/**
 * Validation, encodage et stockage d'un FaceSet. Sans interface ni IA : le module réseau peut l'importer
 * pour vérifier un visage reçu du coéquipier sans charger la cabine.
 */
import type { FaceSet } from '@shared/cosmetics';
import { FACE_SIZE } from './protocol';

/** longueur maximale d'une image, en caractères de data URL : chaque image pèse donc moins de 60 Ko */
export const MAX_FACE_CHARS = 60_000;
const KEYS = ['neutral', 'effort', 'scream'] as const;
const URL_FORMAT = /^data:image\/(webp|png);base64,([A-Za-z0-9+/]+={0,2})$/;

/** Lit la taille annoncée par l'en-tête, sans décoder : le contenu vient peut-être d'un inconnu. */
function dimensions(kind: string, b64: string): [number, number] | null {
  const head = atob(b64.slice(0, 64));
  const at = (i: number) => head.charCodeAt(i);
  if (kind === 'png') {
    if (!head.startsWith('\x89PNG\r\n\x1a\n') || head.slice(12, 16) !== 'IHDR') return null;
    const u32 = (i: number) => at(i) * 0x1000000 + (at(i + 1) << 16) + (at(i + 2) << 8) + at(i + 3);
    return [u32(16), u32(20)];
  }
  if (!head.startsWith('RIFF') || head.slice(8, 12) !== 'WEBP') return null;
  switch (head.slice(12, 16)) {
    case 'VP8X':
      return [1 + at(24) + (at(25) << 8) + (at(26) << 16), 1 + at(27) + (at(28) << 8) + (at(29) << 16)];
    case 'VP8L': {
      if (at(20) !== 0x2f) return null;
      const bits = at(21) | (at(22) << 8) | (at(23) << 16) | (at(24) << 24);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
    case 'VP8 ':
      return [(at(26) | (at(27) << 8)) & 0x3fff, (at(28) | (at(29) << 8)) & 0x3fff];
    default:
      return null;
  }
}

function cleanImage(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > MAX_FACE_CHARS || v.length < 100) return null;
  const m = URL_FORMAT.exec(v);
  if (!m || m[2].length % 4 !== 0) return null;
  const size = dimensions(m[1], m[2]);
  return size && size[0] === FACE_SIZE && size[1] === FACE_SIZE ? v : null;
}

/** Rend un FaceSet sûr, ou null : ne lève jamais. À utiliser sur tout visage venu du réseau ou du stockage. */
export function cleanFaceSet(v: unknown): FaceSet | null {
  if (!v || typeof v !== 'object') return null;
  const out: Partial<FaceSet> = {};
  for (const k of KEYS) {
    const img = cleanImage((v as Record<string, unknown>)[k]);
    if (!img) return null;
    out[k] = img;
  }
  return out as FaceSet;
}

const slotKey = (slot: 0 | 1) => `mc.face.${slot}`;

/** null efface le visage enregistré. */
export function saveFace(slot: 0 | 1, f: FaceSet | null): void {
  try {
    const clean = f && cleanFaceSet(f);
    if (clean) localStorage.setItem(slotKey(slot), JSON.stringify(clean));
    else localStorage.removeItem(slotKey(slot));
  } catch {
    /* navigation privée ou quota plein : le visage ne vaut que pour cette partie */
  }
}

export function loadFace(slot: 0 | 1): FaceSet | null {
  try {
    const raw = localStorage.getItem(slotKey(slot));
    // une taille aberrante ne vaut même pas la peine d'être analysée
    if (!raw || raw.length > MAX_FACE_CHARS * 3 + 200) return null;
    return cleanFaceSet(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** RGBA → data URL webp (ou png là où le navigateur ne sait pas écrire du webp), toujours sous la limite. */
export function encodeFace(rgba: Uint8ClampedArray<ArrayBuffer>): string {
  const c = document.createElement('canvas');
  c.width = c.height = FACE_SIZE;
  const g = c.getContext('2d')!;
  g.putImageData(new ImageData(rgba, FACE_SIZE, FACE_SIZE), 0, 0);
  for (const q of [0.92, 0.85, 0.75, 0.6]) {
    const url = c.toDataURL('image/webp', q);
    if (!url.startsWith('data:image/webp')) break;
    if (url.length <= MAX_FACE_CHARS) return url;
  }
  // png : sans perte, donc parfois trop lourd ; on retire des bits de couleur jusqu'à passer
  for (const bits of [8, 6, 5, 4, 3]) {
    if (bits < 8) {
      const step = 256 / 2 ** bits;
      const low = rgba.slice();
      for (let i = 0; i < low.length; i++) if (i % 4 !== 3) low[i] = Math.round(low[i] / step) * step;
      g.putImageData(new ImageData(low, FACE_SIZE, FACE_SIZE), 0, 0);
    }
    const url = c.toDataURL('image/png');
    if (url.length <= MAX_FACE_CHARS) return url;
  }
  throw new Error('image trop lourde');
}
