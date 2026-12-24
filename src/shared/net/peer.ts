/** Messages fiables entre les deux joueurs (JSON) : salon, chargement, déroulement d'une partie. */
import { sanitizeLook, type FaceSet, type PlayerLook } from '../cosmetics';
import { isInt, parseObject } from './protocol';

/** Messages propres à une partie, traités par la session de jeu. */
export type SessionMsg =
  /** mon écran de jeu tourne */
  | { t: 'up'; match: number }
  /** l'hôte fixe le départ : dans `in` millisecondes */
  | { t: 'go'; match: number; in: number }
  /** onglet masqué ou téléphone en veille : la partie attend */
  | { t: 'away'; match: number; on: boolean }
  /** j'ai cessé de t'attendre : la partie est finie chez moi, inutile de m'attendre à ton tour */
  | { t: 'ended'; match: number };

export type PeerMsg =
  | SessionMsg
  | { t: 'hello'; v: string }
  /** face : un visage webcam suit dans un gros envoi */
  | { t: 'look'; look: PlayerLook; face: boolean }
  | { t: 'level'; id: string | null }
  /** level : niveau affiché au moment du clic ; un « prêt » donné pour un autre niveau ne compte pas */
  | { t: 'ready'; on: boolean; level: string | null }
  /** looks figés par l'hôte : la moto fait partie de la simulation, les deux doivent partir des mêmes */
  | { t: 'load'; match: number; id: string; hash: string; looks: [PlayerLook, PlayerLook] }
  | { t: 'loaded'; match: number }
  | { t: 'start'; match: number }
  | { t: 'failed'; match: number; why: 'version' | 'internal' }
  | { t: 'lobby' }
  | { t: 'bye' };

const isLevelId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v);
const isMatch = (v: unknown): v is number => isInt(v, 1, 1e9);

/** `from` = joueur qui parle : sert aux valeurs par défaut de son look. */
export function parsePeerMsg(raw: string, from: 0 | 1): PeerMsg | null {
  const o = parseObject(raw);
  if (!o) return null;
  switch (o.t) {
    case 'hello':
      return typeof o.v === 'string' && o.v.length <= 40 ? { t: 'hello', v: o.v } : null;
    case 'look':
      return { t: 'look', look: sanitizeLook(o.look, from), face: o.face === true };
    case 'level':
      return o.id === null || isLevelId(o.id) ? { t: 'level', id: o.id } : null;
    case 'ready':
      return o.level === null || isLevelId(o.level) ? { t: 'ready', on: o.on === true, level: o.level } : null;
    case 'away':
      return isMatch(o.match) ? { t: 'away', match: o.match, on: o.on === true } : null;
    case 'load': {
      const looks = Array.isArray(o.looks) ? o.looks : [];
      if (!isMatch(o.match) || !isLevelId(o.id) || typeof o.hash !== 'string' || o.hash.length > 16) return null;
      return { t: 'load', match: o.match, id: o.id, hash: o.hash, looks: [sanitizeLook(looks[0], 0), sanitizeLook(looks[1], 1)] };
    }
    case 'loaded':
    case 'start':
    case 'up':
    case 'ended':
      return isMatch(o.match) ? { t: o.t, match: o.match } : null;
    case 'go':
      return isMatch(o.match) && typeof o.in === 'number' && o.in >= 0 && o.in <= 5000 ? { t: 'go', match: o.match, in: o.in } : null;
    case 'failed':
      return isMatch(o.match) ? { t: 'failed', match: o.match, why: o.why === 'version' ? 'version' : 'internal' } : null;
    case 'lobby':
    case 'bye':
      return { t: o.t };
    default:
      return null;
  }
}

// ───────────────────────── visage webcam ─────────────────────────

/** Taille d'une image une fois décodée du base64. */
export const MAX_FACE_BYTES = 60 * 1024;
/** Un petit fichier peut se décompresser en une image gigantesque et figer l'onglet du coéquipier. */
export const MAX_FACE_PIXELS = 1024;
/** trois images en base64, plus les clés */
export const MAX_FACE_BLOB = 3 * (Math.ceil(MAX_FACE_BYTES / 3) * 4 + 64) + 128;

/** Dimensions lues dans l'en-tête du fichier, sans décoder l'image. null : ce n'est pas le format annoncé. */
export function imageSize(b: Uint8Array, type: 'webp' | 'png' | 'jpeg'): { w: number; h: number } | null {
  const u16 = (p: number) => (b[p] << 8) | b[p + 1];
  const ascii = (p: number, s: string) => [...s].every((c, i) => b[p + i] === c.charCodeAt(0));
  if (type === 'png') {
    if (b.length < 33 || u16(0) !== 0x8950 || !ascii(2, 'NG\r\n\x1a\n') || !ascii(12, 'IHDR')) return null;
    return { w: u16(16) * 65536 + u16(18), h: u16(20) * 65536 + u16(22) };
  }
  if (type === 'webp') {
    if (b.length < 30 || !ascii(0, 'RIFF') || !ascii(8, 'WEBP')) return null;
    if (ascii(12, 'VP8X')) return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (ascii(12, 'VP8L')) return { w: 1 + (((b[22] & 63) << 8) | b[21]), h: 1 + (((b[24] & 15) << 10) | (b[23] << 2) | (b[22] >> 6)) };
    if (ascii(12, 'VP8 ')) return { w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff };
    return null;
  }
  if (b.length < 12 || u16(0) !== 0xffd8) return null;
  for (let p = 2; p + 9 < b.length; ) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    // marqueurs « début d'image » : C0 à CF sauf les tables C4, C8 et CC
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: u16(p + 7), h: u16(p + 5) };
    if (m === 0xff) p++;
    else p += 2 + u16(p + 2);
  }
  return null;
}

export function isFaceImage(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > MAX_FACE_BLOB) return false;
  const m = /^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(v);
  if (!m || m[2].length % 4 !== 0 || (m[2].length / 4) * 3 > MAX_FACE_BYTES + 2) return false;
  const raw = atob(m[2]);
  const size = imageSize(
    Uint8Array.from(raw, (c) => c.charCodeAt(0)),
    m[1] as 'webp' | 'png' | 'jpeg',
  );
  return size !== null && size.w > 0 && size.h > 0 && size.w <= MAX_FACE_PIXELS && size.h <= MAX_FACE_PIXELS;
}
/** Les trois expressions, toutes valides, ou rien. */
export function cleanFace(v: unknown): FaceSet | null {
  if (v === null || typeof v !== 'object') return null;
  const { neutral, effort, scream } = v as Record<string, unknown>;
  return isFaceImage(neutral) && isFaceImage(effort) && isFaceImage(scream) ? { neutral, effort, scream } : null;
}
