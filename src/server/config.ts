import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_STUN } from '../shared/net/protocol';

export interface Config {
  host: string;
  port: number;
  /** préfixe public sans barre finale (« /moto-coop »), ou chaîne vide pour la racine */
  basePath: string;
  dataDir: string;
  clientDir: string;
  /**
   * Nombre de proxys de confiance devant le serveur, pour lire l'adresse du joueur dans
   * X-Forwarded-For. 'loopback' : un seul, et seulement si la connexion vient de la machine elle-même.
   */
  trustProxy: number | 'loopback';
  /** origines acceptées en plus du domaine qui sert le jeu */
  allowedOrigins: string[];
  /** annoncés aux joueurs pour la connexion directe par internet ; vide = réseau local et relais seulement */
  stunUrls: string[];
  maxRooms: number;
}

/** src/server en développement, dist/server une fois construit : la racine est deux niveaux plus haut. */
const root = fileURLToPath(new URL('../../', import.meta.url));

const list = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export function cleanBasePath(v: string): string {
  const p = `/${v.trim()}`.replace(/\/+/g, '/').replace(/\/$/, '');
  if (!/^(\/[A-Za-z0-9._~-]+)*$/.test(p) || /\/\.{1,2}(\/|$)/.test(p)) throw new Error(`BASE_PATH invalide : ${v}`);
  return p;
}

/** Lève une erreur lisible : mieux vaut refuser de démarrer que tourner avec un réglage mal compris. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const int = (name: string, d: number, min: number, max: number): number => {
    const raw = env[name]?.trim();
    if (!raw) return d;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} doit être un entier entre ${min} et ${max} (reçu : ${raw})`);
    return n;
  };
  const allowedOrigins = list(env.ALLOWED_ORIGINS).map((o) => {
    if (!URL.canParse(o) || !/^https?:$/.test(new URL(o).protocol)) throw new Error(`ALLOWED_ORIGINS contient une origine invalide : ${o}`);
    return new URL(o).origin;
  });
  const stunUrls = env.STUN_URLS?.trim() === 'none' ? [] : list(env.STUN_URLS || DEFAULT_STUN);
  for (const u of stunUrls) if (!/^stuns?:[^\s/]+$/.test(u)) throw new Error(`STUN_URLS contient une adresse invalide : ${u} (attendu : stun:hôte:port)`);
  const proxy = env.TRUST_PROXY?.trim();
  return {
    host: env.HOST?.trim() || '127.0.0.1',
    port: int('PORT', 8787, 0, 65535),
    basePath: cleanBasePath(env.BASE_PATH ?? '/moto-coop'),
    dataDir: resolve(env.DATA_DIR?.trim() || resolve(root, 'data')),
    clientDir: resolve(root, 'dist/client'),
    trustProxy: !proxy || proxy === 'loopback' ? 'loopback' : int('TRUST_PROXY', 1, 0, 8),
    allowedOrigins,
    stunUrls,
    maxRooms: int('MAX_ROOMS', 200, 1, 10_000),
  };
}
