/**
 * Trames entre les deux navigateurs, identiques sur WebRTC et sur le relais : le premier octet dit ce
 * que c'est, et le serveur s'en sert pour savoir ce qu'il peut jeter quand un joueur ne suit plus.
 */
import { Reader, Writer } from './bytes';

export enum Frame {
  /** entrées de jeu : perte acceptable, la suivante répète tout */
  Fast = 1,
  Ping = 2,
  Pong = 3,
  /** numéro attendu : tout ce qui précède est arrivé */
  Ack = 4,
  /** message fiable et ordonné */
  Data = 5,
}
/** Trame remplaçable par la suivante : la jeter ne casse rien. */
export const isDroppable = (first: number): boolean => first >= Frame.Fast && first <= Frame.Ack;

/** Contenu d'une trame fiable. */
export enum Part {
  Json = 0,
  /** début d'un gros envoi : type (u8) et taille totale (u32) */
  Begin = 1,
  /** morceau suivant du gros envoi en cours */
  Chunk = 2,
}
export enum Blob {
  /** FaceSet en JSON */
  Face = 1,
  /** état complet de la simulation */
  State = 2,
}
/** Sous la limite de 16 Ko que tous les navigateurs acceptent sur un canal de données. */
export const CHUNK_BYTES = 12 * 1024;
/** Débit d'un gros envoi par le relais ; le serveur coupe au-delà de RELAY_BYTES_PER_S. */
export const RELAY_BLOB_BYTES_PER_S = 220 * 1024;
export const RELAY_BYTES_PER_S = 300 * 1024;

export type ParsedFrame =
  | { k: Frame.Fast; body: Uint8Array }
  | { k: Frame.Ping | Frame.Pong; n: number }
  | { k: Frame.Ack; next: number }
  | { k: Frame.Data; seq: number; part: Part; body: Uint8Array };

export const fastFrame = (body: Uint8Array): Uint8Array<ArrayBuffer> => new Writer(body.length + 1).u8(Frame.Fast).bytes(body).done();
export const pingFrame = (n: number): Uint8Array<ArrayBuffer> => new Writer(5).u8(Frame.Ping).u32(n).done();
export const pongFrame = (n: number): Uint8Array<ArrayBuffer> => new Writer(5).u8(Frame.Pong).u32(n).done();
export const ackFrame = (next: number): Uint8Array<ArrayBuffer> => new Writer(5).u8(Frame.Ack).u32(next).done();
export const dataFrame = (seq: number, part: Part, body: Uint8Array): Uint8Array<ArrayBuffer> =>
  new Writer(body.length + 6).u8(Frame.Data).u32(seq).u8(part).bytes(body).done();

export function parseFrame(b: Uint8Array): ParsedFrame | null {
  if (b.length < 2 || b.length > CHUNK_BYTES + 64) return null;
  const r = new Reader(b);
  const k = r.u8();
  switch (k) {
    case Frame.Fast:
      return { k, body: r.bytes() };
    case Frame.Ping:
    case Frame.Pong: {
      const n = r.u32();
      return r.ok && r.left === 0 ? { k, n } : null;
    }
    case Frame.Ack: {
      const next = r.u32();
      return r.ok && r.left === 0 ? { k, next } : null;
    }
    case Frame.Data: {
      const seq = r.u32();
      const part = r.u8();
      return r.ok && part <= Part.Chunk ? { k, seq, part, body: r.bytes() } : null;
    }
    default:
      return null;
  }
}
