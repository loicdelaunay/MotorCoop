/**
 * Messages échangés entre un navigateur et le serveur de salons (JSON sur WebSocket).
 * Le serveur ne fait que mettre deux joueurs en relation : il ne connaît ni les looks ni les visages.
 * Tout ce qui arrive du réseau est reconstruit champ par champ : rien d'inattendu ne traverse.
 */
import { SIM_VERSION, levelHash } from '../api';
import { LEVELS } from '../levels';
import type { LevelDef } from '../types';

/** À augmenter à chaque changement de format d'un message ou d'une trame. */
export const PROTOCOL = 1;

/** Taille maximale d'un message WebSocket, texte ou binaire (une offre SDP « données seules » fait ~1 Ko). */
export const MAX_MESSAGE = 16 * 1024;
/** Une place reste réservée ce temps-là après une coupure. */
export const GRACE_MS = 20_000;
/** Celle de l'hôte hors partie : le temps de passer dans sa messagerie et d'y envoyer le code. */
export const HOST_GRACE_MS = 10 * 60_000;
export const DEFAULT_STUN = 'stun:stun.l.google.com:19302';

// ───────────────────────── version ─────────────────────────

/**
 * Empreinte commune à tous les niveaux : un seul écart suffirait à désynchroniser une partie.
 * `build` y ajoute celle du code client : un réglage de moto ne change ni les niveaux ni SIM_VERSION.
 */
export function versionOf(levels: readonly LevelDef[], build = ''): string {
  let h = 2166136261;
  const mix = (s: string) => {
    for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  };
  for (const l of levels) mix(`${l.id}:${levelHash(l)};`);
  mix(build);
  return `${PROTOCOL}.${SIM_VERSION}.${(h >>> 0).toString(36)}`;
}
let cached: string | null = null;
/** « protocole.simulation.niveaux » : deux joueurs doivent avoir exactement la même. Room y ajoute son fichier construit. */
export const gameVersion = (): string => (cached ??= versionOf(LEVELS));
const isVersion = (v: unknown): v is string => typeof v === 'string' && /^\d{1,6}\.\d{1,6}\.[0-9a-z]{1,13}$/.test(v);
export const protocolOf = (version: string): number => Number(version.split('.')[0]);

// ───────────────────────── code de salon ─────────────────────────

/**
 * Pas de I, L, O (confondus avec 1 et 0), et aucune voyelle : sans voyelle, presque aucun mot ne peut
 * se former par hasard. Les rares sigles gênants qui restent sont filtrés ci-dessous.
 */
export const CODE_LETTERS = 'BCDFGHJKMNPQRSTVWXZ';
export const CODE_LENGTH = 4;
const RUDE = /FDP|NTM|PTN|TPT|SLP|CNR|CNS|CNN|CRV|BRL|NGR|NGG|KKK|FCK|FKC|FVCK|PHCK|SHT|DCK|CNT|BTCH|TWT|PRN|XXX|PDS|PDZ|GTFB|HJT|NZ|SS|HH/;

/** randomInt(n) renvoie un entier uniforme dans [0, n[ : le serveur fournit un générateur cryptographique. */
export function makeCode(randomInt: (max: number) => number): string {
  for (;;) {
    let s = '';
    for (let i = 0; i < CODE_LENGTH; i++) s += CODE_LETTERS[randomInt(CODE_LETTERS.length)];
    if (!RUDE.test(s)) return s;
  }
}
/** Nettoie une saisie en cours : majuscules, lettres possibles seulement, 4 au plus. */
export const filterCode = (text: string): string =>
  [...text.toUpperCase()].filter((c) => CODE_LETTERS.includes(c)).slice(0, CODE_LENGTH).join('');
/** Code complet et valide, ou null. Tolère espaces, tirets et minuscules. */
export function normalizeCode(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 16) return null;
  const s = v.toUpperCase().replace(/[\s\-_.]/g, '');
  return s.length === CODE_LENGTH && [...s].every((c) => CODE_LETTERS.includes(c)) ? s : null;
}

// ───────────────────────── messages ─────────────────────────

/** Négociation WebRTC. g = numéro de tentative : une réponse à une ancienne tentative est ignorée. */
export type RtcSignal =
  | { g: number; k: 'offer' | 'answer'; sdp: string }
  /** candidat réseau ; les noms « .local » (mDNS) passent tels quels, c'est ce qui permet le direct en LAN */
  | { g: number; k: 'ice'; c: string; mid: string | null; line: number | null };

export type ClientMsg =
  | { t: 'create'; v: string }
  /** token : place déjà occupée par cet onglet avant un rechargement de page */
  | { t: 'join'; v: string; code: string; token?: string }
  /** même page, même partie, nouvelle connexion */
  | { t: 'resume'; v: string; code: string; token: string }
  | { t: 'signal'; d: RtcSignal }
  /** busy : partie en cours ou joueur actif ; repousse l'expiration du salon */
  | { t: 'ping'; busy: boolean }
  | { t: 'leave' };

export type RoomErrorCode =
  | 'not-found'
  | 'full'
  | 'version'
  /** le serveur a atteint son nombre maximal de salons */
  | 'busy'
  /** trop de salons ou de connexions depuis la même adresse */
  | 'limit'
  /** trop de messages ou d'essais de code */
  | 'rate'
  | 'invalid'
  | 'expired'
  /** l'hôte est parti ou le serveur s'arrête */
  | 'closed';
const ROOM_ERRORS: readonly RoomErrorCode[] = ['not-found', 'full', 'version', 'busy', 'limit', 'rate', 'invalid', 'expired', 'closed'];

export interface PeerPresence {
  /** change à chaque nouvelle arrivée ; identique après une simple reconnexion */
  id: number;
  on: boolean;
}
export type ServerMsg =
  | { t: 'room'; code: string; me: 0 | 1; token: string; peer: PeerPresence | null; stun: string[]; graceMs: number; hostGraceMs: number }
  | { t: 'peer'; id: number; on: boolean; gone?: 'left' | 'timeout' }
  | { t: 'signal'; d: RtcSignal }
  | { t: 'pong' }
  | { t: 'error'; e: RoomErrorCode };

type Obj = Record<string, unknown>;
export function parseObject(text: string, max = MAX_MESSAGE): Obj | null {
  if (text.length > max) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
  } catch {
    return null;
  }
}
export const isInt = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isToken = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{16,64}$/.test(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

export function cleanSignal(v: unknown): RtcSignal | null {
  if (v === null || typeof v !== 'object') return null;
  const o = v as Obj;
  if (!isInt(o.g, 0, 1e6)) return null;
  if ((o.k === 'offer' || o.k === 'answer') && text(o.sdp, 12_000)) return { g: o.g, k: o.k, sdp: o.sdp };
  if (o.k === 'ice' && text(o.c, 1000) && (o.mid === null || text(o.mid, 64)) && (o.line === null || isInt(o.line, 0, 64)))
    return { g: o.g, k: 'ice', c: o.c, mid: o.mid, line: o.line };
  return null;
}

export function parseClientMsg(raw: string): ClientMsg | null {
  const o = parseObject(raw);
  if (!o) return null;
  switch (o.t) {
    case 'create':
      return isVersion(o.v) ? { t: 'create', v: o.v } : null;
    case 'join': {
      const code = normalizeCode(o.code);
      if (!isVersion(o.v) || !code || (o.token !== undefined && !isToken(o.token))) return null;
      return o.token === undefined ? { t: 'join', v: o.v, code } : { t: 'join', v: o.v, code, token: o.token as string };
    }
    case 'resume': {
      const code = normalizeCode(o.code);
      return isVersion(o.v) && code && isToken(o.token) ? { t: 'resume', v: o.v, code, token: o.token } : null;
    }
    case 'signal': {
      const d = cleanSignal(o.d);
      return d ? { t: 'signal', d } : null;
    }
    case 'ping':
      return { t: 'ping', busy: o.busy === true };
    case 'leave':
      return { t: 'leave' };
    default:
      return null;
  }
}

/** Le serveur est le nôtre, mais un proxy peut répondre à sa place : même prudence que dans l'autre sens. */
export function parseServerMsg(raw: string): ServerMsg | null {
  const o = parseObject(raw);
  if (!o) return null;
  switch (o.t) {
    case 'room': {
      const code = normalizeCode(o.code);
      const p = o.peer as Obj | null;
      if (!code || (o.me !== 0 && o.me !== 1) || !isToken(o.token)) return null;
      const stun = Array.isArray(o.stun) ? o.stun.filter((u): u is string => text(u, 200) && /^stuns?:[^\s/]+$/.test(u)).slice(0, 4) : [];
      return {
        t: 'room',
        code,
        me: o.me,
        token: o.token,
        peer: p && isInt(p.id, 1, 2 ** 31) ? { id: p.id, on: p.on === true } : null,
        stun,
        graceMs: isInt(o.graceMs, 0, 600_000) ? o.graceMs : GRACE_MS,
        hostGraceMs: isInt(o.hostGraceMs, 0, 3_600_000) ? o.hostGraceMs : HOST_GRACE_MS,
      };
    }
    case 'peer':
      if (!isInt(o.id, 1, 2 ** 31)) return null;
      return o.gone === 'left' || o.gone === 'timeout'
        ? { t: 'peer', id: o.id, on: false, gone: o.gone }
        : { t: 'peer', id: o.id, on: o.on === true };
    case 'signal': {
      const d = cleanSignal(o.d);
      return d ? { t: 'signal', d } : null;
    }
    case 'pong':
      return { t: 'pong' };
    case 'error':
      return { t: 'error', e: ROOM_ERRORS.includes(o.e as RoomErrorCode) ? (o.e as RoomErrorCode) : 'closed' };
    default:
      return null;
  }
}
