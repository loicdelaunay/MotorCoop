import type { RoomErrorCode } from '../../shared/net/protocol';

/** Réglages du réseau, modifiables avant de créer un salon (tests, page de démonstration, débogage). */
export const netConfig: {
  /** adresse du WebSocket ; null = « ws » à côté du document */
  url: string | null;
  /** serveurs STUN ; null = ceux annoncés par le serveur de salons */
  stun: string[] | null;
  /** au-delà, on joue par le relais (le direct peut encore prendre la suite s'il finit par s'établir) */
  directTimeoutMs: number;
  /** n'essaie pas WebRTC */
  forceRelay: boolean;
} = { url: null, stun: null, directTimeoutMs: 4000, forceRelay: false };

/** /moto-coop/ → wss://…/moto-coop/ws ; ws:// seulement si la page elle-même est en http. */
export function socketUrl(): string {
  if (netConfig.url) return netConfig.url;
  const u = new URL('ws', document.baseURI);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.search = u.hash = '';
  return u.href;
}

/**
 * Empreinte du code client, lue dans le nom du fichier construit (« net-Ci9vdDPv.js »). Vite la calcule sur le
 * contenu, qui cite par leur nom tous les fichiers importés : elle change donc aussi avec la physique et les
 * motos. Vide en développement, où tout le monde lit les mêmes sources.
 */
export const buildOf = (url: string): string => /-([\w-]{8})\.js$/.exec(url)?.[1] ?? '';

export type NetErrorType =
  | RoomErrorCode
  /** serveur injoignable */
  | 'offline'
  /** le coéquipier est parti */
  | 'peer-left'
  /** le coéquipier n'est pas revenu à temps après une coupure */
  | 'peer-lost'
  /** le niveau n'a pas pu être préparé chez l'un des deux */
  | 'load-failed';

/** Erreur typée : l'interface affiche t(`net.error.${type}`). */
export class NetError extends Error {
  constructor(readonly type: NetErrorType) {
    super(`réseau : ${type}`);
    this.name = 'NetError';
  }
}
